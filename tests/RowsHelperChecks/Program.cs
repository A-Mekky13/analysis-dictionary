using System.Text.Json;
using AnalysisDictionary.RowsHelper;

var failures = 0;
void Check(bool ok, string name) { Console.WriteLine($"{(ok ? "PASS" : "FAIL")}: {name}"); if (!ok) failures++; }
JsonElement Json(string text) => JsonDocument.Parse(text).RootElement;

// Source names become quoted identifiers; anything odd is refused rather than guessed.
Check(SourcePlan.ObjectQuery("dbo.FactBilling", "DWH") == "SELECT TOP (201) * FROM [dbo].[FactBilling]", "schema.object becomes a quoted TOP 201 query (one extra row tells whether there are more)");
Check(SourcePlan.ObjectQuery("DWH.dbo.X", "DWH") == "SELECT TOP (201) * FROM [dbo].[X]", "a three-part name in the same database drops the database");
Check(SourcePlan.ObjectQuery("Other.dbo.X", "DWH") is null, "a three-part name in another database is refused");
Check(SourcePlan.ObjectQuery("dbo.a]b", "DWH") == "SELECT TOP (201) * FROM [dbo].[a]]b]", "closing brackets are escaped");
Check(SourcePlan.ObjectQuery("x", "DWH") is null && SourcePlan.ObjectQuery("a..b", "DWH") is null && SourcePlan.ObjectQuery("a.b.c.d", "DWH") is null, "malformed names are refused");

var multi = Json("""
{"name":"Fact Billing","columns":[{"name":"Net Amount","sourceColumn":"NetAmount"},{"name":"Calc"}],
 "partitions":[
  {"name":"Year 2005","rowCount":0,"processedAt":"2025-07-30T00:00:00Z","source":{"objectName":"dax.FactBilling","kind":"POWER QUERY","database":"DWH"}},
  {"name":"Current","rowCount":32160,"processedAt":"2026-12-02T00:00:00Z","source":{"objectName":"dbo.FactBilling_Final","kind":"POWER QUERY","database":"DWH"}},
  {"name":"Oct 2026","rowCount":5,"processedAt":"2026-11-20T00:00:00Z","source":{"objectName":"dax.FactBilling","kind":"POWER QUERY","database":"DWH"}}]}
""");
var options = SourcePlan.Options(multi);
Check(options.Count == 2 && options[0].ObjectName == "dbo.FactBilling_Final" && options[1].Partitions.Count == 2, "sources are grouped, the most recently processed first");
var plan = SourcePlan.Plan("t", null, "DWH", id => id == "t" ? multi : null);
Check(plan.Sql == "SELECT TOP (201) * FROM [dbo].[FactBilling_Final]" && plan.ModelNames["NetAmount"] == "Net Amount" && plan.ModelNames.Count == 1, "the default source is queried and model names are mapped by source column");
Check(SourcePlan.Plan("t", "DAX.FACTBILLING", "DWH", _ => multi).Sql == "SELECT TOP (201) * FROM [dax].[FactBilling]", "a chosen source is matched by name");
Check(SourcePlan.Plan("t", "dbo.Other; DROP TABLE x", "DWH", _ => multi) is { Sql: null, RefusalCode: "unknown-source" }, "a source that is not the table's own is refused");

var outside = Json("""{"name":"T","partitions":[{"name":"p","source":{"objectName":"dbo.X","kind":"POWER QUERY","database":"Staging"}}]}""");
Check(SourcePlan.Plan("t", null, "DWH", _ => outside) is { Sql: null, RefusalCode: "outside" }, "a source in another database is refused");
Check(SourcePlan.Plan("t", null, "DWH", _ => outside, ["Claims"]) is { Sql: null, RefusalCode: "outside" }, "a database missing from the allowed list is refused");
Check(SourcePlan.Plan("t", null, "DWH", _ => outside, ["STAGING"]) is { Sql: "SELECT TOP (201) * FROM [dbo].[X]", Database: "STAGING" }, "an allowed database runs, under its configured spelling");
Check(SourcePlan.Plan("t", null, "DWH", _ => multi).Database == "DWH", "the default database is used for its own sources");

