using System.Text.Json;
using System.Text.RegularExpressions;

namespace AnalysisDictionary.RowsHelper;

/// <summary>One DWH source of a table and the partitions that read from it.</summary>
public sealed record SourceOption(string ObjectName, string Kind, string? Database, IReadOnlyList<PartitionRef> Partitions, DateTimeOffset? LatestProcessedAt);
/// <summary>A partition reading from a source; <c>Index</c> is its place in the table's own partition order.</summary>
public sealed record PartitionRef(string Name, long? RowCount, DateTimeOffset? ProcessedAt, string? Query, int Index);

/// <summary>What to run for a request, or why nothing can be run.</summary>
public sealed record QueryPlan(string? Sql, string? Refusal, string? RefusalCode, SourceOption? Source, IReadOnlyList<SourceOption> Options,
    IReadOnlyList<string> CopyChain, IReadOnlyDictionary<string, string> ModelNames, string? Database = null, string? CopySql = null);

/// <summary>Works out, from the extractor's own files only, which source a table reads and the read-only query to
/// run on it. Nothing a browser sends becomes SQL: it names a model, a table and (optionally) one of the table's
/// sources, and everything else comes from the snapshot.</summary>
public static class SourcePlan
{
    public const int RowLimit = 200;
    private static readonly Regex SafeRelativePath = new(@"^snapshots/[0-9a-f]{32}/models/[0-9a-f]{64}/(?:graph|tables/[0-9a-f]{64})\.json$", RegexOptions.Compiled);

