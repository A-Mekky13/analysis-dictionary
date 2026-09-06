using System.Globalization;
using System.Xml.Linq;

namespace AnalysisDictionary.Extractor;

/// <summary>Parses the read-only DISCOVER_STORAGE_TABLES rowset and resolves logical table totals.</summary>
internal static class RowCountDiscoverer
{
    internal sealed record ParseResult(IReadOnlyDictionary<string, long> Counts, string? Warning);

    public static ParseResult Parse(string response, string? modelName = null)
    {
        XDocument document;
        try
        {
            document = XDocument.Parse(response, LoadOptions.PreserveWhitespace);
        }
        catch (Exception exception) when (exception is FormatException or System.Xml.XmlException)
        {
            return new ParseResult(new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase), "storage table response was not valid XML");
        }

        return Parse(document, modelName);
    }

    public static ParseResult Parse(XDocument document, string? modelName = null)
    {
        if (document.Descendants().Any(element => element.Name.LocalName.Equals("Error", StringComparison.OrdinalIgnoreCase) || element.Name.LocalName.Equals("Fault", StringComparison.OrdinalIgnoreCase)))
            return new ParseResult(new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase), "storage table discovery returned an XMLA error");

        var candidates = new Dictionary<string, List<long>>(StringComparer.OrdinalIgnoreCase);
        foreach (var row in document.Descendants().Where(element => element.Name.LocalName.Equals("row", StringComparison.OrdinalIgnoreCase)))
        {
            string? Value(string name) {
                var elements = row.Elements().Where(element => element.Name.LocalName.Equals(name, StringComparison.OrdinalIgnoreCase)).ToArray();
                return elements.Length == 1 ? elements[0].Value : null;
            }
            if (modelName is not null && !string.Equals(Value("DATABASE_NAME"), modelName, StringComparison.Ordinal)) continue;
            var tableId = Value("TABLE_ID");
            var tableName = Value("DIMENSION_NAME");
            if (string.IsNullOrWhiteSpace(tableId) || IsInternal(tableId) || string.IsNullOrWhiteSpace(tableName))
                continue;

            if (!long.TryParse(Value("ROWS_COUNT"), NumberStyles.Integer, CultureInfo.InvariantCulture, out var count) || count < 0)
                continue;

            if (!candidates.TryGetValue(tableName, out var counts))
                candidates[tableName] = counts = [];
            counts.Add(count);
        }

        var result = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        var ambiguous = new List<string>();
        foreach (var (tableName, counts) in candidates)
        {
            if (counts.Distinct().Count() == 1)
                result[tableName] = counts[0];
            else
                ambiguous.Add(tableName);
        }

        var warning = ambiguous.Count == 0
            ? null
            : $"storage table discovery had conflicting counts for {ambiguous.Count} table(s); those counts were omitted";
        return new ParseResult(result, warning);
    }

    public static bool IsInternal(string? tableId) =>
        tableId is not null && (tableId.StartsWith("H$", StringComparison.OrdinalIgnoreCase) ||
                                tableId.StartsWith("U$", StringComparison.OrdinalIgnoreCase) ||
                                tableId.StartsWith("R$", StringComparison.OrdinalIgnoreCase));
}
