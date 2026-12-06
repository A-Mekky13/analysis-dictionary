using System.Diagnostics;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Microsoft.AnalysisServices.Tabular;
using XmlaRequestType = Microsoft.AnalysisServices.XmlaRequestType;

namespace AnalysisDictionary.Extractor;

internal sealed class AnalysisServicesSnapshotReader : IDisposable
{
    private static readonly Regex SqlObjectPattern = new(
        @"\b(?:from|join)\s+(?<object>(?:\[[^\]]+\]|[A-Za-z0-9_]+)(?:\s*\.\s*(?:\[[^\]]+\]|[A-Za-z0-9_]+)){1,2})",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex MObjectPattern = new(
        "Schema\\s*=\\s*\"(?<schema>[^\"]+)\"\\s*,\\s*(?:Item|Name)\\s*=\\s*\"(?<item>[^\"]+)\"",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private const string RowNumberSegmentStatement = "SELECT [DATABASE_NAME], [DIMENSION_NAME], [TABLE_ID], [PARTITION_NAME], [COLUMN_ID], [SEGMENT_NUMBER], [TABLE_PARTITION_NUMBER], [RECORDS_COUNT] FROM $SYSTEM.DISCOVER_STORAGE_TABLE_COLUMN_SEGMENTS WHERE LEFT([COLUMN_ID], 9) = 'RowNumber'";

    private readonly Server _server = new();
    private readonly int _requestTimeoutSeconds;
    private readonly Action<string> _log;

    public AnalysisServicesSnapshotReader(string serverName, Action<string> log)
    {
        _log = log;
        var connection = new System.Data.Common.DbConnectionStringBuilder {
            ConnectionString = serverName.Contains('=', StringComparison.Ordinal) ? serverName : $"DataSource={serverName}"
        };
        if (!connection.ContainsKey("Connect Timeout")) connection["Connect Timeout"] = 15;
        if (!connection.ContainsKey("Timeout")) connection["Timeout"] = 15;
        _requestTimeoutSeconds = int.TryParse(connection["Timeout"]?.ToString(), out var timeout) && timeout > 0 ? timeout : 15;
        Timed("Connected", () => _server.Connect(connection.ConnectionString));
    }

    public IReadOnlyList<ModelSnapshot> Read(IReadOnlySet<string> modelAllowlist)
    {
        var capturedAt = DateTimeOffset.UtcNow;
        // Filter by name before touching .Model: reading a database's model makes the server load its full
        // metadata, which for every model on a busy server is slow and can run it out of memory.
        var databases = _server.Databases
            .Cast<Database>()
            .Where(database => modelAllowlist.Count == 0 || modelAllowlist.Contains(database.Name))
            .ToArray();
        foreach (var missing in modelAllowlist.Where(name => !databases.Any(database => database.Name.Equals(name, StringComparison.OrdinalIgnoreCase))))
            Console.Error.WriteLine($"Warning: model '{missing}' was not found on the server.");
        return databases
            // Counting the tables makes the metadata load happen here, so its time is reported on its own.
            .Where(database => Timed($"{database.Name}: metadata", () => database.Model?.Tables.Count) is not null)
            .Select(database => ReadDatabase(database, capturedAt))
            .OrderBy(snapshot => snapshot.Name, StringComparer.OrdinalIgnoreCase)
            .ToArray();
    }

    private ModelSnapshot ReadDatabase(Database database, DateTimeOffset capturedAt)
    {
        var rowCounts = Timed($"{database.Name}: row counts", () => ReadRowCounts(database.Name));
        var partitionCounts = Timed($"{database.Name}: partition row counts", () => ReadPartitionCounts(database, rowCounts));
        var tableIds = database.Model.Tables.ToDictionary(
            table => table,
            table => StableId(table.LineageTag, database.Name, table.Name));

        var tables = database.Model.Tables.Select(table => ReadTable(table, tableIds[table], rowCounts, partitionCounts)).ToArray();
        // A calculated table that is just another table ('Dim Date - Order Date' := 'Dim Date - Service Date') has that table's rows.
        var idsByName = database.Model.Tables.ToDictionary(table => table.Name, table => tableIds[table], StringComparer.OrdinalIgnoreCase);
        tables = tables.Select(table => SourceDetails.CopiedTable(table.CalculatedExpression) is { } copied && idsByName.TryGetValue(copied, out var copiedId) && copiedId != table.Id
            ? table with { CopyOf = copiedId } : table).ToArray();
        var relationships = database.Model.Relationships
            .OfType<SingleColumnRelationship>()
            .Where(relationship => relationship.FromColumn?.Table is not null && relationship.ToColumn?.Table is not null)
            .Select(relationship => new RelationshipSnapshot(
                StableId(null, database.Name, relationship.Name),
                tableIds[relationship.FromColumn.Table],
                tableIds[relationship.ToColumn.Table]))
            .ToArray();

        var lineage = Timed($"{database.Name}: measure lineage", () => DaxMeasureLineage.Build(tables));
        if (lineage.Status != "complete")
            Console.Error.WriteLine($"Warning: {database.Name}: measure lineage {lineage.Status}; {lineage.UnresolvedCount} unresolved references. {lineage.Warning}");
        if (lineage.UnresolvedColumnCount > 0)
            Console.Error.WriteLine($"Note: {database.Name}: {lineage.UnresolvedColumnCount} column references could not be tied to one table and were left out of column usage.");
        return new ModelSnapshot(1, StableId(database.ID, database.Name), database.Name, capturedAt, tables, relationships, lineage);
    }

    private IReadOnlyDictionary<string, IReadOnlyDictionary<string, long>> ReadPartitionCounts(
        Database database, IReadOnlyDictionary<string, long> rowCounts)
    {
        var result = new Dictionary<string, IReadOnlyDictionary<string, long>>(StringComparer.Ordinal);
        try
        {
            var response = SendRowNumberSegments(database.Name);
            var parsed = PartitionRowCountDiscoverer.Parse(response, database.Name);
            if (parsed.Warning is not null)
            {
                Console.Error.WriteLine($"Warning: {database.Name}: {parsed.Warning}");
                return result;
            }
            foreach (var table in database.Model.Tables)
            {
                var expected = table.Partitions.Select(partition => partition.Name).ToArray();
                var counts = PartitionRowCountDiscoverer.Resolve(table.Name, expected,
                    rowCounts.TryGetValue(table.Name, out var total) ? total : null,
                    parsed.Segments, out var warning);
                if (counts is not null) result[table.Name] = counts;
                else if (warning is not null) Console.Error.WriteLine($"Warning: {database.Name}/{table.Name}: {warning}");
            }
        }
        catch (Exception exception)
        {
            Console.Error.WriteLine($"Warning: {database.Name}: storage segment discovery unavailable ({exception.GetType().Name})");
        }
        return result;
    }

    private IReadOnlyDictionary<string, long> ReadRowCounts(string modelName)
    {
        var empty = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        try
        {
            var result = RowCountDiscoverer.Parse(SendDiscover(modelName, "DISCOVER_STORAGE_TABLES"), modelName);
            if (result.Warning is not null) Console.Error.WriteLine($"Warning: {modelName}: {result.Warning}");
            return result.Counts;
        }
        catch (Exception exception)
        {
            Console.Error.WriteLine($"Warning: {modelName}: storage table discovery unavailable ({exception.GetType().Name})");
            return empty;
        }
    }

    private XDocument SendDiscover(string modelName, string requestType, string? objectType = null)
    {
        XNamespace xmla = "urn:schemas-microsoft-com:xml-analysis";
        var request = new XElement(xmla + "Discover",
            new XElement(xmla + "RequestType", requestType),
            new XElement(xmla + "Restrictions", new XElement(xmla + "RestrictionList",
                new XElement(xmla + "DATABASE_NAME", modelName),
                objectType is null ? null : new XElement(xmla + "OBJECT_TYPE", objectType))),
            new XElement(xmla + "Properties", new XElement(xmla + "PropertyList",
                new XElement(xmla + "Catalog", modelName), new XElement(xmla + "Format", "Tabular"),
                new XElement(xmla + "Content", "Data"))));
        var envelope = new XElement(XName.Get("Envelope", "http://schemas.xmlsoap.org/soap/envelope/"),
            new XElement(XName.Get("Body", "http://schemas.xmlsoap.org/soap/envelope/"), request));
        using var reader = _server.SendXmlaRequest(XmlaRequestType.Discover,
            new StringReader(envelope.ToString(System.Xml.Linq.SaveOptions.DisableFormatting)));
        return XDocument.Load(reader);
    }

    private XDocument SendRowNumberSegments(string modelName)
    {
        XNamespace xmla = "urn:schemas-microsoft-com:xml-analysis";
        var request = new XElement(xmla + "Execute",
            new XElement(xmla + "Command", new XElement(xmla + "Statement", RowNumberSegmentStatement)),
            new XElement(xmla + "Properties", new XElement(xmla + "PropertyList",
                new XElement(xmla + "Catalog", modelName), new XElement(xmla + "Timeout", _requestTimeoutSeconds),
                new XElement(xmla + "Format", "Tabular"))));
        var envelope = new XElement(XName.Get("Envelope", "http://schemas.xmlsoap.org/soap/envelope/"),
            new XElement(XName.Get("Body", "http://schemas.xmlsoap.org/soap/envelope/"), request));
        using var reader = _server.SendXmlaRequest(XmlaRequestType.Execute,
            new StringReader(envelope.ToString(System.Xml.Linq.SaveOptions.DisableFormatting)));
        return XDocument.Load(reader);
    }

    private static TableSnapshot ReadTable(Table table, string tableId, IReadOnlyDictionary<string, long> rowCounts,
        IReadOnlyDictionary<string, IReadOnlyDictionary<string, long>> partitionCounts)
    {
        var partitions = table.Partitions.Select(partition =>
        {
            DateTimeOffset? processedAt = partition.RefreshedTime == DateTime.MinValue
                ? null
                : new DateTimeOffset(DateTime.SpecifyKind(partition.RefreshedTime, DateTimeKind.Utc));
            return new PartitionSnapshot(
                StableId(null, tableId, partition.Name),
                partition.Name,
                partitionCounts.TryGetValue(table.Name, out var counts) && counts.TryGetValue(partition.Name, out var count) ? count : null,
                processedAt,
                ReadSource(partition) is { } read ? read with { Database = DatabaseOf(partition), Query = (partition.Source as QueryPartitionSource)?.Query } : null);
        }).ToArray();

        var latestProcessedAt = partitions
            .Where(partition => partition.ProcessedAt.HasValue)
            .Select(partition => partition.ProcessedAt)
            .Max();

        // One source per table object: partitions of one source differ only in their query's filter, which is not another source.
        var distinctSources = partitions
            .Select(partition => partition.Source)
            .Where(source => source?.ObjectName is not null)
            .Select(source => source! with { Query = null })
            .DistinctBy(source => (source.ObjectName, source.Kind))
            .ToArray();
        var source = distinctSources.Length switch
        {
            0 when table.Partitions.Any(partition => partition.SourceType == PartitionSourceType.Calculated)
                => new SourceSnapshot(null, "CALCULATED"),
            0 => null,
            1 => distinctSources[0],
            _ => new SourceSnapshot("Multiple sources", null),
        };
        var calculatedExpression = table.Partitions
            .Select(partition => (partition.Source as CalculatedPartitionSource)?.Expression)
            .FirstOrDefault(expression => !string.IsNullOrWhiteSpace(expression));

        var columns = table.Columns
            .Select(column => new ColumnSnapshot(
                StableId((column as IMetadataObjectWithLineage)?.LineageTag, tableId, column.Name),
                column.Name,
                column.DataType.ToString(),
                column.IsHidden,
                string.IsNullOrWhiteSpace((column as DataColumn)?.SourceColumn) ? null : ((DataColumn)column).SourceColumn)).ToArray();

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
            rowCounts.TryGetValue(table.Name, out var rowCount) ? rowCount : null,
            latestProcessedAt,
            source,
            calculatedExpression,
            columns,
            measures,
            partitions);
    }

    /// <summary>The database a partition reads from: its own connection for SQL queries; for Power Query, a
    /// Sql.Database call in its expression or in a data source or shared expression it refers to.</summary>
    private static string? DatabaseOf(Partition partition)
    {
        try
        {
            return partition.Source switch
            {
                QueryPartitionSource query => DatabaseOf(query.DataSource),
                MPartitionSource m => DatabaseInMWithReferences(m.Expression, partition.Table?.Model),
                _ => null,
            };
        }
        catch (Exception exception) when (exception is not OutOfMemoryException)
        {
            return null;
        }
    }

    private static string? DatabaseOf(DataSource? source) => source switch
    {
        ProviderDataSource provider => SourceDetails.DatabaseInConnectionString(provider.ConnectionString),
        StructuredDataSource structured => structured.ConnectionDetails?.Address?.Database,
        _ => null,
    };

    private static string? DatabaseInMWithReferences(string? expression, Model? model)
    {
        if (SourceDetails.DatabaseInM(expression) is { } direct) return direct;
        if (string.IsNullOrWhiteSpace(expression) || model is null) return null;
        foreach (var source in model.DataSources)
            if (SourceDetails.Refers(expression, source.Name) && DatabaseOf(source) is { } fromSource) return fromSource;
        foreach (var shared in model.Expressions)
            if (SourceDetails.Refers(expression, shared.Name) && SourceDetails.DatabaseInM(shared.Expression) is { } fromShared) return fromShared;
        return null;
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
            CalculatedPartitionSource => null,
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

    /// <summary>Runs a step and logs how long it took, so a slow extraction shows which step is slow.</summary>
    private T Timed<T>(string step, Func<T> action)
    {
        var watch = Stopwatch.StartNew();
        var result = action();
        _log($"{step} ({watch.Elapsed.TotalSeconds:0.0}s)");
        return result;
    }

    private void Timed(string step, Action action) => Timed(step, () => { action(); return true; });

    public void Dispose() => _server.Dispose();
}
