using System.Text.Json;
using System.Security.Cryptography;
using System.Text;

namespace AnalysisDictionary.Extractor;

internal static class SnapshotWriter
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = false };

    public static async Task WriteAsync(string outputDirectory, IReadOnlyList<ModelSnapshot> snapshots)
    {
        if (snapshots.Count == 0) throw new InvalidOperationException("No models were extracted; the last snapshot is unchanged.");
        var fullOutput = Path.GetFullPath(outputDirectory);
        var generation = Guid.NewGuid().ToString("N");
        var prefix = $"snapshots/{generation}/models";
        var temporaryManifest = Path.Combine(fullOutput, $".models-{generation}.tmp");
        var stage = Path.Combine(Path.GetTempPath(), $"analysis-dictionary-{Guid.NewGuid():N}");
        Directory.CreateDirectory(stage);

        try
        {
            var manifestItems = new List<ModelManifestItem>();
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
                    await WriteJsonAsync(Path.Combine(stageModel, "tables", tableFile), new TableDetailFile(2, table.Id, table.Name, table.RowCount, table.LatestProcessedAt, table.Source, calculatedExpressionPath, table.Columns, measureHeaders, table.Partitions));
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

                await WriteJsonAsync(Path.Combine(stageModel, "graph.json"), new ModelGraphFile(2, snapshot.Id, snapshot.Name, snapshot.CapturedAt, graphTables, snapshot.Relationships, lineagePath));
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
        }
        finally
        {
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
            if (File.Exists(temporaryManifest)) File.Delete(temporaryManifest);
        }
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
