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

All files use `schemaVersion: 2`. IDs are stable machine identifiers; names are labels. Table row counts come from the read-only `DISCOVER_STORAGE_TABLES` rowset and may be null when discovery is unavailable or a count cannot be validated. Partition row counts come from `DISCOVER_STORAGE_TABLE_COLUMN_SEGMENTS` only when every TOM partition is covered, repeated column segments reconcile, and the partition sum equals the reported table total; otherwise they remain null. Credentials, connection strings, server names, M expressions, role filters and gateway details are excluded. For the source rows window, a partition's `source` also records the `database` it reads (the name only, never the server) and, for a SQL-query partition, its `query` text; columns record the `sourceColumn` they load from, and a calculated table that is a plain copy of another records `copyOf` (that table's ID). DAX appears only in the dedicated per-table files.

Extraction stages outside the served website directory, then copies completed files into a new immutable `snapshots/<generation>/` directory. Only after copying succeeds is `models.json` replaced by a same-directory rename. Existing model files are never overwritten. Failed/empty extractions leave the live manifest unchanged; abandoned generations are never referenced by it.

The browser revalidates the manifest and legacy `models/` paths (`no-cache`) and caches immutable `snapshots/` paths (`force-cache`). Cloudflare header rules are provided in `web/public/_headers`. Other static hosts should send `Cache-Control: no-cache` for the manifest, and `Cache-Control: public, max-age=31536000, immutable` for generation files. Enable HTTP Brotli/gzip on the chosen host; the application does not duplicate files with precompressed sidecars.

Search files may use a compact v2 encoding: `tables: [{ id, name }]` and `entries: [{ type, name, table, hidden }]`, where `table` is a zero-based dictionary index. The loader reconstructs normalized names once on load. Legacy entries containing `tableId`, `tableName`, and `normalizedName` remain supported. Consumers must deploy the updated loader before publishing compact search files.

DAX collections larger than 128 KiB of serialized JSON are split into individual measure files. Each measure header supplies its own `daxPath`; smaller collections retain one request per table. The object format remains `{ schemaVersion, tableId, expressions }`. A calculated table's detail file may additionally include `calculatedExpressionPath`, which points to `{ schemaVersion, tableId, expression }`. This path is emitted only when a calculated partition exposes its expression through Analysis Services metadata; it is never included in `graph.json`.

After successful publication, the extractor prunes old local generations while preserving the newest three, all generations modified within seven days, and every generation referenced by the active manifest. A writer lock in the output directory, taken before the server is read, serializes whole extraction runs; a concurrent run exits immediately with code 3 instead of failing after extraction. Unknown layouts, unrelated directories, and symbolic links/junctions are left alone. Cleanup failure warns without invalidating a published snapshot. Sessions older than the retention window may need a reload; retain a separate archive if long-term snapshot history is required. This applies to the extractor's output directory; independently deployed copies need their own retention policy. IDs remain unchanged; SHA-256 filenames avoid collisions between IDs containing filesystem-invalid characters.

Partition retrieval selects row-number segments only, rather than transferring every column's segment records. It deduplicates segment identities, sums segments within each column, checks any repeated column totals, and reconciles the complete named partition set with the independently reported table total. Empty partitions retain explicit zero counts; missing metadata is never assumed to mean zero. A concurrent refresh may cause reconciliation to fail; in that case the table's partition counts are omitted for that snapshot.
# Measure lineage (additive v2 extension)

`graph.json` optionally includes `lineagePath`, pointing to an immutable model-level file loaded only when the measure lineage workspace opens. Older graphs without this property remain supported and show an extraction-required message.

The lineage file contains `schemaVersion: 2`, model `id`, `status` (`complete`, `partial`, or `unavailable`), `nodes`, `edges`, `unresolvedCount`, and optional `warning`. Nodes contain `id`, `name`, `tableId`, `tableName`, and `hidden`. A lineage ID combines the table ID, U+001F, and the existing measure ID to avoid cross-table collisions. Edges use `source` (referenced measure/dependency) and `target` (dependent measure).

The extractor scans measure DAX locally and resolves identifier tokens against the extracted model metadata. Only direct measure-to-measure references are included; column paths, calculation-group effects, dynamic format strings and report usage are excluded. Ambiguous or unsupported references are omitted and marked partial. Complete means no unresolved references were detected within this scope, not equivalence to server evaluation.

The UI defaults to one generation per side and expands up to three independently in either direction, handles shared dependencies/cycles, and displays at most 61 nearest measures with an explicit omitted count. Hidden measures are identified within lineage so dependency chains remain intact (the normal catalog's hidden toggle is not a security boundary).

Column usage extends the same file: nodes with `kind: "column"` are columns that measures read, and an edge from a column node to a measure node means the measure reads that column. Measure nodes have no `kind`. An unqualified `[Column]` resolves to the only table with that column, then to the measure's own table, then to the single table the formula names; anything still ambiguous is left out.

# Change history (additive v2 extension)

`graph.json` optionally includes `changesPath`, pointing to the model's `changes.json`. Graphs without it remain supported; the app then shows no change information.

`changes.json` contains `schemaVersion: 2`, `trackedSince` (the first extraction that recorded history), and `entries`, newest first. Each entry has `at` (the extraction that found it), `kind` (`table`, `column`, `measure`, or `relationship`), `change` (`added`, `removed`, `changed`, or `renamed`), `table`, `name`, and optional `detail`, `before`, and `after`. Relationships use `table` for the "from" table and `name` for the "to" table. `before`/`after` hold measure DAX. Entries older than 30 days are dropped.

`state.json` (`schemaVersion: 1`) sits beside it and holds the names, data types, visibility, and DAX the next extraction compares against. The app never reads it.

Each extraction reads the previous generation's `changes.json` and `state.json` through the current `models.json`. Objects are matched by name, so table and column renames appear as a removal plus an addition; a measure renamed with identical DAX in the same table is recorded as `renamed`, and a measure that moves table as `changed` with "moved from". Row counts and processing times are not tracked. If the previous files are missing or unreadable, history starts again with a warning instead of failing the extraction.
