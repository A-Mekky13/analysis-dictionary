# Glossary

## Product terms

### Connected table

A table with a direct model relationship to the selected table.

### Deep link

A shareable URL that opens the site with a particular model and table already selected.

### Graph

The interactive visual map where tables are nodes and model relationships are connecting lines.

### Metadata snapshot

A set of JSON files generated from Analysis Services at a specific time and read by the static website.

### Model

The user-facing name for an SSAS Tabular semantic model. In the current environment, a deployed Analysis Services database generally contains one model, but the interface uses the simpler label “Model.”

### Side panel

The details drawer that opens when a table is selected.

## Analysis Services terms

### Latest processing activity

The most recent processing timestamp found for a table’s partitions. It is not a guarantee that source data is fresh.

### Measure

A calculation defined in the model, usually with a DAX expression.

### Partition

A separately processed segment of a table. Historical partitions may be valid even when they have not been processed recently.

### Relationship

A model connection between columns in two tables. The graph uses it to draw an edge, while the first-version side panel shows only the connected table name.

### Row count

The number of rows recorded for a table or partition in the extracted metadata.

## Technical terms

### Static website

A site served as prebuilt HTML, CSS, JavaScript, and JSON files, without a continuously running application backend.

### TOM

Tabular Object Model, Microsoft’s library for reading and managing SSAS Tabular model metadata. The extractor will use it read-only.

