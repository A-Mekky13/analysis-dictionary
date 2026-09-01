# Snapshot contract (version 2)

The extractor writes a staged, graph-first static data set. The browser never connects to Analysis Services.

```text
data/
  models.json
  models/<model>/
    graph.json              # table nodes, relationships and precomputed x/y/z
    search.json             # pre-ranked table, measure and column names
    tables/<table>.json     # columns, measure headers, partitions and source
    dax/<table>.json        # DAX expressions, fetched only on measure open
```

## Loading order

1. `models.json`
2. The selected model's `graph.json`
3. `search.json` after the graph is visible
4. One table-detail file after selecting a node
5. One table DAX file after opening a measure

All files use `schemaVersion: 2`. IDs are stable machine identifiers; names are labels. Row counts and processing timestamps may be null. Credentials, connection strings, server names, complete source queries, M expressions, role filters and gateway details are excluded. DAX appears only in the dedicated per-table files.

Extraction stages outside the served website directory, then copies completed model files and publishes `models.json` last. A failed extraction therefore leaves the previous manifest usable and cannot trigger the development server's staging-file watcher bug.
