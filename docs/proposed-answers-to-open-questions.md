# Proposed answers to the open questions

- Status: Partially reviewed; accepted decisions are recorded in ADRs 0001–0004
- Date: 2026-08-31
- Purpose: Review record containing both accepted decisions and remaining recommendations

Accepted answers are labeled as decisions and recorded in the ADRs. Unresolved answers remain labeled as recommendations.

## Recommended first-version shape

Build a desktop-first site that anyone with the link can open. Generate one metadata snapshot every three days, target models containing at least 410 tables, and show an initial progress experience while the selected model is prepared. Begin without company branding and closely match the reference site’s theme.

## Product and operation

### 1. Who may access the site, and how should access be enforced?

**Accepted decision:** Anyone with the link may open the first version. Do not add authentication or stronger access rules initially.

Treat the whole static site and its JSON snapshots as one security boundary. Hiding a field in the interface does not protect it, because a technical user could still inspect the downloaded JSON.

**DAX and source implication:** DAX and approved source details in the static JSON are visible to anyone who has the link. This is accepted for the initial audience.

### 2. How frequently should snapshots be generated, and what happens after failure?

**Accepted decision:** Generate a snapshot once every three days.

**Still proposed:** Also provide an operator-only way to run the extractor manually when a model changes between scheduled runs.

Every successful snapshot should record a capture time. The site should display a quiet line such as:

> Metadata captured 31 Aug 2026, 06:15

If extraction fails:

- Keep serving the last successful snapshot.
- Never replace good JSON with incomplete or empty files.
- Notify the BI owner.
- Show a small warning only when the metadata snapshot itself is unusually old, for example more than four days.

This warning concerns the documentation snapshot, not the age of historical partitions or the freshness of business data.

### 3. What model sizes should the graph handle?

**Accepted decision:** Design for the known largest model of approximately 410 tables and validate performance using a representative snapshot. Use this initial target:

- At least 410 table nodes in one model, with some safety margin
- The actual relationship count in the largest model, plus a safety margin
- Up to roughly 10,000 searchable columns and measures

The site should remain responsive at that size on a normal company laptop. Show a staged loading/progress experience at startup, similar in spirit to the reference site, while metadata, search, and graph layout are prepared. If a real model is larger, adapt the display rather than silently omitting metadata.

### 4. Which devices and browsers matter?

**Accepted decision:** Make the first version desktop-first and support current Microsoft Edge and Google Chrome.

Test at:

- 1920 x 1080
- 1440 x 900
- 1366 x 768

Mobile and tablet layouts should be out of scope for the first version. The site should not break on a small screen, but the interactive graph does not need to be pleasant to operate there yet. Basic keyboard navigation, readable contrast, and reduced-motion support should still be included from the start.

### 5. How closely should the design copy the reference site?

**Accepted decision:** Begin without a company logo and closely match the reference site’s interaction pattern, atmosphere, and theme. Add company branding later when the logo is supplied.

Reuse the ideas that matter:

- Large monochrome graph canvas
- Fine relationship lines
- Restrained labels
- Smooth camera movement
- Grain or noise texture
- Search and model controls in the upper-left area
- Sliding details panel on the right
- Selected neighborhood stays clear while unrelated nodes fade

Use the company name or logo and, if desired, one restrained company accent color. Do not copy the reference site’s code, written content, exact assets, or branding.

## Metadata and behavior

### 6. What counts as row count?

**Accepted decision:** Define table row count as the sum of row counts reported by Analysis Services for that table’s processed partitions at snapshot time, provided this is cheap and reliable to extract.

It is the row count of the processed model, not a live count from the underlying source database. The extractor should not run an expensive `COUNTROWS` query merely to populate the site.

Row-count work occurs during the scheduled snapshot, so it should not slow normal website browsing. If extraction is expensive or Analysis Services cannot provide a trustworthy value, omit row count or show “Unavailable.” Never turn a missing value into `0`, because zero rows has a real meaning.

### 7. How should hidden objects behave?

**Accepted decision:** Include hidden metadata in the snapshot, but reduce clutter in the normal interface.

- Hidden tables remain in the graph because they may explain real relationships. Mark them subtly as hidden.
- Hidden columns and measures do not appear in the panel or search by default.
- Add a `Show hidden objects` switch, off by default, that reveals hidden tables, columns, and measures.

The hidden flag is a modeling convenience, not a security rule. Anything that should not be downloadable by a viewer must be excluded during extraction.

### 8. Which special model objects belong in the first version?

**Recommendation:** Include objects that behave like tables or directly support the agreed panel:

- Regular imported tables
- DirectQuery tables, if present
- Calculated tables, with a `CALCULATED` source badge
- Field-parameter tables, initially treated as calculated tables
- Calculation groups, shown as a distinct table-like node type
- Columns, measures, relationships, and partitions

Defer special presentation for:

- Perspectives
- Hierarchies
- KPIs
- Translations
- Measure dependency diagrams

Deferring special presentation does not prevent the extractor from preserving identifiers needed for a later version.

### 9. How should deep links survive duplicate names and renames?

**Accepted decision:** Keep deep links simple: preserve only the selected model and table. Columns and measures do not receive their own URL state.

- A column or measure search result may still select its parent table, but the URL records only that table.
- Use a stable table identifier when one is directly available; otherwise use the model and table names.
- If a renamed or deleted table makes an old link invalid, open the model normally and show a brief “Table no longer found” message.

Do not promise that every old link survives every model redesign; provide a graceful failure instead.

### 10. Is DAX safe for every viewer?

**Accepted decision:** DAX is safe for every intended viewer. Include it in the snapshot and keep the agreed on-demand DAX viewer.

### 11. Which source details should appear?

**Accepted decision:** The source object name is the most important source detail. Use only what Analysis Services already exposes and show a short, best-effort summary.

Examples:

- `CALCULATED`
- `dax.factrevenue`
- `SQL QUERY · dbo.FactSales` when both values are directly available
- `POWER QUERY · Sales`
- `MULTIPLE SOURCES`
- `OTHER`

Do not connect to underlying source systems for classification. Do not publish:

- Credentials or connection strings
- Server hostnames unless explicitly approved
- Full SQL statements
- Full Power Query/M expressions
- Gateway details

Show source kind only if Analysis Services metadata provides it directly. If it does not, do not spend additional effort detecting it. Never guess whether an object is a physical table or view.

## Ownership

### 12. Who owns operation and failure handling?

**Recommendation:** Assign responsibilities by team before publishing:

- **BI/data-platform owner:** extraction configuration, schedule, Analysis Services read access, snapshot validation, and failure notifications
- **Internal infrastructure owner:** IIS or other static hosting, TLS certificate, and backups
- **Product owner:** approves interface scope, visible metadata, and future feature priorities

At least one named person and one backup should receive extractor failure notifications. Avoid leaving ownership assigned only to “the team.”

### 13. Who decides which models are published?

**Recommendation:** Use an explicit allowlist in extractor configuration.

- Start with selected production models only.
- Do not automatically publish every model discovered on the server.
- Exclude development, test, personal, deprecated, or sensitive models unless deliberately approved.
- The BI/data-platform owner proposes additions; the product owner or relevant model owner approves them.

This prevents a newly deployed model from appearing on the site before its metadata has been reviewed.

## Remaining review order

1. Special model objects included in version one
2. Multiple-partition source-summary behavior
3. Extraction-failure behavior and manual runs
4. Operational ownership
5. Model inclusion and exclusion ownership
