# Analysis Dictionary

An interactive dictionary for SQL Server Analysis Services / Power BI Tabular models. It turns read-only metadata extraction into a searchable visual catalog of tables, relationships, columns, measures, partitions, and DAX expressions.

## Features

- Explore model tables and relationships in an interactive 3D graph.
- Search tables, measures, and columns, with table matches prioritized.
- Inspect table source information, row counts, processing time, partitions, fields, and measures.
- Read and copy measure DAX definitions.
- Read and copy calculated-table DAX expressions when the server exposes calculated-partition metadata.
- Follow measure lineage: which measures a measure builds on, which build on it, and which columns each one reads ("used by N" on a column opens them).
- See what changed between extractions (a labs feature; see below).
- Show the first 200 rows of a table's source in DWH, when the rows helper runs beside the site (see below).
- Keep generated snapshots separate from the application source and load detail/DAX data only when needed.

## Project structure

```text
extractor/                  Read-only .NET metadata extractor
web/                        React/Vinext web application
tests/ExtractorChecks/      Offline extractor checks
rows-helper/                Local service that reads a table's source rows from DWH
tests/RowsHelperChecks/     Offline rows helper checks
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

### Labs features

Unfinished features are hidden unless a browser opts in. Add `?labs=1` to the URL once to turn them on, for example `http://localhost:3000/?labs=1`, and `?labs=0` to turn them off. Each browser remembers its choice, because the app rewrites its URL as you move around. When the URL already has settings, join with `&`: `?model=Monitoring&labs=1`. The help pop-up (the ⓘ button) has both links ready to copy.

Current labs features:

- **Changes**: a link next to the extraction date lists what changed between extractions over the last extraction, 7 days, or 30 days (measures with a before/after DAX diff, tables, columns, and relationships), and a dot marks changed fields in the Tables panel. The extractor records changes whether or not labs is on, so history is already there when you turn it on.

## Extract model metadata

The extractor is read-only: it does not process, refresh, or modify the server model.

From the repository root, run:

```powershell
dotnet run --project extractor -- `
  --server "YOUR-SERVER-OR-CONNECTION-STRING" `
  --output "web/public/data" `
  --models "Finance,Sales"
```

Each extraction also compares every model with the previously published one and adds the differences to a rolling 30-day change log. History starts with the first extraction that records it; a model left out of an extraction starts its history again the next time it is extracted.

Omit `--models` to extract every accessible model. You can also provide these environment variables instead of command-line arguments:

```powershell
$env:ANALYSIS_DICTIONARY_SERVER = "YOUR-SERVER-OR-CONNECTION-STRING"
$env:ANALYSIS_DICTIONARY_OUTPUT = "$PWD\web\public\data"
dotnet run --project extractor
```

### Security

Do not commit connection strings, credentials, server names, or generated snapshots. `extractor/connection.txt` is intended to remain a local, ignored convenience file; the extractor itself accepts its connection through `--server` or `ANALYSIS_DICTIONARY_SERVER`.

The generated data excludes connection strings, server names, M expressions, role filters, gateway details, and other connection metadata. It does include, for the source rows window, the database each partition reads and the query text of SQL-query partitions. See [the snapshot contract](docs/snapshot-contract.md) for the full format and behavior.

## Show source rows

The Rows button beside a table's source opens a window over the graph with the first 200 rows of that source, read from DWH by `rows-helper`, a small local service the site talks to. The browser only names a model, a table and one of its sources; the helper builds the read-only query from the snapshot files itself, runs it in a transaction it always rolls back, and writes nothing to disk. Opening the window in a new tab hands its query over: a running query carries on there, and a finished answer (kept in memory for up to 15 minutes) is shown without querying again. A calculated table that copies another shows the original's source; one built by DAX shows its expression instead. Copy SQL copies the query, with its database, to run and adjust in SSMS. After a minute the window points out that the query is slow and offers to stop it; left alone, the query runs for up to 5 minutes.

Run it beside the site, with the settings in environment variables (or in `rows-helper/settings.local.json`, which is git-ignored; the password is read from the environment only):

```powershell
$env:ANALYSIS_DICTIONARY_DWH_SERVER = "YOUR-DWH-SERVER"
$env:ANALYSIS_DICTIONARY_DWH_DATABASE = "YOUR-WAREHOUSE-DATABASE"
# Other databases on the same server that sources read, if any:
$env:ANALYSIS_DICTIONARY_DWH_DATABASES = "OTHER_DB_1,OTHER_DB_2"
# A SQL login, if Windows sign-in is not accepted (or set DWH_SQL_USER / DWH_SQL_PASS):
$env:ANALYSIS_DICTIONARY_DWH_USER = "YOUR-LOGIN"
$env:ANALYSIS_DICTIONARY_DWH_PASSWORD = "..."
dotnet run --project rows-helper
```

If some tables load from another SQL Server, list it in `rows-helper/settings.local.json`:

```json
{
  "server": "YOUR-DWH-SERVER",
  "database": "YOUR-WAREHOUSE-DATABASE",
  "servers": [
    { "server": "ANOTHER-SERVER", "databases": "ITS_DB_1,ITS_DB_2", "login": "OTHER" }
  ]
}
```

`login` is a label, not the login itself: `OTHER` reads the SQL login from the environment variables `OTHER_SQL_USER` and `OTHER_SQL_PASS`. Without it, Windows sign-in is used. The snapshot records only a source's database, so the helper picks the server by database name, and it refuses to start when one database is listed under two servers. For these sources, Copy SQL starts with a comment naming the server to connect to. Restart the helper after changing its settings.

It listens on `http://127.0.0.1:5199` (this machine only) and reads the snapshot from `web/public/data`; `ANALYSIS_DICTIONARY_ROWS_URL` and `ANALYSIS_DICTIONARY_DATA` change those. When it is not running, the Rows button does not appear. On a shared server, give it a dedicated read-only login.

## Validate changes

Run extractor checks from the repository root:

```powershell
dotnet run --project tests/ExtractorChecks
dotnet run --project tests/RowsHelperChecks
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
