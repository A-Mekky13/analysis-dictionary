# ADR 0003: Keep the table side panel compact

- Status: Accepted
- Date: 2026-08-31

## Decision

The side panel contains:

- Table name
- Row count when Analysis Services can provide it cheaply and reliably during snapshot extraction
- Latest processing activity
- Brief source information exposed by Analysis Services, without source-system lookups or table-versus-view detection
- Columns: name and data type
- Measures: name; DAX opens on demand in a separate viewer
- Connected table names only
- A collapsed partitions section with partition name, row count, and processing date

The first version excludes:

- Table state
- Descriptions
- Detailed relationship properties
- Stale-refresh warnings
- Source-lineage analysis

## Consequences

- Long DAX expressions do not inflate the normal side panel.
- DAX is approved for every intended viewer and may be included in the static snapshot.
- The source object name, such as `dax.factrevenue`, is the priority source detail.
- Show source kind only when Analysis Services metadata provides it directly. Do not infer “table” or “view” by connecting to an underlying source.
- Old partition processing dates are displayed as facts, not treated as freshness failures.
- Row-count work happens during scheduled extraction, not while a person browses the site. Omit row count if extracting it proves expensive or unreliable.

