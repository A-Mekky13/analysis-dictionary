using System.Text.Json;

namespace AnalysisDictionary.Extractor;

internal static class SnapshotWriter
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = false };

    public static async Task WriteAsync(string outputDirectory, IReadOnlyList<ModelSnapshot> snapshots)
    {
        var fullOutput = Path.GetFullPath(outputDirectory);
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
                var positions = LayoutEngine.Compute(snapshot);

                var graphTables = new List<GraphTableSnapshot>();
                var searchEntries = new List<SearchEntrySnapshot>();
                foreach (var table in snapshot.Tables)
                {
                    var tableFile = SafeFileName(table.Id) + ".json";
                    var daxFile = SafeFileName(table.Id) + ".json";
                    var position = positions[table.Id];
                    graphTables.Add(new GraphTableSnapshot(table.Id, table.Name, table.Kind, table.Hidden, position.X, position.Y, position.Z, $"models/{modelFolder}/tables/{tableFile}"));
                    searchEntries.Add(new SearchEntrySnapshot("table", table.Name, Normalize(table.Name), table.Id, table.Name, table.Hidden));
                    searchEntries.AddRange(table.Measures.Select(measure => new SearchEntrySnapshot("measure", measure.Name, Normalize(measure.Name), table.Id, table.Name, measure.Hidden || table.Hidden)));
                    searchEntries.AddRange(table.Columns.Select(column => new SearchEntrySnapshot("column", column.Name, Normalize(column.Name), table.Id, table.Name, column.Hidden || table.Hidden)));

                    var measureHeaders = table.Measures.Select(measure => new MeasureHeaderSnapshot(measure.Id, measure.Name, measure.Hidden, $"models/{modelFolder}/dax/{daxFile}")).ToArray();
                    await WriteJsonAsync(Path.Combine(stageModel, "tables", tableFile), new TableDetailFile(2, table.Id, table.Name, table.RowCount, table.LatestProcessedAt, table.Source, table.Columns, measureHeaders, table.Partitions));
                    if (table.Measures.Count > 0)
                        await WriteJsonAsync(Path.Combine(stageModel, "dax", daxFile), new DaxFile(2, table.Id, table.Measures.ToDictionary(measure => measure.Id, measure => measure.Expression)));
                }

                await WriteJsonAsync(Path.Combine(stageModel, "graph.json"), new ModelGraphFile(2, snapshot.Id, snapshot.Name, snapshot.CapturedAt, graphTables, snapshot.Relationships));
                await WriteJsonAsync(Path.Combine(stageModel, "search.json"), new SearchFile(2, searchEntries));
                manifestItems.Add(new ModelManifestItem(snapshot.Id, snapshot.Name, $"models/{modelFolder}/graph.json", $"models/{modelFolder}/search.json", snapshot.Tables.Count, snapshot.Relationships.Count));
            }

            var capturedAt = snapshots.Count == 0 ? DateTimeOffset.UtcNow : snapshots.Max(snapshot => snapshot.CapturedAt);
            await WriteJsonAsync(Path.Combine(stage, "models.json"), new ModelManifest(2, capturedAt, manifestItems));

            var targetModels = Path.Combine(fullOutput, "models");
            Directory.CreateDirectory(targetModels);
            CopyTree(Path.Combine(stage, "models"), targetModels);
            File.Copy(Path.Combine(stage, "models.json"), Path.Combine(fullOutput, "models.json"), true);
        }
        finally
        {
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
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
    private static string SafeFileName(string value) => string.Concat(value.Select(character => Path.GetInvalidFileNameChars().Contains(character) ? '-' : character));
}
