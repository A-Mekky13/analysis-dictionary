# Analysis Dictionary extractor

Read-only console application that creates the JSON metadata snapshots consumed by the website.

## Usage

```powershell
dotnet run -- --server "YOUR-SERVER" --output "..\web\public\data" --models "Finance,Sales"
```

The connection uses the Windows identity running the process. Do not place credentials in arguments or output files.

The extractor intentionally excludes connection strings, server names, complete SQL/M source queries, role filters, and gateway details. Row counts are currently emitted as unavailable rather than running potentially expensive model queries.

Version 2 produces a graph file with precomputed coordinates, a dictionary-encoded search file, per-table detail files, and DAX loaded on demand. DAX bundles above 128 KiB split into individual measure files.

Extraction stages outside the website directory, copies into a new immutable generation, then atomically replaces the manifest. Empty extraction and staging failures preserve the last successful manifest. Existing snapshots remain readable; see `docs/snapshot-contract.md` for deployment order, caching and retention.

Offline checks (no Analysis Services connection required), from the repository root:

```powershell
dotnet run --project tests/ExtractorChecks
```
