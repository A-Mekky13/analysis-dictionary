# ADR 0002: Use one relationship graph per model

- Status: Accepted
- Date: 2026-08-31

## Context

The Analysis Services server contains multiple models. A single server-wide graph would be difficult to navigate and would mix unrelated tables.

## Decision

- Show one selected model at a time.
- Use a model selector because the server contains multiple models.
- Represent tables as nodes and model relationships as connecting lines.
- Selecting a table emphasizes it and its directly connected tables while unrelated tables fade.
- Support simple deep links that preserve only the selected model and table in the URL. Columns and measures do not receive their own deep-link format.
- Search across tables, columns, and measures. Selecting a column or measure result opens and highlights its parent table.
- Design and validate the graph for at least the known maximum of approximately 410 tables in one model.
- Show an initial loading/progress experience similar in spirit to the reference site while model data, search, and graph layout are prepared.

## Consequences

- The first version has no alternative list view or separate “show related only” mode.
- Detailed relationship properties are not shown in the side panel.
- The model selector and URL format need only identify the model and selected table.
- Performance must be tested with a representative 410-table snapshot before the graph design is considered final.
