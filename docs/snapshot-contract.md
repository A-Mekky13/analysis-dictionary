# Snapshot contract (version 2)

The extractor writes a staged, graph-first static data set. The browser never connects to Analysis Services.

```text
data/
  models.json
  snapshots/<generation>/models/<model>/
    graph.json              # table nodes, relationships and precomputed x/y/z
    search.json             # table dictionary + searchable names
    tables/<table>.json     # columns, measure headers, partitions and source
    dax/<file>.json         # measure bundle, individual large measure, or calculated-table expression
```

## Loading order

1. `models.json`
2. The selected model's `graph.json`
3. `search.json` after the graph is visible
4. One table-detail file after selecting a node
5. One DAX file after opening a measure or calculated-table expression

All files use `schemaVersion: 2`. IDs are stable machine identifiers; names are labels. Table row counts come from the read-only `DISCOVER_STORAGE_TABLES` rowset and may be null when discovery is unavailable or a count cannot be validated. Partition row counts come from `DISCOVER_STORAGE_TABLE_COLUMN_SEGMENTS` only when every TOM partition is covered, repeated column segments reconcile, and the partition sum equals the reported table total; otherwise they remain null. Credentials, connection strings, server names, complete source queries, M expressions, role filters and gateway details are excluded. DAX appears only in the dedicated per-table files.

Extraction stages outside the served website directory, then copies completed files into a new immutable `snapshots/<generation>/` directory. Only after copying succeeds is `models.json` replaced by a same-directory rename. Existing model files are never overwritten. Failed/empty extractions leave the live manifest unchanged; abandoned generations are never referenced by it.

The browser revalidates the manifest and legacy `models/` paths (`no-cache`) and caches immutable `snapshots/` paths (`force-cache`). Cloudflare header rules are provided in `web/public/_headers`. Other static hosts should send `Cache-Control: no-cache` for the manifest, and `Cache-Control: public, max-age=31536000, immutable` for generation files. Enable HTTP Brotli/gzip on the chosen host; the application does not duplicate files with precompressed sidecars.

Search files may use a compact v2 encoding: `tables: [{ id, name }]` and `entries: [{ type, name, table, hidden }]`, where `table` is a zero-based dictionary index. The loader reconstructs normalized names once on load. Legacy entries containing `tableId`, `tableName`, and `normalizedName` remain supported. Consumers must deploy the updated loader before publishing compact search files.

DAX collections larger than 128 KiB of serialized JSON are split into individual measure files. Each measure header supplies its own `daxPath`; smaller collections retain one request per table. The object format remains `{ schemaVersion, tableId, expressions }`. A calculated table's detail file may additionally include `calculatedExpressionPath`, which points to `{ schemaVersion, tableId, expression }`. This path is emitted only when a calculated partition exposes its expression through Analysis Services metadata; it is never included in `graph.json`.

Old generations are retained so open browser sessions can finish loading details. Hosting operations should apply a retention window appropriate to session lifetime (for example 30 days), preserving the active generation. Cleanup is deliberately not coupled to successful extraction. IDs remain unchanged; SHA-256 filenames avoid collisions between IDs containing filesystem-invalid characters.

Partition retrieval selects row-number segments only, rather than transferring every column's segment records. It deduplicates segment identities, sums segments within each column, checks any repeated column totals, and reconciles the complete named partition set with the independently reported table total. Empty partitions retain explicit zero counts; missing metadata is never assumed to mean zero. A concurrent refresh may cause reconciliation to fail; in that case the table's partition counts are omitted for that snapshot.
