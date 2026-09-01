using System.Text.RegularExpressions;
using Microsoft.AnalysisServices.Tabular;

namespace AnalysisDictionary.Extractor;

internal sealed class AnalysisServicesSnapshotReader : IDisposable
{
    private static readonly Regex SqlObjectPattern = new(
        @"\b(?:from|join)\s+(?<object>(?:\[[^\]]+\]|[A-Za-z0-9_]+)(?:\s*\.\s*(?:\[[^\]]+\]|[A-Za-z0-9_]+)){1,2})",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex MObjectPattern = new(
        "Schema\\s*=\\s*\"(?<schema>[^\"]+)\"\\s*,\\s*(?:Item|Name)\\s*=\\s*\"(?<item>[^\"]+)\"",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private readonly Server _server = new();

    public AnalysisServicesSnapshotReader(string serverName)
    {
        var connectionString = serverName.Contains('=', StringComparison.Ordinal)
            ? serverName
            : $"DataSource={serverName}";
        _server.Connect(connectionString);
    }

    public IReadOnlyList<ModelSnapshot> Read(IReadOnlySet<string> modelAllowlist)
    {
        var capturedAt = DateTimeOffset.UtcNow;
        return _server.Databases
            .Cast<Database>()
            .Where(database => database.Model is not null)
            .Where(database => modelAllowlist.Count == 0 || modelAllowlist.Contains(database.Name))
            .Select(database => ReadDatabase(database, capturedAt))
            .OrderBy(snapshot => snapshot.Name, StringComparer.OrdinalIgnoreCase)
            .ToArray();
    }

    private static ModelSnapshot ReadDatabase(Database database, DateTimeOffset capturedAt)
    {
        var tableIds = database.Model.Tables.ToDictionary(
            table => table,
            table => StableId(table.LineageTag, database.Name, table.Name));

        var tables = database.Model.Tables.Select(table => ReadTable(table, tableIds[table])).ToArray();
        var relationships = database.Model.Relationships
            .OfType<SingleColumnRelationship>()
            .Where(relationship => relationship.FromColumn?.Table is not null && relationship.ToColumn?.Table is not null)
            .Select(relationship => new RelationshipSnapshot(
                StableId(null, database.Name, relationship.Name),
                tableIds[relationship.FromColumn.Table],
                tableIds[relationship.ToColumn.Table]))
            .ToArray();

        return new ModelSnapshot(1, StableId(database.ID, database.Name), database.Name, capturedAt, tables, relationships);
    }

    private static TableSnapshot ReadTable(Table table, string tableId)
    {
        var partitions = table.Partitions.Select(partition =>
        {
            DateTimeOffset? processedAt = partition.RefreshedTime == DateTime.MinValue
                ? null
                : new DateTimeOffset(DateTime.SpecifyKind(partition.RefreshedTime, DateTimeKind.Utc));
            return new PartitionSnapshot(
                StableId(null, tableId, partition.Name),
                partition.Name,
                null,
                processedAt,
                ReadSource(partition));
        }).ToArray();

        var latestProcessedAt = partitions
            .Where(partition => partition.ProcessedAt.HasValue)
            .Select(partition => partition.ProcessedAt)
            .Max();

        var distinctSources = partitions
            .Select(partition => partition.Source)
            .Where(source => source?.ObjectName is not null)
            .Distinct()
            .ToArray();
        var source = distinctSources.Length switch
        {
            0 => null,
            1 => distinctSources[0],
            _ => new SourceSnapshot("Multiple sources", null),
        };

        var columns = table.Columns.Select(column => new ColumnSnapshot(
            StableId((column as IMetadataObjectWithLineage)?.LineageTag, tableId, column.Name),
            column.Name,
            column.DataType.ToString(),
            column.IsHidden)).ToArray();

        var usedMeasureIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var measures = table.Measures.Select((measure, index) =>
        {
            var baseId = StableId(measure.LineageTag, tableId, measure.Name);
            var id = baseId;
            var suffix = 2;
            while (!usedMeasureIds.Add(id)) id = $"{baseId}--{suffix++}";
            return new MeasureSnapshot(id, measure.Name, measure.Expression ?? string.Empty, measure.IsHidden);
        }).ToArray();

        return new TableSnapshot(
            tableId,
            table.Name,
            ClassifyTable(table),
            table.IsHidden,
            null,
            latestProcessedAt,
            source,
            columns,
            measures,
            partitions);
    }

    private static SourceSnapshot? ReadSource(Partition partition)
    {
        var kind = partition.SourceType switch
        {
            PartitionSourceType.Query => "SQL QUERY",
            PartitionSourceType.M => "POWER QUERY",
            PartitionSourceType.Calculated => "CALCULATED",
            PartitionSourceType.CalculationGroup => "CALCULATION GROUP",
            _ => partition.SourceType.ToString().ToUpperInvariant(),
        };

        var objectName = partition.Source switch
        {
            QueryPartitionSource query => ExtractSqlObject(query.Query),
            MPartitionSource m => ExtractMObject(m.Expression),
            CalculatedPartitionSource => partition.Table.Name,
            _ => null,
        };

        return objectName is null && partition.SourceType == PartitionSourceType.None
            ? null
            : new SourceSnapshot(objectName, kind);
    }

    private static string? ExtractSqlObject(string? query)
    {
        if (string.IsNullOrWhiteSpace(query)) return null;
        var match = SqlObjectPattern.Match(query);
        return match.Success
            ? match.Groups["object"].Value.Replace("[", string.Empty).Replace("]", string.Empty).Replace(" ", string.Empty)
            : null;
    }

    private static string? ExtractMObject(string? expression)
    {
        if (string.IsNullOrWhiteSpace(expression)) return null;
        var match = MObjectPattern.Match(expression);
        return match.Success ? $"{match.Groups["schema"].Value}.{match.Groups["item"].Value}" : null;
    }

    private static string ClassifyTable(Table table)
    {
        if (table.CalculationGroup is not null) return "calculationGroup";
        if (table.Partitions.Any(partition => partition.SourceType == PartitionSourceType.Calculated)) return "calculated";
        if (table.Name.StartsWith("Fact", StringComparison.OrdinalIgnoreCase)) return "fact";
        if (table.Name.StartsWith("Dim", StringComparison.OrdinalIgnoreCase)) return "dimension";
        if (table.Name.StartsWith("Bridge", StringComparison.OrdinalIgnoreCase) || table.Name.StartsWith("Helper", StringComparison.OrdinalIgnoreCase)) return "helper";
        return "other";
    }

    private static string StableId(string? preferred, params string[] fallbackParts)
    {
        if (!string.IsNullOrWhiteSpace(preferred)) return preferred;
        return string.Join("--", fallbackParts).Trim().ToLowerInvariant().Replace(' ', '-');
    }

    public void Dispose() => _server.Dispose();
}
