using System.Globalization;
using System.Xml.Linq;

namespace AnalysisDictionary.Extractor;

internal static class PartitionRowCountDiscoverer
{
    internal sealed record Segment(string DatabaseName, string TableName, string PartitionName, string ColumnId, long SegmentNumber, long RecordsCount);
    internal sealed record ParseResult(IReadOnlyList<Segment> Segments, string? Warning);

    public static ParseResult Parse(string response, string modelName)
    {
        XDocument document;
        try { document = XDocument.Parse(response, LoadOptions.PreserveWhitespace); }
        catch (Exception exception) when (exception is FormatException or System.Xml.XmlException)
        { return new ParseResult([], "storage segment response was not valid XML"); }

        return Parse(document, modelName);
    }

    public static ParseResult Parse(XDocument document, string modelName)
    {
        if (document.Descendants().Any(element => element.Name.LocalName.Equals("Error", StringComparison.OrdinalIgnoreCase) || element.Name.LocalName.Equals("Fault", StringComparison.OrdinalIgnoreCase)))
            return new ParseResult([], "storage segment discovery returned an XMLA error");

        var segments = new List<Segment>();
        var invalid = false;
        foreach (var row in document.Descendants().Where(element => element.Name.LocalName.Equals("row", StringComparison.OrdinalIgnoreCase)))
        {
            var fields = row.Elements().GroupBy(element => element.Name.LocalName, StringComparer.OrdinalIgnoreCase).ToArray();
            if (fields.Any(group => group.Count() != 1)) { invalid = true; continue; }
            var values = fields.ToDictionary(group => group.Key, group => group.Single().Value, StringComparer.OrdinalIgnoreCase);
            if (!values.TryGetValue("TABLE_ID", out var tableId) || string.IsNullOrWhiteSpace(tableId) || RowCountDiscoverer.IsInternal(tableId)) continue;
            if (!values.TryGetValue("DATABASE_NAME", out var databaseName) || !string.Equals(databaseName, modelName, StringComparison.OrdinalIgnoreCase)) continue;
            if (!values.TryGetValue("DIMENSION_NAME", out var tableName) || string.IsNullOrWhiteSpace(tableName) ||
                !values.TryGetValue("PARTITION_NAME", out var partitionName) || string.IsNullOrWhiteSpace(partitionName) ||
                !values.TryGetValue("COLUMN_ID", out var columnId) || string.IsNullOrWhiteSpace(columnId) ||
                !values.TryGetValue("SEGMENT_NUMBER", out var segmentText) ||
                !long.TryParse(segmentText, NumberStyles.Integer, CultureInfo.InvariantCulture, out var segmentNumber) || segmentNumber < 0 ||
                !values.TryGetValue("RECORDS_COUNT", out var recordsText) ||
                !long.TryParse(recordsText, NumberStyles.Integer, CultureInfo.InvariantCulture, out var recordsCount) || recordsCount < 0)
                { invalid = true; continue; }
            segments.Add(new Segment(databaseName, tableName, partitionName, columnId, segmentNumber, recordsCount));
        }
        return new ParseResult(segments, invalid ? "storage segment discovery contained invalid or incomplete counts" : null);
    }

    public static IReadOnlyDictionary<string, long>? Resolve(
        string tableName,
        IReadOnlyCollection<string> expectedPartitionNames,
        long? reportedTableTotal,
        IReadOnlyList<Segment> segments,
        out string? warning)
    {
        warning = null;
        if (!reportedTableTotal.HasValue || reportedTableTotal.Value < 0)
        { warning = "partition counts omitted because the table total is unavailable"; return null; }

        var rows = segments.Where(segment => string.Equals(segment.TableName, tableName, StringComparison.Ordinal)).ToArray();
        var unique = new Dictionary<(string Partition, string Column, long Segment), long>();
        foreach (var segment in rows)
        {
            var key = (segment.PartitionName, segment.ColumnId, segment.SegmentNumber);
            if (unique.TryGetValue(key, out var existing))
            {
                if (existing != segment.RecordsCount)
                { warning = "partition counts omitted because duplicate segment counts conflict"; return null; }
                continue;
            }
            unique.Add(key, segment.RecordsCount);
        }

        var partitionTotals = new Dictionary<string, long>(StringComparer.Ordinal);
        foreach (var partition in rows.Select(segment => segment.PartitionName).Distinct(StringComparer.Ordinal))
        {
            var columnTotals = unique.Where(pair => pair.Key.Partition == partition)
                .GroupBy(pair => pair.Key.Column, StringComparer.Ordinal)
                .Select(column => SumChecked(column.Select(pair => pair.Value)))
                .ToArray();
            if (columnTotals.Length == 0 || columnTotals.Any(total => !total.HasValue) || columnTotals.Distinct().Count() != 1)
            { warning = "partition counts omitted because column totals do not reconcile"; return null; }
            partitionTotals.Add(partition, columnTotals[0]!.Value);
        }

        if (expectedPartitionNames.Any(name => !partitionTotals.ContainsKey(name)))
        { warning = "partition counts omitted because storage rows did not cover every model partition"; return null; }
        if (partitionTotals.Keys.Any(name => !expectedPartitionNames.Contains(name, StringComparer.Ordinal)))
        { warning = "partition counts omitted because storage rows contained an unexpected model partition"; return null; }
        var total = SumChecked(partitionTotals.Values);
        if (!total.HasValue || total.Value != reportedTableTotal.Value)
        { warning = "partition counts omitted because they do not reconcile to the table total"; return null; }
        return partitionTotals;
    }

    private static long? SumChecked(IEnumerable<long> values)
    {
        try { return checked(values.Aggregate(0L, (sum, value) => checked(sum + value))); }
        catch (OverflowException) { return null; }
    }
}
