# ADR 0004: Set the first-release access and visual baseline

- Status: Accepted
- Date: 2026-08-31

## Decision

- Anyone who has the site link may open it in the first release; do not add authentication or an access-control system initially.
- Treat all published JSON metadata as visible to those viewers.
- Build for desktop use on current Microsoft Edge and Google Chrome.
- Do not target a polished mobile or tablet experience in the first release.
- Match the reference site’s theme and interaction style closely at first.
- Begin without company branding. A company logo may be added later when supplied.
- Include hidden metadata in the snapshot. Hidden tables remain available in the graph, while hidden columns and measures are hidden from normal panel and search results unless `Show hidden objects` is enabled.

## Consequences

- DAX expressions and source object names in the snapshot are visible to anyone who receives the link; this has been accepted for the initial release.
- Authentication can be introduced later if the audience or metadata sensitivity changes.
- The design should include basic keyboard usability, readable contrast, and reduced-motion handling even though mobile layout is deferred.

