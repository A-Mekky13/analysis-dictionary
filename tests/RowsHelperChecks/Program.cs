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
Check(plan.CopySql == "USE [DWH];\n\nSELECT TOP (200) * FROM [dbo].[FactBilling_Final];", "the query to copy names its database and asks for the 200 rows shown");
Check(SourcePlan.Plan("t", "DAX.FACTBILLING", "DWH", _ => multi).Sql == "SELECT TOP (201) * FROM [dax].[FactBilling]", "a chosen source is matched by name");
Check(SourcePlan.Plan("t", "dbo.Other; DROP TABLE x", "DWH", _ => multi) is { Sql: null, RefusalCode: "unknown-source" }, "a source that is not the table's own is refused");

var outside = Json("""{"name":"T","partitions":[{"name":"p","source":{"objectName":"dbo.X","kind":"POWER QUERY","database":"Staging"}}]}""");
Check(SourcePlan.Plan("t", null, "DWH", _ => outside) is { Sql: null, RefusalCode: "outside" }, "a source in another database is refused");
Check(SourcePlan.Plan("t", null, "DWH", _ => outside, ["Claims"]) is { Sql: null, RefusalCode: "outside" }, "a database missing from the allowed list is refused");
Check(SourcePlan.Plan("t", null, "DWH", _ => outside, ["STAGING"]) is { Sql: "SELECT TOP (201) * FROM [dbo].[X]", Database: "STAGING" }, "an allowed database runs, under its configured spelling");
Check(SourcePlan.Plan("t", null, "DWH", _ => multi).Database == "DWH", "the default database is used for its own sources");

// Each database belongs to one server, which is asked with its own sign-in only.
var variables = new Dictionary<string, string> { ["DWH_SQL_USER"] = "main-user", ["DWH_SQL_PASS"] = "main-pass", ["9_SQL_USER"] = "nine-user", ["9_SQL_PASS"] = "nine-pass" };
string? Variable(string name) => variables.GetValueOrDefault(name);
var two = Settings.Parse("""{"server":"alpha","database":"DWH","databases":"Claims, Staging","servers":[{"server":"beta","databases":"Forms DB","login":"9"},{"server":"gamma","databases":"Win"}]}""", Variable);
var forms = two.ServerFor("forms db").ConnectionString("Forms DB", false);
var claims = two.ServerFor("Claims").ConnectionString("Claims", false);
Check(forms.Contains("beta") && forms.Contains("nine-user") && forms.Contains("nine-pass") && !forms.Contains("main-"), "a database on another server is asked there, with that server's login only");
Check(claims.Contains("alpha") && claims.Contains("main-pass") && !claims.Contains("nine-") && two.ServerFor("DWH").Address == "alpha", "the warehouse's databases stay on its server, with its own login");
Check(two.ServerFor("Win").ConnectionString("Win", false).Contains("Integrated Security=True") && two.ServerFor("Win").CanSignIn, "a server without a login label uses Windows sign-in");
Check(two.OtherDatabases.SequenceEqual(["Claims", "Staging", "Forms DB", "Win"]), "every listed database may be read");
Check(!two.ToString().Contains("-pass") && !two.ServerFor("Forms DB").ToString().Contains("-pass"), "passwords never show up when settings are printed");
Check(two.CopySqlFor("Forms DB", "USE [Forms DB];") == "-- Server: beta\nUSE [Forms DB];" && two.CopySqlFor("Claims", "USE [Claims];") == "USE [Claims];" && two.CopySqlFor("Forms DB", null) is null, "the copied query names its server only when that is not the warehouse's");
var unset = Settings.Parse("""{"server":"alpha","database":"DWH","servers":[{"server":"beta","databases":"Forms","login":"MISSING"}]}""", Variable);
Check(!unset.ServerFor("Forms").CanSignIn && unset.ServerFor("DWH").CanSignIn && !unset.ServerFor("Forms").ConnectionString("Forms", false).Contains("Integrated Security=True"), "a login label with no variables is not ready, rather than falling back to Windows sign-in");
bool Refused(string json) { try { Settings.Parse(json, Variable); return false; } catch (SettingsException) { return true; } }
Check(Refused("""{"server":"a","database":"DWH","servers":[{"server":"b","databases":"dwh"}]}""") && Refused("""{"servers":[{"server":"b","databases":"X"},{"server":"c","databases":"X"}]}"""), "one database under two servers is refused");
Check(!Refused("""{"server":"a","database":"DWH","databases":"DWH,Claims"}"""), "repeating a database under its own server is fine");
Check(Refused("{") && Refused("""{"servers":[{"server":"b"}]}""") && Refused("""{"servers":[{"server":"b","databases":"X","login":"bad label"}]}"""), "broken settings are refused with an explanation");

var sql = Json("""
{"name":"Agent","partitions":[
  {"name":"2025","processedAt":"2025-01-01T00:00:00Z","source":{"objectName":"AVAYA.vwFactAgent","kind":"SQL QUERY","query":"SELECT * FROM AVAYA.vwFactAgent WHERE y=2025"}},
  {"name":"2026","processedAt":"2026-01-01T00:00:00Z","source":{"objectName":"AVAYA.vwFactAgent","kind":"SQL QUERY","query":"SELECT * FROM AVAYA.vwFactAgent WHERE y=2026"}}]}
""");
Check(SourcePlan.Plan("t", null, "DWH", _ => sql).Sql == "SELECT * FROM AVAYA.vwFactAgent WHERE y=2026", "a SQL-query table runs its latest partition's own query");
Check(SourcePlan.Plan("t", null, "DWH", _ => sql).CopySql == "USE [DWH];\n\nSELECT * FROM AVAYA.vwFactAgent WHERE y=2026", "a SQL-query table copies its partition's query as it is");
Check(SourcePlan.Plan("t", null, "DWH", _ => outside, ["STAGING"]).CopySql!.StartsWith("USE [STAGING];"), "the copied query uses the source's own database");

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

