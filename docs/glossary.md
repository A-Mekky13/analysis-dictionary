# Glossary

## Product terms

### Change log

A labs feature: the link beside the extraction date that lists what changed between extractions (tables, columns, measures with a before/after DAX diff, and relationships) over the last extraction, 7 days or 30 days. A dot marks changed fields in the side panel.

### Connected table

A table with a direct model relationship to the selected table.

### Copy SQL

The source rows window's button that copies the source's query, ready to run in SSMS: a `USE` line for its database, then the same 200-row `SELECT` the window ran, or a SQL-query partition's own query.

### Deep link

A shareable URL that opens the site in a particular state: a model and table already selected, a measure or column open in Measure lineage, or a table's source rows on their own page.

### Graph

The interactive 3D map where tables are spheres and model relationships are the lines between them.

### Hidden objects

Tables, columns and measures the model hides from report users. They are left out until "Show hidden objects" is ticked.

### Labs

Features still being tried out, hidden unless a browser opts in with `?labs=1` (and out again with `?labs=0`). The browser remembers the choice.

### Measure lineage

The view (top switch, beside Tables) that shows which measures a measure builds on, which build on it, and which columns each reads.

### Metadata snapshot

A set of JSON files generated from Analysis Services at a specific time and read by the website. It also holds what the source rows window needs: each partition's source database (never the server) and SQL query, each column's source column, and which calculated tables are copies.

### Model

The user-facing name for an SSAS Tabular semantic model. In the current environment, a deployed Analysis Services database generally contains one model, but the interface uses the simpler label "Model."

### Pop-out page

The source rows window opened in its own browser tab (the ↗ button). It takes over the window's query: a running one carries on and a finished one is shown without querying again.

### Query from

The source rows window's picker for a table that loads from several sources. Each source lists the partitions that read from it; the one with the most recently processed partition is chosen first.

### Rows (button)

The button beside a table's source in the side panel that opens the source rows window. It appears only where the rows helper runs, and is greyed out, with the reason, for tables with no source to query. For a table with several sources, each source's name in the side panel's list also opens the window, on that source.

### Side panel

The details drawer that opens when a table is selected.

### Refresh script

The command that processes a table, copied from the side panel to run in SSMS. One click copies a full refresh of the whole table; the arrow beside it offers other refresh types and specific partitions. The site only copies it, never runs it, and it names the model but no server.

### Source rows window

The window over the graph that shows the first 200 rows of the selected table's source, read from the warehouse, never from the cube. It stays open while its table is selected, and closing it (or moving to another table) stops its query. Clicking a column header sorts the loaded rows; right-clicking it copies the source column's name.

### Tour

The short introduction for new users: a welcome and six steps over the real page. It is offered once per browser, except on a link to a particular table or measure, and can be replayed with "Take the tour" in the graph help (bottom right).

### Used by

The count beside a column of how many measures read it; clicking it opens them in Measure lineage.

## Analysis Services terms

### Calculated copy

A calculated table whose whole DAX expression is another table's name, such as a role-playing date table. Its source rows are its original's.

### Calculated table

A table built inside the model by a DAX expression rather than loaded from a source.

### Calculation group

A table that changes how measures calculate (for example time intelligence). It has no rows of its own.

### Derived calculated table

A calculated table built by DAX that does more than copy (SUMMARIZE, DISTINCT and the like). It has no source to query, so the source rows window shows its expression.

### Latest processing activity

The most recent processing timestamp found for a table's partitions. It is not a guarantee that source data is fresh.

### Measure

A calculation defined in the model, usually with a DAX expression.

### Partition

A separately processed segment of a table. Historical partitions may be valid even when they have not been processed recently.

### Partition source

Where a partition loads from: a Power Query (M) expression naming a warehouse table or view, a SQL query, or a DAX expression for calculated tables. One table can have partitions with different sources: the side panel then says "2 sources" (or more), which opens a list of them with each one's partitions and rows.

### Relationship

A model connection between columns in two tables. The graph draws it as a line; the side panel lists the connected table names.

### Row count

The number of rows recorded for a table or partition in the extracted metadata.

### Source column

The warehouse column a model column loads from. The source rows window shows it as the heading, with the model column's name in brackets beneath.

## Technical terms

### DWH

The SQL Server data warehouse the models load from. A few models also read other databases, on the same server or on another one the rows helper is set up for.

### Rows helper

A small local service (`rows-helper/`) that reads source rows from the warehouse for the site. The browser only names a model, a table and a source; the helper builds the read-only query from the snapshot, runs it in a transaction it always rolls back, and writes nothing to disk.

### Run

One source rows query, identified so that it outlives the request that started it: a pop-out page can take it over, and closing the window stops it.

### Static website

The site itself is served as prebuilt HTML, CSS, JavaScript and JSON files. The one live part is the source rows window, which goes through the rows helper.

### TOM

Tabular Object Model, Microsoft's library for reading and managing SSAS Tabular model metadata. The extractor uses it read-only.
