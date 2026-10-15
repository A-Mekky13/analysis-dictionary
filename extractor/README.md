# Analysis Dictionary extractor

Read-only console application that creates the JSON metadata snapshots consumed by the website.

## Usage

```powershell
dotnet run -- --server "YOUR-SERVER" --output "..\web\public\data" --models "Finance,Sales"
```

The connection uses the Windows identity running the process. Do not place credentials in arguments or output files.

The extractor intentionally excludes connection strings, server names, complete SQL/M source queries, role filters, and gateway details. Table row counts are read from one read-only `DISCOVER_STORAGE_TABLES` request per model. Partition counts use one additional read-only metadata `SELECT` per model over `DISCOVER_STORAGE_TABLE_COLUMN_SEGMENTS`, restricted to row-number columns with a 15-second server timeout, and are emitted only after column and table-total reconciliation across every TOM partition. Counts are left unavailable when a rowset is denied, unsupported, malformed, invalid, incomplete, or ambiguous; internal `H$`, `U$`, and `R$` storage records are ignored.

Version 2 produces a graph file with precomputed coordinates, a dictionary-encoded search file, per-table detail files, and DAX loaded on demand. DAX bundles above 128 KiB split into individual measure files.

Extraction stages outside the website directory, copies into a new immutable generation, then atomically replaces the manifest. Empty extraction and staging failures preserve the last successful manifest. Existing snapshots remain readable; see `docs/snapshot-contract.md` for deployment order, caching and retention.

Offline checks (no Analysis Services connection required), from the repository root:

```powershell
dotnet run --project tests/ExtractorChecks
```
# Measure lineage

A fresh extraction now captures direct measure dependencies by scanning the extracted DAX expressions locally. Open a measure in the site and choose **Lineage** to explore up to three generations of Uses/Used by relationships; click another measure to recenter. This is measure-to-measure lineage, not report usage or column lineage. The server model is never processed or modified. No dependency-discovery server request is needed. Ambiguous names, malformed tokens and unsupported references produce partial lineage; uncertain edges are omitted. This is a token-based reference scanner, not a full DAX evaluator. Dynamic format strings, calculation groups and indirect paths through calculated columns/tables are outside this view. Tabular Editor attribution is in THIRD-PARTY-NOTICES.md. Existing snapshots need a new extraction to populate this feature.