// A missing object inside a view is told apart from a missing source.
Check(SourcePlan.MissingObject("Invalid object name 'OPD_STG_DB.SMH.FactTempClinic'.\nCould not use view") == "OPD_STG_DB.SMH.FactTempClinic" && SourcePlan.MissingObject("Login failed") is null, "the missing object is read from SQL Server's message");
Check(SourcePlan.SameObject("dax.FactBilling", "DAX.FactBilling") && SourcePlan.SameObject("[dbo].[X]", "dbo.X") && SourcePlan.SameObject("DWH.dbo.X", "dbo.X"), "the source's own name counts as the source missing");
Check(!SourcePlan.SameObject("OPD_STG_DB.SMH.FactTempClinic", "OPDDAX.FactTemporaryClinics_N") && !SourcePlan.SameObject("other.X", "dbo.X"), "another object counts as the source being broken");

// Only snapshot files can be read, never an arbitrary path.
var root = Path.Combine(Path.GetTempPath(), $"rows-check-{Guid.NewGuid():N}");
Check(SourcePlan.ReadData(root, "../secrets.json") is null && SourcePlan.ReadData(root, "snapshots/x/models/y/graph.json") is null && SourcePlan.ReadData(root, "C:/Windows/win.ini") is null, "data paths outside the snapshot shape are refused");

Check(RowsReader.Format(new DateTime(2026, 11, 1)) == "2026-11-01" && RowsReader.Format(new DateTime(2026, 11, 1, 8, 5, 3, 120)) == "2026-11-01 08:05:03.120", "dates are shown as stored, in ISO order");
Check(RowsReader.Format(1250.5m) == "1250.5" && RowsReader.Format(true) == "1" && RowsReader.Format(new byte[40]).EndsWith("…"), "numbers, flags and binary are shown plainly");
Check(RowsReader.Format(new string('x', 3000)).Length == RowsReader.MaxCellLength + 1, "very long text is cut");

// Runs outlive the request that started them, so a new tab can take one over.
{
    var registry = new RunRegistry<string>(TimeSpan.FromMilliseconds(300), TimeSpan.FromMilliseconds(600));
    var starts = 0;
    var release = new TaskCompletionSource();
    async Task<string> Slow(CancellationToken stop)
    {
        Interlocked.Increment(ref starts);
        await release.Task.WaitAsync(stop);
        return "rows";
    }
    // The window starts a run, then hands it to a new tab (its own request is cut off, no cancel is sent).
    using (var first = new CancellationTokenSource())
    {
        var window = registry.Attach("run-aaaaaaaa", "M|T", Slow, first.Token);
        await Task.Delay(50);
        first.Cancel();
        var windowCut = false;
        try { await window; } catch (OperationCanceledException) { windowCut = true; }
        var tab = registry.Attach("run-aaaaaaaa", "M|T", Slow, CancellationToken.None);
        await Task.Delay(100);
        release.SetResult();
        Check(windowCut && await tab == "rows" && starts == 1, "a new tab takes over a running query without starting it again");
    }
    Check(await registry.Attach("run-aaaaaaaa", "M|T", Slow, CancellationToken.None) == "rows" && starts == 1, "a finished answer is handed to a new tab as it is");
    Check(await registry.Attach("run-aaaaaaaa", "M|OTHER", _ => Task.FromResult("other"), CancellationToken.None) == "other", "a run is never joined from another table");
    await Task.Delay(800);
    Check(!registry.Has("run-aaaaaaaa"), "finished answers are dropped after a while");

    // Nobody picks it up: stopped after the grace period.
    var stopped = new TaskCompletionSource<bool>();
    async Task<string> Hangs(CancellationToken stop)
    {
        try { await Task.Delay(Timeout.Infinite, stop); } catch (OperationCanceledException) { stopped.TrySetResult(true); }
        return "stopped";
    }
    using (var gone = new CancellationTokenSource())
    {
        var orphan = registry.Attach("run-bbbbbbbb", "M|T", Hangs, gone.Token);
        await Task.Delay(50);
        gone.Cancel();
        try { await orphan; } catch (OperationCanceledException) { }
        Check(!stopped.Task.IsCompleted, "a run waits a moment for a new tab before it is stopped");
        Check(await stopped.Task.WaitAsync(TimeSpan.FromSeconds(2)), "a run nobody waits for is stopped");
    }

    // Closing the window stops the run at once.
    var cancelled = new TaskCompletionSource<bool>();
    var waiting = registry.Attach("run-cccccccc", "M|T", async stop =>
    {
        try { await Task.Delay(Timeout.Infinite, stop); } catch (OperationCanceledException) { cancelled.TrySetResult(true); }
        return "stopped";
    }, CancellationToken.None);
    await Task.Delay(50);
    registry.Cancel("run-cccccccc");
    Check(await cancelled.Task.WaitAsync(TimeSpan.FromSeconds(1)) && await waiting == "stopped" && !registry.Has("run-cccccccc"), "cancel stops a run straight away");
}

Console.WriteLine(failures == 0 ? "All rows helper checks passed." : $"{failures} check(s) failed.");
return failures == 0 ? 0 : 1;
