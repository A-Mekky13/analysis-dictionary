using System.Text.Json;
using AnalysisDictionary.Extractor;

var output = Path.Combine(Path.GetTempPath(), $"dictionary-check-{Guid.NewGuid():N}");
try
{
    TableSnapshot Table(string id, IReadOnlyList<MeasureSnapshot> measures, string? calculatedExpression = null) => new(
        id, id, calculatedExpression is null ? "fact" : "calculated", false, null, null,
        calculatedExpression is null ? null : new SourceSnapshot(null, "CALCULATED"),
        calculatedExpression, [], measures, []);
    var small = Table("a/b", [new("m", "Measure", "SUM(T[Value])", false)]);
    var large = Table("a?b", [new("m1", "Large", new string('x', 140_000), false), new("m2", "Small", "1", false)]);
    var calculated = Table("calculated", [], "DISTINCT('Fact Doctor'[DoctorKey])");
    var snapshot = new ModelSnapshot(2, "test", "Test", DateTimeOffset.UtcNow, [small, large, calculated], []);
    await SnapshotWriter.WriteAsync(output, [snapshot]);
    var original = File.ReadAllBytes(Path.Combine(output, "models.json"));
    using var manifest = JsonDocument.Parse(original);
    var graphPath = manifest.RootElement.GetProperty("models")[0].GetProperty("graphPath").GetString()!;
    var graphBytes = File.ReadAllBytes(Path.Combine(output, graphPath));
    using var search = JsonDocument.Parse(File.ReadAllText(Path.Combine(output,
        manifest.RootElement.GetProperty("models")[0].GetProperty("searchPath").GetString()!)));
    foreach (var entry in search.RootElement.GetProperty("entries").EnumerateArray())
        Check(entry.GetProperty("table").GetInt32() < search.RootElement.GetProperty("tables").GetArrayLength(), "Compact search references must resolve");
    using var graph = JsonDocument.Parse(graphBytes);
    var tables = graph.RootElement.GetProperty("tables");
    Check(tables[0].GetProperty("detailPath").GetString() != tables[1].GetProperty("detailPath").GetString(), "Unsafe filename characters must not collide");
    foreach (var table in tables.EnumerateArray())
    {
        using var detail = JsonDocument.Parse(File.ReadAllText(Path.Combine(output, table.GetProperty("detailPath").GetString()!)));
        var measures = detail.RootElement.GetProperty("measures");
        foreach (var measure in measures.EnumerateArray())
        {
            using var dax = JsonDocument.Parse(File.ReadAllText(Path.Combine(output, measure.GetProperty("daxPath").GetString()!)));
            Check(dax.RootElement.GetProperty("expressions").TryGetProperty(measure.GetProperty("id").GetString()!, out _), "Each DAX path must resolve its measure");
        }
        if (measures.GetArrayLength() == 2)
            Check(measures[0].GetProperty("daxPath").GetString() != measures[1].GetProperty("daxPath").GetString(), "Large DAX bundles must split");
    }
    var calculatedDetailPath = tables.EnumerateArray()
        .Single(table => table.GetProperty("id").GetString() == "calculated")
        .GetProperty("detailPath").GetString()!;
    using var calculatedDetail = JsonDocument.Parse(File.ReadAllText(Path.Combine(output, calculatedDetailPath)));
    var calculatedPath = calculatedDetail.RootElement.GetProperty("calculatedExpressionPath").GetString();
    Check(!string.IsNullOrWhiteSpace(calculatedPath), "Calculated tables must publish a lazy expression path");
    using var calculatedExpression = JsonDocument.Parse(File.ReadAllText(Path.Combine(output, calculatedPath!)));
    Check(calculatedExpression.RootElement.GetProperty("expression").GetString() == "DISTINCT('Fact Doctor'[DoctorKey])", "Calculated expression must retain its original DAX");
    await SnapshotWriter.WriteAsync(output, [snapshot with { CapturedAt = DateTimeOffset.UtcNow.AddDays(3) }]);
    Check(!original.SequenceEqual(File.ReadAllBytes(Path.Combine(output, "models.json"))), "New generation must publish a new manifest");
    Check(graphBytes.SequenceEqual(File.ReadAllBytes(Path.Combine(output, graphPath))), "Old generation must remain intact for open readers");
    var latest = File.ReadAllBytes(Path.Combine(output, "models.json"));
    try { await SnapshotWriter.WriteAsync(output, []); throw new Exception("Empty extraction was accepted"); }
    catch (InvalidOperationException) { }
    Check(latest.SequenceEqual(File.ReadAllBytes(Path.Combine(output, "models.json"))), "Empty extraction must preserve last snapshot");
    // Invalid input fails during staging, before any live manifest is touched.
    try { await SnapshotWriter.WriteAsync(output, [snapshot with { Tables = [small, small] }]); throw new Exception("Duplicate tables were accepted"); }
    catch (ArgumentException) { }
    Check(latest.SequenceEqual(File.ReadAllBytes(Path.Combine(output, "models.json"))), "Staging failure must preserve last snapshot");
    if (OperatingSystem.IsWindows())
    {
        using (var lockedManifest = new FileStream(Path.Combine(output, "models.json"), FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            try { await SnapshotWriter.WriteAsync(output, [snapshot]); throw new Exception("Locked manifest was replaced"); }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException) { }
        }
        Check(latest.SequenceEqual(File.ReadAllBytes(Path.Combine(output, "models.json"))), "Publication failure must preserve the active manifest");
    }
    Console.WriteLine("PASS: publication, retained generations, staging failure, empty extraction, filename collisions and split DAX");

    var storageRows = """
      <Envelope xmlns="http://schemas.xmlsoap.org/soap/envelope/"><Body xmlns="http://schemas.xmlsoap.org/soap/envelope/"><root xmlns="urn:schemas-microsoft-com:xml-analysis"><row><TABLE_ID>Fact Sales (1)</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><ROWS_COUNT>42</ROWS_COUNT></row><row><TABLE_ID>Fact Sales (2)</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><ROWS_COUNT>42</ROWS_COUNT></row><row><TABLE_ID>H$Fact Sales</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><ROWS_COUNT>999</ROWS_COUNT></row><row><TABLE_ID>Dim Date</TABLE_ID><DIMENSION_NAME>Date</DIMENSION_NAME><ROWS_COUNT>0</ROWS_COUNT></row><row><TABLE_ID>Fact Bad</TABLE_ID><DIMENSION_NAME>Bad</DIMENSION_NAME><ROWS_COUNT>-1</ROWS_COUNT></row><row><TABLE_ID>Fact Missing</TABLE_ID><DIMENSION_NAME>Missing</DIMENSION_NAME></row></root></Body></Envelope>
      """;
    var parsedRows = RowCountDiscoverer.Parse(storageRows);
    Check(parsedRows.Counts["Sales"] == 42 && parsedRows.Counts["Date"] == 0, "Valid totals and zero row counts must parse");
    Check(!parsedRows.Counts.ContainsKey("Bad") && !parsedRows.Counts.ContainsKey("Missing"), "Invalid or missing row counts must remain unavailable");
    var duplicate = RowCountDiscoverer.Parse("<root><row><TABLE_ID>Fact</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><ROWS_COUNT>1</ROWS_COUNT></row><row><TABLE_ID>Fact</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><ROWS_COUNT>2</ROWS_COUNT></row></root>");
    Check(!duplicate.Counts.ContainsKey("Sales") && duplicate.Warning is not null, "Conflicting duplicate counts must be omitted");
    var error = RowCountDiscoverer.Parse("<Envelope><Error><Description>denied</Description></Error></Envelope>");
    Check(error.Counts.Count == 0 && error.Warning is not null, "XMLA errors must fail soft");
    var scoped = RowCountDiscoverer.Parse("<root><row><DATABASE_NAME>Wanted</DATABASE_NAME><TABLE_ID>Fact (1)</TABLE_ID><DIMENSION_NAME>Fact</DIMENSION_NAME><TABLE_PARTITIONS_COUNT>12</TABLE_PARTITIONS_COUNT><ROWS_COUNT>123</ROWS_COUNT></row><row><DATABASE_NAME>Other</DATABASE_NAME><TABLE_ID>Fact (1)</TABLE_ID><DIMENSION_NAME>Fact</DIMENSION_NAME><ROWS_COUNT>999</ROWS_COUNT></row><row><DATABASE_NAME>Wanted</DATABASE_NAME><TABLE_ID>R$Fact</TABLE_ID><DIMENSION_NAME>Fact</DIMENSION_NAME><ROWS_COUNT>99999</ROWS_COUNT></row><row><DATABASE_NAME>Wanted</DATABASE_NAME><TABLE_ID>U$Fact</TABLE_ID><DIMENSION_NAME>Fact</DIMENSION_NAME><ROWS_COUNT>88888</ROWS_COUNT></row></root>", "Wanted");
    Check(scoped.Counts["Fact"] == 123 && scoped.Counts.Count == 1, "Use model-scoped table totals without multiplying by partitions or counting internal structures");
    Check(RowCountDiscoverer.Parse("not xml").Warning is not null, "Malformed XML must fail soft");
    Check(RowCountDiscoverer.Parse("<Envelope><Fault><faultstring>denied</faultstring></Fault></Envelope>").Warning is not null, "SOAP faults must fail soft");
    var segments = "<root><row><DATABASE_NAME>M</DATABASE_NAME><TABLE_ID>T</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><PARTITION_NAME>P1</PARTITION_NAME><COLUMN_ID>1</COLUMN_ID><SEGMENT_NUMBER>0</SEGMENT_NUMBER><RECORDS_COUNT>3</RECORDS_COUNT></row><row><DATABASE_NAME>M</DATABASE_NAME><TABLE_ID>T</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><PARTITION_NAME>P1</PARTITION_NAME><COLUMN_ID>1</COLUMN_ID><SEGMENT_NUMBER>1</SEGMENT_NUMBER><RECORDS_COUNT>2</RECORDS_COUNT></row><row><DATABASE_NAME>M</DATABASE_NAME><TABLE_ID>T</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><PARTITION_NAME>P1</PARTITION_NAME><COLUMN_ID>2</COLUMN_ID><SEGMENT_NUMBER>0</SEGMENT_NUMBER><RECORDS_COUNT>5</RECORDS_COUNT></row><row><DATABASE_NAME>M</DATABASE_NAME><TABLE_ID>T</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><PARTITION_NAME>P1</PARTITION_NAME><COLUMN_ID>1</COLUMN_ID><SEGMENT_NUMBER>0</SEGMENT_NUMBER><RECORDS_COUNT>3</RECORDS_COUNT></row><row><DATABASE_NAME>M</DATABASE_NAME><TABLE_ID>T</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><PARTITION_NAME>P2</PARTITION_NAME><COLUMN_ID>1</COLUMN_ID><SEGMENT_NUMBER>0</SEGMENT_NUMBER><RECORDS_COUNT>0</RECORDS_COUNT></row><row><DATABASE_NAME>Other</DATABASE_NAME><TABLE_ID>T</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><PARTITION_NAME>P1</PARTITION_NAME><COLUMN_ID>1</COLUMN_ID><SEGMENT_NUMBER>0</SEGMENT_NUMBER><RECORDS_COUNT>99</RECORDS_COUNT></row><row><DATABASE_NAME>M</DATABASE_NAME><TABLE_ID>H$T</TABLE_ID><DIMENSION_NAME>Sales</DIMENSION_NAME><PARTITION_NAME>P1</PARTITION_NAME><COLUMN_ID>1</COLUMN_ID><SEGMENT_NUMBER>0</SEGMENT_NUMBER><RECORDS_COUNT>99</RECORDS_COUNT></row></root>";
    var parsedSegments = PartitionRowCountDiscoverer.Parse(segments, "M");
    var partitionTotals = PartitionRowCountDiscoverer.Resolve("Sales", ["P1", "P2"], 5, parsedSegments.Segments, out _)!;
    Check(partitionTotals["P1"] == 5 && partitionTotals["P2"] == 0, "Segments must deduplicate repeated columns and preserve explicit zero partitions");
    Check(PartitionRowCountDiscoverer.Resolve("Sales", ["P1", "P2", "P3"], 5, parsedSegments.Segments, out _) is null, "Missing expected partitions must remain unavailable");
    var conflicting = PartitionRowCountDiscoverer.Parse(segments.Replace("<RECORDS_COUNT>3</RECORDS_COUNT>", "<RECORDS_COUNT>4</RECORDS_COUNT>", StringComparison.Ordinal), "M");
    Check(PartitionRowCountDiscoverer.Resolve("Sales", ["P1", "P2"], 5, conflicting.Segments, out _) is null, "Conflicting duplicate segments must remain unavailable");
    var overflow = PartitionRowCountDiscoverer.Resolve("Sales", ["P1"], long.MaxValue, [new PartitionRowCountDiscoverer.Segment("M", "Sales", "P1", "1", 0, long.MaxValue), new PartitionRowCountDiscoverer.Segment("M", "Sales", "P1", "1", 1, 1)], out _);
    Check(overflow is null, "Overflow while summing segments must remain unavailable");
    Check(PartitionRowCountDiscoverer.Resolve("Sales", ["P1", "P2"], 6, parsedSegments.Segments, out _) is null, "Partition sum must match the independently reported table total");
    Check(PartitionRowCountDiscoverer.Resolve("Sales", ["P1", "P2"], null, parsedSegments.Segments, out _) is null, "Unverified table totals must not authorize partition counts");
    Check(PartitionRowCountDiscoverer.Resolve("Sales", ["P1"], 3, [new("M", "Sales", "P1", "1", 0, 3), new("M", "Sales", "P1", "1", 0, 4)], out _) is null, "Conflicting values for the same segment identity must be rejected");
    Check(PartitionRowCountDiscoverer.Parse("<Envelope><Fault><faultstring>denied</faultstring></Fault></Envelope>", "M").Warning is not null, "Partition SOAP faults must fail soft");
    Check(PartitionRowCountDiscoverer.Parse(segments.Replace("<RECORDS_COUNT>3</RECORDS_COUNT>", "<RECORDS_COUNT>-1</RECORDS_COUNT>"), "M").Warning is not null, "Negative partition counts must fail soft");
    Console.WriteLine("PASS: partition segments, model scope, repeated columns, zero, completeness, reconciliation and overflow");
    Console.WriteLine("PASS: storage row count parsing, internal rows, invalid values and XMLA errors");
}
finally { if (Directory.Exists(output)) Directory.Delete(output, true); }

static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }

