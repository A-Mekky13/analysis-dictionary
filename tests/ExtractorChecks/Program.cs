using System.Text.Json;
using AnalysisDictionary.Extractor;

var output = Path.Combine(Path.GetTempPath(), $"dictionary-check-{Guid.NewGuid():N}");
try
{
    TableSnapshot Table(string id, IReadOnlyList<MeasureSnapshot> measures) => new(id, id, "fact", false, null, null, null, [], measures, []);
    var small = Table("a/b", [new("m", "Measure", "SUM(T[Value])", false)]);
    var large = Table("a?b", [new("m1", "Large", new string('x', 140_000), false), new("m2", "Small", "1", false)]);
    var snapshot = new ModelSnapshot(2, "test", "Test", DateTimeOffset.UtcNow, [small, large], []);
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
}
finally { if (Directory.Exists(output)) Directory.Delete(output, true); }

static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }

