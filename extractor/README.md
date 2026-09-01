# Analysis Dictionary extractor

Read-only console application that creates the JSON metadata snapshots consumed by the website.

## Usage

```powershell
dotnet run -- --server "YOUR-SERVER" --output "..\web\public\data" --models "Finance,Sales"
```

The connection uses the Windows identity running the process. Do not place credentials in arguments or output files.

The extractor intentionally excludes connection strings, server names, complete SQL/M source queries, role filters, and gateway details. Row counts are currently emitted as unavailable rather than running potentially expensive model queries.

Version 2 produces a lightweight graph file with precomputed coordinates, a compact search file, per-table detail files, and per-table DAX files. It stages outside the website directory and publishes the manifest last so extraction can safely run while the site is being developed.