    /// <summary>Reads a file under the data folder, refusing anything that is not a snapshot graph or table file.</summary>
    public static JsonDocument? ReadData(string dataRoot, string relativePath)
    {
        if (!SafeRelativePath.IsMatch(relativePath)) return null;
        var root = Path.GetFullPath(dataRoot);
        var full = Path.GetFullPath(Path.Combine(root, relativePath));
        if (!full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) || !File.Exists(full)) return null;
        return JsonDocument.Parse(File.ReadAllText(full));
    }

    /// <summary>The detail file path of each table in a model's graph, by table id.</summary>
    public static IReadOnlyDictionary<string, string> DetailPaths(string dataRoot, string modelId)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        var modelsFile = Path.Combine(dataRoot, "models.json");
        if (!File.Exists(modelsFile)) return result;
        using var models = JsonDocument.Parse(File.ReadAllText(modelsFile));
        var graphPath = models.RootElement.GetProperty("models").EnumerateArray()
            .Where(model => model.GetProperty("id").GetString() == modelId)
            .Select(model => model.GetProperty("graphPath").GetString())
            .FirstOrDefault();
        if (graphPath is null) return result;
        using var graph = ReadData(dataRoot, graphPath);
        if (graph is null) return result;
        foreach (var table in graph.RootElement.GetProperty("tables").EnumerateArray())
            if (table.TryGetProperty("detailPath", out var path) && path.GetString() is { } detail && table.GetProperty("id").GetString() is { } id)
                result[id] = detail;
        return result;
    }

    /// <summary>The plan for a table's rows. <paramref name="loadDetail"/> returns a table's detail file by id. A source
    /// runs in its own database when that is <paramref name="database"/> (the default, also used when none is recorded)
    /// or one of <paramref name="otherDatabases"/> on the same server; any other database is refused.</summary>
    public static QueryPlan Plan(string tableId, string? chosenSource, string database, Func<string, JsonElement?> loadDetail,
        IReadOnlyCollection<string>? otherDatabases = null)
    {
        var chain = new List<string>();
        var current = tableId;
        JsonElement? detail = null;
        // A calculated copy has its original's rows: follow the copies to a table that is loaded from a source.
        for (var hops = 0; hops < 10; hops++)
        {
            detail = loadDetail(current);
            if (detail is null) return Refuse("This table's details were not found in the snapshot.", "missing");
            chain.Add(Text(detail.Value, "name") ?? current);
            if (Text(detail.Value, "copyOf") is not { } next || next == current) break;
            current = next;
        }
        var table = detail!.Value;
        var modelNames = ModelNames(table);
        var options = Options(table);
        if (options.Count == 0)
        {
            var kind = table.TryGetProperty("source", out var source) && source.ValueKind == JsonValueKind.Object ? Text(source, "kind") : null;
            return kind == "CALCULATED"
                ? new QueryPlan(null, "This table is computed inside the model from other tables, so it has no source of its own to query.", "derived", null, options, chain, modelNames)
                : Refuse("No source is recorded for this table.", "no-source", chain);
        }

        var option = chosenSource is null
            ? options[0]
            : options.FirstOrDefault(item => item.ObjectName.Equals(chosenSource, StringComparison.OrdinalIgnoreCase));
        if (option is null) return Refuse("That source is not one of this table's sources.", "unknown-source", chain, options);
        var target = option.Database ?? database;
        if (!target.Equals(database, StringComparison.OrdinalIgnoreCase))
        {
            // Use the configured spelling, so a database name in the snapshot never reaches the connection unchecked.
            var allowed = otherDatabases?.FirstOrDefault(name => name.Equals(target, StringComparison.OrdinalIgnoreCase));
            if (allowed is null)
                return new QueryPlan(null, $"This source is loaded from the {target} database, which this site is not set up to read.", "outside", option, options, chain, modelNames);
            target = allowed;
        }

        var sql = option.Kind == "SQL QUERY"
            ? option.Partitions.OrderByDescending(partition => partition.ProcessedAt).Select(partition => partition.Query).FirstOrDefault(query => !string.IsNullOrWhiteSpace(query))
            : null;
        var copy = sql is null ? ObjectQuery(option.ObjectName, target, RowLimit) + ";" : sql.Trim();
        sql ??= ObjectQuery(option.ObjectName, target);
        return sql is null
            ? new QueryPlan(null, "The source's name could not be read safely.", "bad-name", option, options, chain, modelNames)
            : new QueryPlan(sql, null, null, option, options, chain, modelNames, target, ForSsms(target, copy));
    }

    /// <summary>The table's sources, the one holding the most recently processed partition first.</summary>
    public static IReadOnlyList<SourceOption> Options(JsonElement table)
    {
        if (!table.TryGetProperty("partitions", out var partitions)) return [];
        var grouped = new Dictionary<string, (string Kind, string? Database, List<PartitionRef> Parts)>(StringComparer.OrdinalIgnoreCase);
        var index = -1;
        foreach (var partition in partitions.EnumerateArray())
        {
            index++;
            if (!partition.TryGetProperty("source", out var source) || source.ValueKind != JsonValueKind.Object) continue;
            var objectName = Text(source, "objectName");
            var kind = Text(source, "kind");
            if (objectName is null || kind is null || kind == "CALCULATED") continue;
            if (!grouped.TryGetValue(objectName, out var entry)) grouped[objectName] = entry = (kind, Text(source, "database"), []);
            entry.Parts.Add(new PartitionRef(Text(partition, "name") ?? "", Number(partition, "rowCount"), Time(partition, "processedAt"), Text(source, "query"), index));
        }
        return grouped
            .Select(pair => new SourceOption(pair.Key, pair.Value.Kind, pair.Value.Database, pair.Value.Parts, pair.Value.Parts.Max(part => part.ProcessedAt)))
            .OrderByDescending(option => option.LatestProcessedAt)
            .ThenBy(option => option.ObjectName, StringComparer.OrdinalIgnoreCase)
            .ToArray();
    }

    /// <summary>The query to copy into SSMS: it names its database, then the same SELECT the window ran (200 rows, not
    /// the extra one the window asks for), or a SQL-query partition's own query exactly as the model has it.</summary>
    public static string ForSsms(string database, string query) => $"USE {Quote(database)};\n\n{query}";

    /// <summary>SELECT TOP (n) * from a schema.object (or database.schema.object in the same database). The window asks
    /// for one row past the limit, so the reader can tell whether there are more. Null when the name has an unexpected shape.</summary>
    public static string? ObjectQuery(string objectName, string database, int top = RowLimit + 1)
    {
        var parts = objectName.Split('.');
        if (parts.Any(string.IsNullOrWhiteSpace)) return null;
        if (parts.Length == 3)
        {
            if (!parts[0].Equals(database, StringComparison.OrdinalIgnoreCase)) return null;
            parts = parts[1..];
        }
        if (parts.Length != 2) return null;
        return $"SELECT TOP ({top}) * FROM {Quote(parts[0])}.{Quote(parts[1])}";
    }

    private static readonly Regex InvalidObject = new(@"Invalid object name '(?<name>[^']+)'", RegexOptions.Compiled);

    /// <summary>The object SQL Server could not find, from its "Invalid object name" message.</summary>
    public static string? MissingObject(string message) => InvalidObject.Match(message) is { Success: true } match ? match.Groups["name"].Value : null;

    /// <summary>Whether two names point at the same object, ignoring brackets, case and a leading database or "dbo".</summary>
    public static bool SameObject(string reported, string source)
    {
        static string[] Parts(string name) => name.Replace("[", "").Replace("]", "").Split('.');
        var left = Parts(reported);
        var right = Parts(source);
        var length = Math.Min(left.Length, right.Length);
        if (length == 1 && left.Length != right.Length) return false;
        return left[^length..].SequenceEqual(right[^length..], StringComparer.OrdinalIgnoreCase);
    }

    public static string Quote(string name) => $"[{name.Replace("]", "]]", StringComparison.Ordinal)}]";

    /// <summary>Model column names by the source column they load from, to show under the source's own names.</summary>
    public static IReadOnlyDictionary<string, string> ModelNames(JsonElement table)
    {
        var names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!table.TryGetProperty("columns", out var columns)) return names;
        foreach (var column in columns.EnumerateArray())
            if (Text(column, "sourceColumn") is { } source && Text(column, "name") is { } name)
                names.TryAdd(source, name);
        return names;
    }

    private static QueryPlan Refuse(string message, string code, IReadOnlyList<string>? chain = null, IReadOnlyList<SourceOption>? options = null) =>
        new(null, message, code, null, options ?? [], chain ?? [], new Dictionary<string, string>());

    private static string? Text(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    private static long? Number(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var number) ? number : null;
    private static DateTimeOffset? Time(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String && value.TryGetDateTimeOffset(out var time) ? time : null;
}
