using System.Text.Json;
using System.Security.Cryptography;
using System.Text;

namespace AnalysisDictionary.Extractor;

internal static class SnapshotWriter
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = false };

    // Callers must hold SnapshotLock for the output directory; publication and pruning
    // assume no other extractor process is writing there.
    public static async Task WriteAsync(string outputDirectory, IReadOnlyList<ModelSnapshot> snapshots)
    {
        if (snapshots.Count == 0) throw new InvalidOperationException("No models were extracted; the last snapshot is unchanged.");
        var fullOutput = Path.GetFullPath(outputDirectory);
        Directory.CreateDirectory(fullOutput);
        var generation = Guid.NewGuid().ToString("N");
        var prefix = $"snapshots/{generation}/models";
        var temporaryManifest = Path.Combine(fullOutput, $".models-{generation}.tmp");
        var stage = Path.Combine(Path.GetTempPath(), $"analysis-dictionary-{Guid.NewGuid():N}");
        Directory.CreateDirectory(stage);

        try
        {
            var manifestItems = new List<ModelManifestItem>();
            var previousFolders = PreviousModelFolders(fullOutput);
            foreach (var snapshot in snapshots)
            {
                var modelFolder = SafeFileName(snapshot.Id);
                var stageModel = Path.Combine(stage, "models", modelFolder);
                Directory.CreateDirectory(Path.Combine(stageModel, "tables"));
                Directory.CreateDirectory(Path.Combine(stageModel, "dax"));
                var lineagePath = snapshot.Lineage is null
                    ? null
                    : $"{prefix}/{modelFolder}/lineage.json";
                var positions = LayoutEngine.Compute(snapshot);

                var graphTables = new List<GraphTableSnapshot>();
                var searchEntries = new List<SearchEntrySnapshot>();
                var tableNumbers = snapshot.Tables.Select((table, index) => (table.Id, index)).ToDictionary(item => item.Id, item => item.index);
                foreach (var table in snapshot.Tables)
                {
                    var tableFile = SafeFileName(table.Id) + ".json";
                    var daxFile = SafeFileName(table.Id) + ".json";
                    var calculatedExpressionPath = string.IsNullOrWhiteSpace(table.CalculatedExpression)
                        ? null
                        : $"{prefix}/{modelFolder}/dax/{SafeFileName(table.Id + "/calculated")}.json";
                    var position = positions[table.Id];
                    graphTables.Add(new GraphTableSnapshot(table.Id, table.Name, table.Kind, table.Hidden, position.X, position.Y, position.Z, $"{prefix}/{modelFolder}/tables/{tableFile}"));
                    searchEntries.Add(new SearchEntrySnapshot("table", table.Name, Normalize(table.Name), table.Id, table.Name, table.Hidden));
                    searchEntries.AddRange(table.Measures.Select(measure => new SearchEntrySnapshot("measure", measure.Name, Normalize(measure.Name), table.Id, table.Name, measure.Hidden || table.Hidden)));
                    searchEntries.AddRange(table.Columns.Select(column => new SearchEntrySnapshot("column", column.Name, Normalize(column.Name), table.Id, table.Name, column.Hidden || table.Hidden)));

                    var expressions = table.Measures.ToDictionary(measure => measure.Id, measure => measure.Expression);
                    var splitDax = JsonSerializer.SerializeToUtf8Bytes(new DaxFile(2, table.Id, expressions), JsonOptions).Length > 128 * 1024;
                    var measureHeaders = table.Measures.Select(measure => new MeasureHeaderSnapshot(measure.Id, measure.Name, measure.Hidden,
                        $"{prefix}/{modelFolder}/dax/{(splitDax ? SafeFileName(table.Id + "/" + measure.Id) + ".json" : daxFile)}")).ToArray();
                    await WriteJsonAsync(Path.Combine(stageModel, "tables", tableFile), new TableDetailFile(2, table.Id, table.Name, table.RowCount, table.LatestProcessedAt, table.Source, calculatedExpressionPath, table.Columns, measureHeaders, table.Partitions, table.CopyOf));
                    if (calculatedExpressionPath is not null)
                        await WriteJsonAsync(Path.Combine(stageModel, "dax", Path.GetFileName(calculatedExpressionPath)),
                            new CalculatedExpressionFile(2, table.Id, table.CalculatedExpression!));
                    if (splitDax)
                    {
                        foreach (var measure in table.Measures)
                            await WriteJsonAsync(Path.Combine(stageModel, "dax", SafeFileName(table.Id + "/" + measure.Id) + ".json"),
                                new DaxFile(2, table.Id, new Dictionary<string, string> { [measure.Id] = measure.Expression }));
                    }
                    else if (table.Measures.Count > 0)
                        await WriteJsonAsync(Path.Combine(stageModel, "dax", daxFile), new DaxFile(2, table.Id, expressions));
                }

                var state = ModelChanges.Capture(snapshot);
                var (previousLog, previousState) = ReadPreviousChanges(previousFolders.GetValueOrDefault(snapshot.Id), snapshot.Name);
                await WriteJsonAsync(Path.Combine(stageModel, "state.json"), state);
                await WriteJsonAsync(Path.Combine(stageModel, "changes.json"), ModelChanges.Update(previousLog, previousState, state, snapshot.CapturedAt));
                await WriteJsonAsync(Path.Combine(stageModel, "graph.json"), new ModelGraphFile(2, snapshot.Id, snapshot.Name, snapshot.CapturedAt, graphTables, snapshot.Relationships, lineagePath, $"{prefix}/{modelFolder}/changes.json"));
                if (snapshot.Lineage is not null)
                    await WriteJsonAsync(Path.Combine(stageModel, "lineage.json"), new MeasureLineageFile(2, snapshot.Id, snapshot.Lineage.Status, snapshot.Lineage.Nodes, snapshot.Lineage.Edges, snapshot.Lineage.UnresolvedCount, snapshot.Lineage.Warning));
                await WriteJsonAsync(Path.Combine(stageModel, "search.json"), new SearchFile(2,
                    snapshot.Tables.Select(table => new SearchTableSnapshot(table.Id, table.Name)).ToArray(),
                    searchEntries.Select(entry => new CompactSearchEntrySnapshot(entry.Type, entry.Name,
                        tableNumbers[entry.TableId], entry.Hidden)).ToArray()));
                manifestItems.Add(new ModelManifestItem(snapshot.Id, snapshot.Name, $"{prefix}/{modelFolder}/graph.json", $"{prefix}/{modelFolder}/search.json", snapshot.Tables.Count, snapshot.Relationships.Count));
            }

            var capturedAt = snapshots.Count == 0 ? DateTimeOffset.UtcNow : snapshots.Max(snapshot => snapshot.CapturedAt);
            await WriteJsonAsync(Path.Combine(stage, "models.json"), new ModelManifest(2, capturedAt, manifestItems));

            var targetModels = Path.Combine(fullOutput, "snapshots", generation, "models");
            Directory.CreateDirectory(targetModels);
            CopyTree(Path.Combine(stage, "models"), targetModels);
            // Copy only to a new immutable generation. Existing readers retain their files.
            File.Copy(Path.Combine(stage, "models.json"), temporaryManifest);
            // Same-directory rename is the publication point; never overwrite live model files.
            File.Move(temporaryManifest, Path.Combine(fullOutput, "models.json"), true);
            try { PruneGenerations(fullOutput, DateTime.UtcNow); }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or JsonException)
            {
                // A successful publication must not be reported as failed because cleanup failed.
                Console.Error.WriteLine("Warning: snapshot published, but old snapshot cleanup could not complete.");
            }
        }
        finally
        {
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
            if (File.Exists(temporaryManifest)) File.Delete(temporaryManifest);
        }
    }

    /// <summary>Model ID to model folder in the currently published generation, read before it is replaced.</summary>
    internal static Dictionary<string, string> PreviousModelFolders(string outputDirectory)
    {
        var folders = new Dictionary<string, string>(StringComparer.Ordinal);
        var manifestPath = Path.Combine(outputDirectory, "models.json");
        if (!File.Exists(manifestPath)) return folders;
        try
        {
            using var manifest = JsonDocument.Parse(File.ReadAllText(manifestPath));
            foreach (var model in manifest.RootElement.GetProperty("models").EnumerateArray())
            {
                var id = model.GetProperty("id").GetString();
                var parts = model.GetProperty("graphPath").GetString()?.Split('/');
                // Only the known layout: snapshots/<generation>/models/<folder>/graph.json.
                if (id is null || parts is not ["snapshots", var generation, "models", var folder, "graph.json"] || !Guid.TryParseExact(generation, "N", out _)
                    || folder.Length != 64 || !folder.All(Uri.IsHexDigit)) continue;
                folders[id] = Path.Combine(outputDirectory, "snapshots", generation, "models", folder);
            }
        }
        catch (Exception exception) when (exception is IOException or JsonException or InvalidOperationException or KeyNotFoundException)
        {
            Console.Error.WriteLine("Warning: the previous snapshot list could not be read; change history starts again from this extraction.");
        }
        return folders;
    }

    internal static (ChangesFile? Log, ChangeState? State) ReadPreviousChanges(string? modelFolder, string modelName)
    {
        if (modelFolder is null) return (null, null);
        var logPath = Path.Combine(modelFolder, "changes.json");
        var statePath = Path.Combine(modelFolder, "state.json");
        // Snapshots from before change tracking have neither file; history starts with this extraction.
        if (!File.Exists(logPath) || !File.Exists(statePath)) return (null, null);
        try
        {
            var log = JsonSerializer.Deserialize<ChangesFile>(File.ReadAllText(logPath), JsonOptions);
            var state = JsonSerializer.Deserialize<ChangeState>(File.ReadAllText(statePath), JsonOptions);
            if (log is { SchemaVersion: 2, Entries: not null } && state is { SchemaVersion: 1, Tables: not null, Relationships: not null }) return (log, state);
        }
        catch (Exception exception) when (exception is IOException or JsonException) { }
        Console.Error.WriteLine($"Warning: {modelName}: the previous change history could not be read; it starts again from this extraction.");
        return (null, null);
    }

    // Called only while holding the writer lock, after successful publication.
    // Preserve at least three generations AND a seven-day window for open readers.
    internal static void PruneGenerations(string outputDirectory, DateTime nowUtc)
    {
        var root = Path.GetFullPath(Path.Combine(outputDirectory, "snapshots"));
        if (!Directory.Exists(root) || IsLink(root)) return;
        using var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(outputDirectory, "models.json")));
        var referenced = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var model in manifest.RootElement.GetProperty("models").EnumerateArray())
        {
            foreach (var property in new[] { "graphPath", "searchPath" })
            {
                if (!model.TryGetProperty(property, out var value)) return;
                var parts = value.GetString()?.Split('/');
                // Unknown layouts: leave everything alone rather than guessing.
                if (parts is null || parts.Length < 3 || parts[0] != "snapshots" || !Guid.TryParseExact(parts[1], "N", out _)) return;
                referenced.Add(parts[1]);
            }
        }
        var generations = new DirectoryInfo(root).EnumerateDirectories()
            .Where(directory => Guid.TryParseExact(directory.Name, "N", out _) && !IsLink(directory.FullName))
            .OrderByDescending(directory => directory.LastWriteTimeUtc).ToArray();
        foreach (var directory in generations.Skip(3))
        {
            if (referenced.Contains(directory.Name) || directory.LastWriteTimeUtc >= nowUtc.AddDays(-7)) continue;
            // Only immediate GUID children of the known snapshot root; never traverse links.
            if (!string.Equals(Path.GetDirectoryName(Path.GetFullPath(directory.FullName)), root, StringComparison.OrdinalIgnoreCase)) continue;
            if (ContainsLink(directory.FullName)) continue;
            Directory.Delete(directory.FullName, true);
        }
    }

    private static bool IsLink(string path) => (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;
    private static bool ContainsLink(string path)
    {
        foreach (var child in Directory.EnumerateFileSystemEntries(path))
        {
            if (IsLink(child)) return true;
            if (Directory.Exists(child) && ContainsLink(child)) return true;
        }
        return false;
    }

    private static void CopyTree(string source, string target)
    {
        foreach (var directory in Directory.EnumerateDirectories(source, "*", SearchOption.AllDirectories))
            Directory.CreateDirectory(directory.Replace(source, target));
        foreach (var file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
            File.Copy(file, file.Replace(source, target), true);
    }

    private static async Task WriteJsonAsync<T>(string path, T value)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await using var stream = File.Create(path);
        await JsonSerializer.SerializeAsync(stream, value, JsonOptions);
    }

    private static string Normalize(string value) => value.Trim().ToLowerInvariant();
    private static string SafeFileName(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();
}
