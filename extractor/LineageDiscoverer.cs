using System.Xml.Linq;
using System.Text.RegularExpressions;

namespace AnalysisDictionary.Extractor;

internal static class LineageDiscoverer
{
    public sealed record RawDependency(string Table, string Object, string ObjectType, string ReferencedTable, string ReferencedObject, string ReferencedObjectType);

    // Retained as an offline XMLA diagnostic parser with fixture tests. Production
    // extraction uses DaxMeasureLineage; Resolve/NodeId below remain shared.
    public static IReadOnlyList<RawDependency> Parse(XDocument document, string modelName, out string? warning)
    {
        warning = null;
        var errors = document.Descendants().Where(element => element.Name.LocalName is "Error" or "Fault").ToArray();
        if (errors.Length > 0)
        {
            var details = errors.Take(3).Select(error =>
            {
                var code = error.Attribute("ErrorCode")?.Value ?? error.Descendants().FirstOrDefault(e => e.Name.LocalName == "faultcode")?.Value;
                var message = error.Attribute("Description")?.Value ?? error.Descendants().FirstOrDefault(e => e.Name.LocalName is "faultstring" or "Text" or "Description")?.Value;
                return SanitizeDiagnostic($"{code ?? "no code"}: {message ?? "No error description supplied"}");
            });
            throw new InvalidOperationException($"DISCOVER_CALC_DEPENDENCY returned an XMLA error: {string.Join(" | ", details)}");
        }
        if (!document.Descendants().Any(element => element.Name == XName.Get("root", "urn:schemas-microsoft-com:xml-analysis:rowset")))
            throw new InvalidOperationException($"Dependency response has no expected XMLA rowset. Received root: {document.Root?.Name}; root elements: {string.Join(", ", document.Descendants().Where(e => e.Name.LocalName == "root").Take(3).Select(e => e.Name.ToString()))}.");
        try
        {
            var rows = document.Descendants().Where(element => element.Name.LocalName == "row");
            var result = new List<RawDependency>();
            foreach (var row in rows)
            {
                var database = Value(row, "DATABASE_NAME");
                if (!string.IsNullOrWhiteSpace(database) && !string.Equals(database, modelName, StringComparison.OrdinalIgnoreCase)) continue;
                var table = Value(row, "TABLE") ?? Value(row, "TABLE_NAME");
                var obj = Value(row, "OBJECT");
                var objectType = Value(row, "OBJECT_TYPE");
                var referencedTable = Value(row, "REFERENCED_TABLE") ?? Value(row, "REFERENCED_TABLE_NAME");
                var referencedObject = Value(row, "REFERENCED_OBJECT");
                var referencedObjectType = Value(row, "REFERENCED_OBJECT_TYPE");
                if (string.IsNullOrWhiteSpace(objectType) || string.IsNullOrWhiteSpace(referencedObjectType))
                {
                    warning ??= "Dependency rows with missing object types were omitted.";
                    continue;
                }
                if (!IsMeasure(objectType) || !IsMeasure(referencedObjectType)) continue;
                if (string.IsNullOrWhiteSpace(table) || string.IsNullOrWhiteSpace(obj) ||
                    string.IsNullOrWhiteSpace(referencedTable) || string.IsNullOrWhiteSpace(referencedObject))
                {
                    warning ??= "DISCOVER_CALC_DEPENDENCY contained an incomplete dependency row.";
                    continue;
                }
                result.Add(new RawDependency(table, obj, objectType ?? string.Empty, referencedTable, referencedObject, referencedObjectType ?? string.Empty));
            }
            return result;
        }
        catch (Exception exception)
        {
            warning = $"Could not parse DISCOVER_CALC_DEPENDENCY ({exception.GetType().Name}).";
            return [];
        }
    }

    public static MeasureLineageSnapshot Resolve(
        IReadOnlyList<RawDependency> dependencies,
        IReadOnlyList<TableSnapshot> tables,
        string? warning = null)
    {
        var nodes = tables.SelectMany(table => table.Measures.Select(measure =>
            new MeasureLineageNode(NodeId(table.Id, measure.Id), measure.Name, table.Id, table.Name, measure.Hidden || table.Hidden))).ToArray();
        var byName = nodes.GroupBy(node => Key(node.TableName, node.Name))
            .ToDictionary(group => group.Key, group => group.First(), StringComparer.OrdinalIgnoreCase);
        var edges = new HashSet<(string Source, string Target)>();
        var unresolved = 0;
        foreach (var dependency in dependencies)
        {
            if (!IsMeasure(dependency.ObjectType) || !IsMeasure(dependency.ReferencedObjectType)) continue;
            if (!byName.TryGetValue(Key(dependency.ReferencedTable, dependency.ReferencedObject), out var source) ||
                !byName.TryGetValue(Key(dependency.Table, dependency.Object), out var target))
            {
                unresolved++;
                continue;
            }
            if (source.Id != target.Id) edges.Add((source.Id, target.Id));
        }
        var status = warning is not null ? (nodes.Length == 0 ? "unavailable" : "partial") : unresolved > 0 ? "partial" : "complete";
        return new MeasureLineageSnapshot(status, nodes, edges.OrderBy(edge => edge.Source, StringComparer.Ordinal).ThenBy(edge => edge.Target, StringComparer.Ordinal).Select(edge => new MeasureLineageEdge(edge.Source, edge.Target)).ToArray(), unresolved, warning);
    }

    private static bool IsMeasure(string value) => value.Equals("MEASURE", StringComparison.OrdinalIgnoreCase);
    // Diagnostics stay in the local console, never in published snapshot metadata.
    public static string DescribeException(Exception exception) => string.Join(" -> ", ExceptionChain(exception)
        .Take(3).Select(error => $"{error.GetType().Name}: {SanitizeDiagnostic(error.Message)}"));

    private static IEnumerable<Exception> ExceptionChain(Exception exception)
    {
        for (Exception? current = exception; current is not null; current = current.InnerException) yield return current;
    }

    public static string SanitizeDiagnostic(string message)
    {
        var safe = Regex.Replace(message, @"(?is)<(?:Statement|Expression|ConnectionString)\b[^>]*>.*?</(?:Statement|Expression|ConnectionString)>", "[redacted]");
        safe = Regex.Replace(safe, "(?i)\\b(?:password|pwd|user\\s*id|uid|data\\s*source|datasource|server|access\\s*token)\\s*=\\s*(?:\"[^\"]*\"|'[^']*'|[^;\\r\\n]*)", "[connection setting redacted]");
        safe = Regex.Replace(safe, @"\s+", " ").Trim();
        return safe.Length <= 800 ? safe : safe[..800] + "…";
    }
    private static string Key(string table, string name) => $"{table.Trim().ToLowerInvariant()}\u001f{name.Trim().ToLowerInvariant()}";
    public static string NodeId(string tableId, string measureId) => $"{tableId}\u001f{measureId}";
    private static string? Value(XElement row, string name) => row.Elements().FirstOrDefault(element => element.Name.LocalName.Equals(name, StringComparison.OrdinalIgnoreCase))?.Value.Trim();
}