var sql = Json("""
{"name":"Agent","partitions":[
  {"name":"2025","processedAt":"2025-01-01T00:00:00Z","source":{"objectName":"AVAYA.vwFactAgent","kind":"SQL QUERY","query":"SELECT * FROM AVAYA.vwFactAgent WHERE y=2025"}},
  {"name":"2026","processedAt":"2026-01-01T00:00:00Z","source":{"objectName":"AVAYA.vwFactAgent","kind":"SQL QUERY","query":"SELECT * FROM AVAYA.vwFactAgent WHERE y=2026"}}]}
""");
Check(SourcePlan.Plan("t", null, "DWH", _ => sql).Sql == "SELECT * FROM AVAYA.vwFactAgent WHERE y=2026", "a SQL-query table runs its latest partition's own query");

var copies = new Dictionary<string, JsonElement> {
    ["order"] = Json("""{"name":"Dim Date - Order Date","copyOf":"service","source":{"kind":"CALCULATED"},"partitions":[{"name":"p","source":{"kind":"CALCULATED"}}]}"""),
    ["service"] = Json("""{"name":"Dim Date - Service Date","partitions":[{"name":"p","source":{"objectName":"dax.DimDate","kind":"POWER QUERY"}}]}"""),
    ["derived"] = Json("""{"name":"Dim Dashboards","source":{"kind":"CALCULATED"},"partitions":[{"name":"p","source":{"kind":"CALCULATED"}}]}"""),
    ["loop"] = Json("""{"name":"Loop","copyOf":"loop2","partitions":[]}"""),
    ["loop2"] = Json("""{"name":"Loop2","copyOf":"loop","partitions":[]}"""),
};
JsonElement? Copy(string id) => copies.TryGetValue(id, out var value) ? value : null;
var copied = SourcePlan.Plan("order", null, "DWH", Copy);
Check(copied.Sql == "SELECT TOP (201) * FROM [dax].[DimDate]" && copied.CopyChain.SequenceEqual(["Dim Date - Order Date", "Dim Date - Service Date"]), "a calculated copy queries its original's source and reports the chain");
Check(copied.Database == "DWH", "a source with no recorded database runs in the default one");
Check(SourcePlan.Plan("derived", null, "DWH", Copy) is { Sql: null, RefusalCode: "derived" }, "a derived calculated table is not queried");
Check(SourcePlan.Plan("loop", null, "DWH", Copy).Sql is null, "copy loops end without a query");
Check(SourcePlan.Plan("gone", null, "DWH", Copy) is { RefusalCode: "missing" }, "a missing table is reported");

// Only snapshot files can be read, never an arbitrary path.
var root = Path.Combine(Path.GetTempPath(), $"rows-check-{Guid.NewGuid():N}");
Check(SourcePlan.ReadData(root, "../secrets.json") is null && SourcePlan.ReadData(root, "snapshots/x/models/y/graph.json") is null && SourcePlan.ReadData(root, "C:/Windows/win.ini") is null, "data paths outside the snapshot shape are refused");

Check(RowsReader.Format(new DateTime(2026, 11, 1)) == "2026-11-01" && RowsReader.Format(new DateTime(2026, 11, 1, 8, 5, 3, 120)) == "2026-11-01 08:05:03.120", "dates are shown as stored, in ISO order");
Check(RowsReader.Format(1250.5m) == "1250.5" && RowsReader.Format(true) == "1" && RowsReader.Format(new byte[40]).EndsWith("…"), "numbers, flags and binary are shown plainly");
Check(RowsReader.Format(new string('x', 3000)).Length == RowsReader.MaxCellLength + 1, "very long text is cut");

Console.WriteLine(failures == 0 ? "All rows helper checks passed." : $"{failures} check(s) failed.");
return failures == 0 ? 0 : 1;
