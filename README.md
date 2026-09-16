# Analysis Dictionary

An interactive dictionary for SQL Server Analysis Services / Power BI Tabular models. It turns read-only metadata extraction into a searchable visual catalog of tables, relationships, columns, measures, partitions, and DAX expressions.

## Features

- Explore model tables and relationships in an interactive 3D graph.
- Search tables, measures, and columns, with table matches prioritized.
- Inspect table source information, row counts, processing time, partitions, fields, and measures.
- Read and copy measure DAX definitions.
- Read and copy calculated-table DAX expressions when the server exposes calculated-partition metadata.
- Keep generated snapshots separate from the application source and load detail/DAX data only when needed.

## Project structure

```text
extractor/                  Read-only .NET metadata extractor
web/                        React/Vinext web application
tests/ExtractorChecks/      Offline extractor checks
docs/snapshot-contract.md   Generated snapshot format and caching behavior
```

## Prerequisites

- .NET 9 SDK
- Node.js 22.13 or later
- Access to an Analysis Services or Tabular server through your Windows identity, if you want to create real snapshots

## Run the web application

```powershell
cd web
npm install
npm run dev
```

Open the local URL printed by the development server. The app uses metadata in `web/public/data/`. If no extracted snapshot is available, use the demo fallback with `?demo=1`.

## Extract model metadata

The extractor is read-only: it does not process, refresh, or modify the server model.

From the repository root, run:

```powershell
dotnet run --project extractor -- `
  --server "YOUR-SERVER-OR-CONNECTION-STRING" `
  --output "web/public/data" `
  --models "Finance,Sales"
```

Omit `--models` to extract every accessible model. You can also provide these environment variables instead of command-line arguments:

```powershell
$env:ANALYSIS_DICTIONARY_SERVER = "YOUR-SERVER-OR-CONNECTION-STRING"
$env:ANALYSIS_DICTIONARY_OUTPUT = "$PWD\web\public\data"
dotnet run --project extractor
```

### Security

Do not commit connection strings, credentials, server names, or generated snapshots. `extractor/connection.txt` is intended to remain a local, ignored convenience file; the extractor itself accepts its connection through `--server` or `ANALYSIS_DICTIONARY_SERVER`.

The generated data excludes connection strings, full source SQL/M queries, role filters, gateway details, and other connection metadata. See [the snapshot contract](docs/snapshot-contract.md) for the full format and behavior.

## Validate changes

Run extractor checks from the repository root:

```powershell
dotnet run --project tests/ExtractorChecks
```

Run frontend checks from `web/`:

```powershell
npm test
npm run lint
npx tsc --noEmit
npm run build
```

## Working across devices

GitHub is the shared source of truth. Before starting work on either computer:

```powershell
git switch main
git pull --ff-only
```

For a change, work on a short-lived branch, commit, and push it:

```powershell
git switch -c feature/short-description
git add .
git commit -m "Describe the change"
git push -u origin feature/short-description
```

Merge the branch into `main`, then pull `main` on the other device.
