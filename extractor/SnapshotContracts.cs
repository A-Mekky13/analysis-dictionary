namespace AnalysisDictionary.Extractor;

internal sealed record ModelSnapshot(int SchemaVersion, string Id, string Name, DateTimeOffset CapturedAt, IReadOnlyList<TableSnapshot> Tables, IReadOnlyList<RelationshipSnapshot> Relationships);
internal sealed record TableSnapshot(string Id, string Name, string Kind, bool Hidden, long? RowCount, DateTimeOffset? LatestProcessedAt, SourceSnapshot? Source, IReadOnlyList<ColumnSnapshot> Columns, IReadOnlyList<MeasureSnapshot> Measures, IReadOnlyList<PartitionSnapshot> Partitions);
internal sealed record ColumnSnapshot(string Id, string Name, string DataType, bool Hidden);
internal sealed record MeasureSnapshot(string Id, string Name, string Expression, bool Hidden);
internal sealed record PartitionSnapshot(string Id, string Name, long? RowCount, DateTimeOffset? ProcessedAt, SourceSnapshot? Source);
internal sealed record SourceSnapshot(string? ObjectName, string? Kind);
internal sealed record RelationshipSnapshot(string Id, string SourceTableId, string TargetTableId);
internal sealed record ModelManifest(int SchemaVersion, DateTimeOffset CapturedAt, IReadOnlyList<ModelManifestItem> Models);
internal sealed record ModelManifestItem(string Id, string Name, string GraphPath, string SearchPath, int TableCount, int RelationshipCount);
internal sealed record NodePosition(double X, double Y, double Z);
internal sealed record GraphTableSnapshot(string Id, string Name, string Kind, bool Hidden, double X, double Y, double Z, string DetailPath);
internal sealed record ModelGraphFile(int SchemaVersion, string Id, string Name, DateTimeOffset CapturedAt, IReadOnlyList<GraphTableSnapshot> Tables, IReadOnlyList<RelationshipSnapshot> Relationships);
internal sealed record SearchEntrySnapshot(string Type, string Name, string NormalizedName, string TableId, string TableName, bool Hidden);
internal sealed record SearchFile(int SchemaVersion, IReadOnlyList<SearchEntrySnapshot> Entries);
internal sealed record MeasureHeaderSnapshot(string Id, string Name, bool Hidden, string DaxPath);
internal sealed record TableDetailFile(int SchemaVersion, string Id, string Name, long? RowCount, DateTimeOffset? LatestProcessedAt, SourceSnapshot? Source, IReadOnlyList<ColumnSnapshot> Columns, IReadOnlyList<MeasureHeaderSnapshot> Measures, IReadOnlyList<PartitionSnapshot> Partitions);
internal sealed record DaxFile(int SchemaVersion, string TableId, IReadOnlyDictionary<string, string> Expressions);
