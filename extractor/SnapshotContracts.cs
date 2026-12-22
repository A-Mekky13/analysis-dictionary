using System.Text.Json.Serialization;

namespace AnalysisDictionary.Extractor;

internal sealed record ModelSnapshot(int SchemaVersion, string Id, string Name, DateTimeOffset CapturedAt, IReadOnlyList<TableSnapshot> Tables, IReadOnlyList<RelationshipSnapshot> Relationships, MeasureLineageSnapshot? Lineage = null);
// CopyOf: for a calculated table that is a plain copy of another table (e.g. a role-playing date table), that table's id.
internal sealed record TableSnapshot(string Id, string Name, string Kind, bool Hidden, long? RowCount, DateTimeOffset? LatestProcessedAt, SourceSnapshot? Source, string? CalculatedExpression, IReadOnlyList<ColumnSnapshot> Columns, IReadOnlyList<MeasureSnapshot> Measures, IReadOnlyList<PartitionSnapshot> Partitions,
    string? CopyOf = null);
// SourceColumn: the column of the table's source this model column is loaded from (absent for calculated columns).
internal sealed record ColumnSnapshot(string Id, string Name, string DataType, bool Hidden,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SourceColumn = null);
internal sealed record MeasureSnapshot(string Id, string Name, string Expression, bool Hidden);
internal sealed record PartitionSnapshot(string Id, string Name, long? RowCount, DateTimeOffset? ProcessedAt, SourceSnapshot? Source);
// Database: the source database's name (never the server). Query: a SQL-query partition's own query text.
internal sealed record SourceSnapshot(string? ObjectName, string? Kind,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Database = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Query = null);
internal sealed record RelationshipSnapshot(string Id, string SourceTableId, string TargetTableId);
// Kind is "column" for columns that measures read; measure nodes leave it out.
internal sealed record MeasureLineageNode(string Id, string Name, string TableId, string TableName, bool Hidden,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Kind = null);
internal sealed record MeasureLineageEdge(string Source, string Target);
internal sealed record MeasureLineageSnapshot(string Status, IReadOnlyList<MeasureLineageNode> Nodes, IReadOnlyList<MeasureLineageEdge> Edges, int UnresolvedCount = 0, string? Warning = null, int UnresolvedColumnCount = 0);
internal sealed record MeasureLineageFile(int SchemaVersion, string Id, string Status, IReadOnlyList<MeasureLineageNode> Nodes, IReadOnlyList<MeasureLineageEdge> Edges, int UnresolvedCount, string? Warning);
internal sealed record ModelManifest(int SchemaVersion, DateTimeOffset CapturedAt, IReadOnlyList<ModelManifestItem> Models);
internal sealed record ModelManifestItem(string Id, string Name, string GraphPath, string SearchPath, int TableCount, int RelationshipCount);
internal sealed record NodePosition(double X, double Y, double Z);
internal sealed record GraphTableSnapshot(string Id, string Name, string Kind, bool Hidden, double X, double Y, double Z, string DetailPath);
internal sealed record ModelGraphFile(int SchemaVersion, string Id, string Name, DateTimeOffset CapturedAt, IReadOnlyList<GraphTableSnapshot> Tables, IReadOnlyList<RelationshipSnapshot> Relationships, string? LineagePath = null, string? ChangesPath = null);
// Change history: state.json is what the next extraction compares against; changes.json is the log the app shows.
internal sealed record ChangeState(int SchemaVersion, IReadOnlyList<ChangeStateTable> Tables, IReadOnlyList<ChangeStateRelationship> Relationships);
internal sealed record ChangeStateTable(string Name, bool Hidden, IReadOnlyList<ChangeStateColumn> Columns, IReadOnlyList<ChangeStateMeasure> Measures);
internal sealed record ChangeStateColumn(string Name, string DataType, bool Hidden);
internal sealed record ChangeStateMeasure(string Name, string Expression, bool Hidden);
internal sealed record ChangeStateRelationship(string Id, string Source, string Target);
// Kind: table, column, measure or relationship. Change: added, removed, changed or renamed.
// Relationships use Table for the "from" table and Name for the "to" table.
internal sealed record ChangeEntry(DateTimeOffset At, string Kind, string Change, string Table, string Name,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Detail = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Before = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? After = null);
internal sealed record ChangesFile(int SchemaVersion, DateTimeOffset TrackedSince, IReadOnlyList<ChangeEntry> Entries);
internal sealed record SearchEntrySnapshot(string Type, string Name, string NormalizedName, string TableId, string TableName, bool Hidden);
internal sealed record SearchTableSnapshot(string Id, string Name);
internal sealed record CompactSearchEntrySnapshot(string Type, string Name, int Table, bool Hidden);
internal sealed record SearchFile(int SchemaVersion, IReadOnlyList<SearchTableSnapshot> Tables, IReadOnlyList<CompactSearchEntrySnapshot> Entries);
internal sealed record MeasureHeaderSnapshot(string Id, string Name, bool Hidden, string DaxPath);
internal sealed record TableDetailFile(int SchemaVersion, string Id, string Name, long? RowCount, DateTimeOffset? LatestProcessedAt, SourceSnapshot? Source, string? CalculatedExpressionPath, IReadOnlyList<ColumnSnapshot> Columns, IReadOnlyList<MeasureHeaderSnapshot> Measures, IReadOnlyList<PartitionSnapshot> Partitions,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? CopyOf = null);
internal sealed record DaxFile(int SchemaVersion, string TableId, IReadOnlyDictionary<string, string> Expressions);
internal sealed record CalculatedExpressionFile(int SchemaVersion, string TableId, string Expression);
