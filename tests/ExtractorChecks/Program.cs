using System.Text.Json;
using AnalysisDictionary.Extractor;

var output = Path.Combine(Path.GetTempPath(), $"dictionary-check-{Guid.NewGuid():N}");
try
{
    TableSnapshot Table(string id, IReadOnlyList<MeasureSnapshot> measures, string? calculatedExpression = null) => new(
        id, id, calculatedExpression is null ? "fact" : "calculated", false, null, null,
        calculatedExpression is null ? null : new SourceSnapshot(null, "CALCULATED"),
        calculatedExpression, [], measures, []);
    Check(SourceDetails.CopiedTable("'Dim Date - Service Date'") == "Dim Date - Service Date" && SourceDetails.CopiedTable(" 'O''Brien' ") == "O'Brien" && SourceDetails.CopiedTable("DimDate") == "DimDate", "Calculated tables that only name another table must be read as copies");
    Check(SourceDetails.SqlObject("SELECT * FROM [dbo].[Fact Billing] f JOIN dax.Dim d ON 1=1") == "dbo.FactBilling" && SourceDetails.SqlObject("select * from DWH.dbo.X") == "DWH.dbo.X", "SQL queries must name their schema-qualified source as before");
    Check(SourceDetails.SqlObject("SELECT\n    *\nFROM\n    fact_approval_Internal_TAT") == "fact_approval_Internal_TAT" && SourceDetails.SqlObject("SELECT * FROM [Fact Target] WHERE 1=1") == "Fact Target", "SQL queries naming a table without a schema must name that table as written");
    Check(SourceDetails.SqlObject("SELECT TRIM(' ' FROM Name) AS n FROM cte JOIN dbo.X x ON 1=1") == "dbo.X" && SourceDetails.SqlObject("SELECT TRIM(' ' FROM Name) AS n FROM T") == "T", "A qualified name wins, and TRIM's FROM is not a source");
    Check(SourceDetails.SqlObject("SELECT * FROM OPENQUERY(L, 'x')") is null && SourceDetails.SqlObject("SELECT * FROM #temp") is null && SourceDetails.SqlObject("SELECT * FROM @t") is null && SourceDetails.SqlObject("SELECT 1 AS x") is null && SourceDetails.SqlObject("") is null, "Functions, temporary tables, variables and queries without FROM must not yield a source");
    Check(SourceDetails.CopiedTable("SUMMARIZE('Fact', 'Fact'[Key])") is null && SourceDetails.CopiedTable("'A' + 'B'") is null && SourceDetails.CopiedTable(null) is null, "Derived calculated tables must not be read as copies");
    Check(SourceDetails.DatabaseInM("let Source = Sql.Database(\"some-host\", \"DWH\"), x = Source{[Schema=\"dax\",Item=\"T\"]}[Data] in x") == "DWH" && SourceDetails.DatabaseInM("let Source = #\"SQL/host;DWH\" in Source") is null, "Power Query sources must yield the database name only");
    Check(SourceDetails.DatabaseInConnectionString("Data Source=host;Initial Catalog=DWH;Integrated Security=SSPI") == "DWH" && SourceDetails.DatabaseInConnectionString("Server=h;Database=Stage") == "Stage" && SourceDetails.DatabaseInConnectionString("not a = connection;;=") is null, "Connection strings must yield the database name only");
    Check(SourceDetails.Refers("let Source = #\"SQL/host;DWH\" in Source", "SQL/host;DWH") && SourceDetails.Refers("let s = DWHSource in s", "DWHSource") && !SourceDetails.Refers("let s = DWHSource2 in s", "DWHSource"), "Power Query references to shared sources must match whole names");
    Check(JsonSerializer.Serialize(new SourceSnapshot("dax.T", "SQL QUERY")) == "{\"ObjectName\":\"dax.T\",\"Kind\":\"SQL QUERY\"}" && !JsonSerializer.Serialize(new ColumnSnapshot("c", "C", "String", false)).Contains("SourceColumn"), "Optional source details must not be written when absent");
    var lineageTables = new[] { Table("A", [new("m", "Base", "1", false)]), Table("B", [new("m", "Total", "[Base]", false)]) };
    var parsedLineage = DaxMeasureLineage.Build(lineageTables);
    Check(parsedLineage.Status == "complete" && parsedLineage.Edges.Single() == new MeasureLineageEdge(LineageDiscoverer.NodeId("A", "m"), LineageDiscoverer.NodeId("B", "m")), "Local DAX lineage must resolve cross-table references with dependency-to-dependent direction");
    var escapedTables = new[] {
        Table("O'Brien", [new("base", "A]B", "1", false)]),
        Table("Consumer", [new("use", "Use", "VAR x = 1 RETURN 'O''Brien' /* [Fake] */ [A]]B] + [A]]B] // [Fake]\n + LEN(\"[Fake]\") -- [Fake]\n", false)])
    };
    var escapedLineage = DaxMeasureLineage.Build(escapedTables);
    Check(escapedLineage.Status == "complete" && escapedLineage.Edges.Count == 1, "Escaped identifiers, comments, strings, RETURN and repeated references must parse correctly");
    Check(DaxMeasureLineage.Build([Table("A", [new("x", "X", "[Missing]", false)])]).Status == "partial", "Missing references must flag incomplete lineage");
    Check(DaxMeasureLineage.Build([Table("A", [new("x", "X", "\"unterminated", false)])]).Status == "partial", "Malformed tokens must flag incomplete lineage");
    var ambiguousTables = new[] { Table("A", [new("a", "Same", "1", false)]), Table("B", [new("b", "Same", "1", false)]), Table("C", [new("c", "Use", "[Same]", false)]) };
    Check(DaxMeasureLineage.Build(ambiguousTables) is { Status: "partial", Edges.Count: 0 }, "Duplicate measure names must not select an arbitrary measure");
    var columns = Table("Data", []) with { Columns = [new("v", "Base", "Int64", false)] };
    Check(DaxMeasureLineage.Build([.. lineageTables, columns]) is { Status: "partial", Edges.Count: 0 }, "Row-context column collisions must not invent measure edges");
    var qualified = lineageTables[1] with { Measures = [new("m", "Total", "A[Base] + SUM(Data[Base])", false)] };
    var qualifiedLineage = DaxMeasureLineage.Build([lineageTables[0], qualified, columns]);
    Check(qualifiedLineage.Status == "complete" && MeasureEdges(qualifiedLineage).Count() == 1 && ColumnEdges(qualifiedLineage).Single() == new MeasureLineageEdge(LineageDiscoverer.NodeId("Data", "v"), LineageDiscoverer.NodeId("B", "m")), "Qualified measures and columns must resolve independently");
    var virtualColumn = lineageTables[1] with { Measures = [new("m", "Total", "SUMX(ADDCOLUMNS(A, \"Base\", 1), [Base])", false)] };
    Check(DaxMeasureLineage.Build([lineageTables[0], virtualColumn]) is { Status: "partial", Edges.Count: 0 }, "Virtual column aliases must not create false measure dependencies");
    Console.WriteLine("PASS: local DAX references, direction, escapes, comments, strings, qualification, malformed input and ambiguity");

    // Column usage: which columns each measure reads.
    var sales = Table("Sales", [
        new("total", "Total", "SUM(Sales[Amount]) + SUMX(Sales, [Price] * [Qty])", false),
        new("home", "Home", "DISTINCTCOUNT([Key])", false),
        new("alias", "Alias", "SUMX(ADDCOLUMNS(Sales, \"Virtual\", 1), [Virtual])", false),
    ]) with { Columns = [new("amount", "Amount", "Double", false), new("price", "Price", "Double", true), new("qty", "Qty", "Int64", false), new("key", "Key", "Int64", false)] };
    var stock = Table("Stock", []) with { Columns = [new("qty", "Qty", "Int64", false), new("key", "Key", "Int64", false)] };
    var report = Table("Report", [new("both", "Both", "SUMX(Sales, [Key]) + COUNTROWS(Stock)", false)]);
    var usage = DaxMeasureLineage.Build([sales, stock, report]);
    string ColumnNode(string table, string column) => LineageDiscoverer.NodeId(table, column);
    var totalReads = usage.Edges.Where(edge => edge.Target == LineageDiscoverer.NodeId("Sales", "total")).Select(edge => edge.Source).Order().ToArray();
    Check(totalReads.SequenceEqual(new[] { ColumnNode("Sales", "amount"), ColumnNode("Sales", "price"), ColumnNode("Sales", "qty") }.Order()), "Qualified, unique and formula-scoped column references must resolve to their table");
    Check(usage.Edges.Single(edge => edge.Target == LineageDiscoverer.NodeId("Sales", "home")).Source == ColumnNode("Sales", "key"), "An unqualified column in several tables must resolve to the measure's own table when it has one");
    Check(!usage.Edges.Any(edge => edge.Target == LineageDiscoverer.NodeId("Report", "both")) && usage.UnresolvedColumnCount == 1, "A column name in several tables the formula names must be left out and counted");
    Check(!usage.Edges.Any(edge => edge.Target == LineageDiscoverer.NodeId("Sales", "alias")), "Virtual column aliases must not create column usage");
    Check(usage.Status == "complete", "Column ambiguity must not mark measure lineage incomplete");
    var priceNode = usage.Nodes.Single(node => node.Id == ColumnNode("Sales", "price"));
    Check(priceNode is { Kind: "column", Hidden: true, TableName: "Sales", Name: "Price" } && !usage.Nodes.Any(node => node.Id == ColumnNode("Stock", "qty")), "Only read columns become column nodes, keeping their hidden flag");
    var webJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);
    Check(!JsonSerializer.Serialize(usage.Nodes.First(node => node.Kind is null), webJson).Contains("kind") && JsonSerializer.Serialize(priceNode, webJson).Contains("\"kind\":\"column\""), "Measure nodes must not carry a kind; column nodes must");
    Console.WriteLine("PASS: column usage resolution, ambiguity, aliases, hidden columns and node kinds");
    var xml = System.Xml.Linq.XDocument.Parse("""
        <root xmlns="urn:schemas-microsoft-com:xml-analysis:rowset">
          <row><DATABASE_NAME>Model</DATABASE_NAME><TABLE>B</TABLE><OBJECT>Total</OBJECT><OBJECT_TYPE>MEASURE</OBJECT_TYPE><REFERENCED_TABLE>A</REFERENCED_TABLE><REFERENCED_OBJECT>Base</REFERENCED_OBJECT><REFERENCED_OBJECT_TYPE>MEASURE</REFERENCED_OBJECT_TYPE></row>
          <row><DATABASE_NAME>Other</DATABASE_NAME><TABLE>A</TABLE><OBJECT>Base</OBJECT><OBJECT_TYPE>MEASURE</OBJECT_TYPE><REFERENCED_TABLE>B</REFERENCED_TABLE><REFERENCED_OBJECT>Total</REFERENCED_OBJECT><REFERENCED_OBJECT_TYPE>MEASURE</REFERENCED_OBJECT_TYPE></row>
          <row><OBJECT_TYPE>MEASURE</OBJECT_TYPE><REFERENCED_OBJECT_TYPE>CALC_TABLE</REFERENCED_OBJECT_TYPE></row>
        </root>
        """);
    var dependencies = LineageDiscoverer.Parse(xml, "Model", out var lineageWarning);
    var lineage = LineageDiscoverer.Resolve(dependencies.Concat(dependencies).ToArray(), lineageTables, lineageWarning);
    Check(lineage.Status == "complete" && lineage.Edges.Count == 1, "Lineage must scope, filter, and deduplicate rows");
    Check(lineage.Edges[0].Source == LineageDiscoverer.NodeId("A", "m") && lineage.Edges[0].Target == LineageDiscoverer.NodeId("B", "m"), "Lineage must preserve dependency direction and cross-table IDs");
    Check(LineageDiscoverer.Resolve([new("B", "Total", "MEASURE", "A", "Missing", "MEASURE")], lineageTables).Status == "partial", "Unresolved measure references must not claim completeness");
    var faultRejected = false;
    try { LineageDiscoverer.Parse(System.Xml.Linq.XDocument.Parse("<Envelope><Fault /></Envelope>"), "Model", out _); }
    catch (InvalidOperationException) { faultRejected = true; }
    Check(faultRejected, "XMLA faults must produce unavailable lineage, not an empty complete graph");
    try
    {
        LineageDiscoverer.Parse(System.Xml.Linq.XDocument.Parse("<root><Error ErrorCode='123' Description='Unsupported restriction DATABASE_NAME' /></root>"), "Model", out _);
        throw new Exception("Expected XMLA error");
    }
    catch (InvalidOperationException exception)
    {
        Check(exception.Message.Contains("123") && exception.Message.Contains("Unsupported restriction"), "XMLA diagnostic must retain code and description");
    }
    var diagnostic = LineageDiscoverer.DescribeException(new InvalidOperationException("Request failed", new Exception("Password=secret;Data Source=private; timeout\n15")));
    Check(diagnostic.Contains("timeout 15") && !diagnostic.Contains("secret") && !diagnostic.Contains("private"), "Diagnostics must retain inner cause, redact connection settings and flatten lines");
    Check(LineageDiscoverer.SanitizeDiagnostic(new string('x', 2000)).Length <= 801, "Diagnostics must be bounded");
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
    await SnapshotWriter.WriteAsync(output, [snapshot with { Tables = lineageTables, Lineage = lineage }]);
    using var lineageManifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(output, "models.json")));
    using var lineageGraph = JsonDocument.Parse(File.ReadAllText(Path.Combine(output, lineageManifest.RootElement.GetProperty("models")[0].GetProperty("graphPath").GetString()!)));
    Check(!lineageGraph.RootElement.TryGetProperty("nodes", out _), "Lineage nodes must not inflate the initial graph");
    using var lineageFile = JsonDocument.Parse(File.ReadAllText(Path.Combine(output, lineageGraph.RootElement.GetProperty("lineagePath").GetString()!)));
    Check(lineageFile.RootElement.GetProperty("edges").GetArrayLength() == 1 && lineageFile.RootElement.GetProperty("status").GetString() == "complete", "Lazy lineage path must resolve published dependencies");
    Console.WriteLine("PASS: lineage scope, direction, compound IDs, faults, incomplete references and lazy publication");
    Console.WriteLine("PASS: publication, retained generations, staging failure, empty extraction, filename collisions and split DAX");

    // Change history: what changed between two extractions.
    var then = new DateTimeOffset(2026, 10, 1, 8, 0, 0, TimeSpan.Zero);
    var later = then.AddDays(1);
    var beforeModel = new ModelSnapshot(2, "changes", "Changes", then, [
        Table("Sales", [new("total", "Total", "SUM(Sales[Amount])", false), new("old", "Old", "1", false), new("gone", "Gone", "2", false), new("moved", "Moved", "3", false)])
            with { Columns = [new("amount", "Amount", "Double", false), new("key", "Key", "Int64", false)] },
        Table("Stock", [new("stock", "Stock Count", "5", false)]),
    ], [new("r1", "Sales", "Stock")]);
    var afterModel = beforeModel with { CapturedAt = later, Tables = [
        Table("Sales", [new("total", "Total", "SUM(Sales[Amount]) * 2", false), new("renamed", "Renamed", "1", false), new("added", "Added", "4", true)])
            with { Columns = [new("amount", "Amount", "Decimal", true), new("new", "New", "String", false)] },
        Table("Report", [new("moved", "Moved", "3", false)]),
    ], Relationships = [new("r2", "Sales", "Report")] };
    var changes = ModelChanges.Compare(ModelChanges.Capture(beforeModel), ModelChanges.Capture(afterModel), later);
    string Describe(ChangeEntry entry) => $"{entry.Kind} {entry.Change} {entry.Table}/{entry.Name}" + (entry.Detail is null ? "" : $" ({entry.Detail})");
    var described = changes.Select(Describe).ToArray();
    string[] expected = [
        "measure added Sales/Added", "measure changed Report/Moved (moved from Sales)", "measure renamed Sales/Renamed (was Old)", "measure removed Sales/Gone", "measure changed Sales/Total (DAX edited)",
        "table added Report/Report", "table removed Stock/Stock",
        "column changed Sales/Amount (Double → Decimal · now hidden)", "column removed Sales/Key", "column added Sales/New",
        "relationship added Sales/Report", "relationship removed Sales/Stock",
    ];
    Check(described.Order().SequenceEqual(expected.Order()), "Change comparison must find each addition, removal, edit, move and rename: " + string.Join("; ", described));
    Check(changes.Single(entry => entry.Name == "Total") is { Before: "SUM(Sales[Amount])", After: "SUM(Sales[Amount]) * 2" }, "Edited measures must keep their DAX before and after");
    Check(changes.Select(entry => entry.Kind).SequenceEqual(changes.Select(entry => entry.Kind).OrderBy(kind => Array.IndexOf(new[] { "measure", "table", "column", "relationship" }, kind))), "Changes must be grouped measures, tables, columns, then relationships");
    Check(!changes.Any(entry => entry.Name == "Stock Count"), "Measures of a removed table must be covered by the table's entry");
    Check(ModelChanges.Compare(ModelChanges.Capture(afterModel), ModelChanges.Capture(afterModel), later).Count == 0, "An unchanged model must have no changes");

    var started = ModelChanges.Update(null, null, ModelChanges.Capture(beforeModel), then);
    Check(started.TrackedSince == then && started.Entries.Count == 0, "Without earlier history, tracking must start empty at this extraction");
    var olderLog = new ChangesFile(2, then.AddDays(-60), [new(later.AddDays(-40), "table", "added", "Ancient", "Ancient"), new(later.AddDays(-5), "table", "added", "Recent", "Recent")]);
    var updated = ModelChanges.Update(olderLog, ModelChanges.Capture(beforeModel), ModelChanges.Capture(afterModel), later);
    Check(updated.TrackedSince == olderLog.TrackedSince && updated.Entries.Count == changes.Count + 1 && updated.Entries[0].At == later && updated.Entries[^1].Table == "Recent",
        "The log must put new changes first, keep entries inside 30 days and drop older ones");

    var historyOutput = Path.Combine(output, "changes-check");
    async Task<(JsonDocument Graph, ChangesFile Log)> PublishAndRead(ModelSnapshot model)
    {
        await SnapshotWriter.WriteAsync(historyOutput, [model]);
        using var published = JsonDocument.Parse(File.ReadAllText(Path.Combine(historyOutput, "models.json")));
        var publishedGraph = JsonDocument.Parse(File.ReadAllText(Path.Combine(historyOutput, published.RootElement.GetProperty("models")[0].GetProperty("graphPath").GetString()!)));
        var log = JsonSerializer.Deserialize<ChangesFile>(File.ReadAllText(Path.Combine(historyOutput, publishedGraph.RootElement.GetProperty("changesPath").GetString()!)), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        return (publishedGraph, log);
    }
    var (firstGraph, firstLog) = await PublishAndRead(beforeModel);
    Check(firstLog.Entries.Count == 0 && firstLog.TrackedSince == then, "The first published extraction must start an empty history");
    var (_, secondLog) = await PublishAndRead(afterModel);
    Check(secondLog.Entries.Count == changes.Count && secondLog.TrackedSince == then, "The next extraction must log its changes against the published one");
    var (_, thirdLog) = await PublishAndRead(afterModel with { CapturedAt = later.AddHours(2) });
    Check(thirdLog.Entries.Count == changes.Count && thirdLog.Entries.All(entry => entry.At == later), "An unchanged extraction must carry earlier changes forward");
    Check(!JsonSerializer.Serialize(thirdLog.Entries.First(entry => entry.Kind == "table"), webJson).Contains("before"), "Empty change fields must be left out of the file");
    firstGraph.Dispose();
    Console.WriteLine("PASS: change comparison, renames, moves, rolling 30-day log and publication");

    var retentionRoot = Path.Combine(output, "retention-check");
    var retentionSnapshots = Path.Combine(retentionRoot, "snapshots");
    Directory.CreateDirectory(retentionSnapshots);
    var now = DateTime.UtcNow;
    var generations = Enumerable.Range(0, 7).Select(_ => Guid.NewGuid().ToString("N")).ToArray();
    for (var i = 0; i < generations.Length; i++)
    {
        var path = Path.Combine(retentionSnapshots, generations[i]);
        Directory.CreateDirectory(path);
        File.WriteAllText(Path.Combine(path, "fixture.json"), "{}");
        Directory.SetLastWriteTimeUtc(path, now.AddDays(-20 + i));
    }
    // Oldest is still referenced; newest three are retained even outside the grace window.
    File.WriteAllText(Path.Combine(retentionRoot, "models.json"), JsonSerializer.Serialize(new {
        models = new[] { new { graphPath = $"snapshots/{generations[0]}/models/graph.json", searchPath = $"snapshots/{generations[0]}/models/search.json" } }
    }));
    Directory.SetLastWriteTimeUtc(Path.Combine(retentionSnapshots, generations[1]), now.AddDays(-1));
    Directory.CreateDirectory(Path.Combine(retentionSnapshots, "unrelated-folder"));
    SnapshotWriter.PruneGenerations(retentionRoot, now);
    Check(Directory.Exists(Path.Combine(retentionSnapshots, generations[0])), "Manifest-referenced generations must survive retention regardless of age");
    Check(Directory.Exists(Path.Combine(retentionSnapshots, generations[1])), "Recent generations must survive for open readers");
    Check(!Directory.Exists(Path.Combine(retentionSnapshots, generations[2])), "Old unreferenced generations outside the newest three must be pruned");
    Check(generations.Skip(5).All(id => Directory.Exists(Path.Combine(retentionSnapshots, id))), "Newest generations must survive even when old");
    Check(Directory.Exists(Path.Combine(retentionSnapshots, "unrelated-folder")), "Retention must ignore directories it does not own");
    File.WriteAllText(Path.Combine(retentionRoot, "models.json"), "{\"models\":[{\"graphPath\":\"legacy/graph.json\",\"searchPath\":\"legacy/search.json\"}]}");
    var retained = Directory.GetDirectories(retentionSnapshots).Length;
    SnapshotWriter.PruneGenerations(retentionRoot, now.AddDays(30));
    Check(Directory.GetDirectories(retentionSnapshots).Length == retained, "Unknown manifest layouts must disable pruning");
    Console.WriteLine("PASS: snapshot retention protects active/recent/newest generations and unrelated directories");

    var lockRoot = Path.Combine(output, "lock-check");
    using (SnapshotLock.Acquire(lockRoot))
    {
        var rejected = false;
        try { using var second = SnapshotLock.Acquire(lockRoot); }
        catch (SnapshotLockedException exception) { rejected = exception.Message.Contains("already writing"); }
        Check(rejected, "A second writer must be rejected immediately with a clear message");
    }
    using (SnapshotLock.Acquire(lockRoot)) { }
    Console.WriteLine("PASS: writer lock rejects concurrent runs and is released on dispose");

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

    Check(ServerRetry.TransientReason(new Exception("There's not enough memory to complete this operation.")) == "server out of memory", "Server memory pressure must be retried");
    Check(ServerRetry.TransientReason(new Exception("The XML for Analysis request timed out before it was completed. Timeout value: 120 sec.")) == "request timed out", "Request timeouts must be retried");
    Check(ServerRetry.TransientReason(new Exception("outer", new Exception("A connection cannot be made. Ensure that the server is running."))) == "server not accepting connections", "Inner connection failures must be retried");
    Check(ServerRetry.TransientReason(new ConnectionException()) == "server not accepting connections", "Connection exceptions must be retried by type");
    Check(ServerRetry.TransientReason(new Exception("Either the user does not have access or the database does not exist.")) is null, "Permission and naming errors must fail at once");
    var waits = new List<TimeSpan>();
    var logs = new List<string>();
    var calls = 0;
    var recovered = await ServerRetry.RunAsync(() => ++calls < 3 ? throw new Exception("not enough memory") : "ok", ServerRetry.DefaultDelays, logs.Add, delay => { waits.Add(delay); return Task.CompletedTask; });
    Check(recovered == "ok" && calls == 3 && waits.SequenceEqual(ServerRetry.DefaultDelays) && logs.Count == 2 && logs[1].Contains("attempt 3 of 3"), "Transient failures must retry with the configured delays and report each attempt");
    calls = 0;
    waits.Clear();
    var gaveUp = false;
    try { await ServerRetry.RunAsync<string>(() => { calls++; throw new Exception("timed out"); }, ServerRetry.DefaultDelays, _ => { }, delay => { waits.Add(delay); return Task.CompletedTask; }); }
    catch (Exception exception) when (exception.Message == "timed out") { gaveUp = true; }
    Check(gaveUp && calls == 3 && waits.Count == 2, "Retries must stop after the last attempt and surface the error");
    calls = 0;
    var failedFast = false;
    try { await ServerRetry.RunAsync<string>(() => { calls++; throw new InvalidOperationException("bad server name"); }, ServerRetry.DefaultDelays, _ => { }, _ => throw new Exception("must not wait")); }
    catch (InvalidOperationException) { failedFast = true; }
    Check(failedFast && calls == 1, "Non-transient errors must not be retried");
    Console.WriteLine("PASS: server retry classification, delays, give-up and fail-fast");
}
finally { if (Directory.Exists(output)) Directory.Delete(output, true); }

static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
static IEnumerable<MeasureLineageEdge> MeasureEdges(MeasureLineageSnapshot lineage) =>
    lineage.Edges.Where(edge => lineage.Nodes.Single(node => node.Id == edge.Source).Kind is null);
static IEnumerable<MeasureLineageEdge> ColumnEdges(MeasureLineageSnapshot lineage) =>
    lineage.Edges.Where(edge => lineage.Nodes.Single(node => node.Id == edge.Source).Kind == "column");

// Stands in for the Analysis Services client's ConnectionException, which retries match by type name.
internal sealed class ConnectionException() : Exception("connect failed");

