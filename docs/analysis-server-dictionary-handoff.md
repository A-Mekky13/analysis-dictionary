# Analysis Server Dictionary — handoff

## Purpose of the next session

Continue building and hardening the Analysis Server Dictionary: an interactive, graph-based catalog for the company’s on-premises SSAS Tabular models. The immediate product is working locally with a real `Monitoring` snapshot; likely next work is UX/performance refinement, fixing the extractor/dev-server staging conflict, scheduling extraction, and deciding internal production hosting.

## Workspace and authoritative artifacts

Workspace:

`C:\Users\ahmed-mekky\Desktop\Work\Other\Analysis Server Dictionary`

Do not restate or supersede these existing artifacts; read them first:

- Architecture: `docs/adr/0001-static-snapshot-architecture.md`
- Graph/navigation: `docs/adr/0002-graph-and-navigation-scope.md`
- Side-panel scope: `docs/adr/0003-side-panel-scope.md`
- First-release access/visual baseline: `docs/adr/0004-first-release-access-and-visual-baseline.md`
- Glossary: `docs/glossary.md`
- Remaining decisions: `docs/open-questions.md`
- Decision review history: `docs/proposed-answers-to-open-questions.md`
- Extractor/frontend JSON contract: `docs/snapshot-contract.md`
- Machine-readable schema: `schema/analysis-dictionary.schema.json`

Implementation:

- Website: `web/`
- Main UI: `web/components/model-catalog.tsx`
- Extracted-data adapter: `web/lib/model-loader.ts`
- Sample and 410-node stress fixtures: `web/lib/sample-model.ts`
- Visual system: `web/app/globals.css`
- Extractor: `extractor/`
- Extractor usage: `extractor/README.md`

## Current product state

- Website uses a light, editorial, paper-grain aesthetic based closely on the AI Coding Dictionary reference—not the original dark prototype.
- Graph uses a compact spherical constraint, degree-based node size, curved connectors, and moving link particles.
- For large models, ambient motion is reduced to the selected neighborhood for performance.
- Selected node and direct neighbors remain emphasized; unrelated nodes fade.
- Search covers tables, columns, and measures and selects the parent table.
- Deep links preserve model and selected table only.
- Side panel shows table name/type, row count when available, latest partition processing, brief source, columns, measures/DAX, connected-table names, and collapsed partitions.
- Hidden tables/fields are off by default. “Show hidden objects” updates the existing graph instance; it was fixed after remounting the graph caused a `layout.tick` crash.
- Extractor snapshots are loaded from `web/public/data/models.json` and `web/public/data/models/*.json`; sample data is an explicit fallback when snapshots are absent.
- Generated metadata files are ignored by `web/.gitignore` and must not be committed.
- Real `Monitoring` snapshot observed: 410 total tables, 352 visible, 58 hidden, 724 relationships. Row counts are currently unavailable by design.

## Important implementation history

The website is its own Git repository at `web/.git`.

Relevant commits:

- `8f79a52` — initial prototype
- `f6d8737` — reference-site light editorial theme
- `6c6acbe` — rounded animated graph dynamics
- `d77f7fc` — reload initialization-race fix
- `1bb5533` — extractor snapshot loader/adapter
- `d5f249c` — stable hidden-object toggling

Run `git -C web status --short` before edits. Preserve the ignored real snapshots.

## Running locally

From `web/`:

```powershell
npm run dev
```

Then open `http://localhost:3000`.

Codex may already have started an invisible/background dev server. If Vinext reports another server, use the reported existing URL or stop the exact reported PID before starting another. Do not kill an unverified process.

## Extracting metadata

The extractor is read-only against SSAS and writes JSON locally. It uses the current Windows identity. The internal server endpoint is intentionally redacted from this handoff; obtain it from the user when needed.

From `extractor/`:

```powershell
dotnet run --configuration Release -- --server "<SSAS-ENDPOINT>" --output "..\web\public\data" --models "Monitoring"
```

No Tabular Editor export is required. Do not export credentials, connection strings, source queries, M expressions, role filters, server hostnames, or gateway details.

## Known issue requiring attention

`SnapshotWriter` currently creates `.staging-*` beneath the final output directory. When extraction runs while `npm run dev` watches `web/public/data`, Windows/Vite can throw `EBUSY` while watching a staging JSON file and crash the dev server.

Short-term workflow: stop the dev server, run extraction, then restart the dev server.

Preferred fix: stage outside the watched `public/data` tree (for example in the OS temp directory or an output sibling), validate the complete snapshot, then move only finalized files into the served directory. Preserve the “last successful snapshot” behavior. Test on Windows with Vinext running.

## Requirements and guardrails not to lose

- One graph per model; multiple models supported through a selector.
- Static snapshot architecture; intended extraction cadence is every three days.
- Initial access policy: anyone with the final link, no custom authentication yet.
- Credentials and sensitive source details must never enter frontend JSON.
- Source object name is the priority; source kind is shown only if Analysis Services exposes it directly. Do not connect to underlying source systems merely to classify table versus view.
- DAX is approved for intended viewers and opens on demand.
- Historical partition age is not treated as a freshness failure.
- Table state, descriptions, detailed relationship properties, stale-data warnings, list view, source lineage, and measure-dependency mode remain excluded/deferred unless the user revisits them.
- Target desktop browsers: current Edge and Chrome. Mobile/tablet polish is deferred; retain keyboard contrast and reduced-motion behavior.
- Validate against a representative 410-table model; do not silently omit objects to improve performance.
- Keep the visual direction close to the reference site: warm off-white canvas, subtle grain, gray hierarchy, dark selection, fine/curved animated links, light editorial side panel, compact rounded graph silhouette.

## Production/publishing status

- `.openai/hosting.json` exists and a Sites project/version was created previously.
- Public production deployment was not completed because explicit approval for that concrete deployment was required.
- The user’s intended company end state is a normal link with no terminal command. Decide whether the final target is internal IIS/static hosting or Sites before publishing real company metadata.
- Do not publish the real extracted snapshot publicly without fresh, explicit approval and a review of what the JSON exposes.

## Suggested skills

The next agent should call the Skill tool for:

- `sites:sites-building` — required for website implementation because `.openai/hosting.json` exists.
- `sites:sites-hosting` — only when the user explicitly wants publishing/deployment.
- `browser:control-in-app-browser` — for reproducing and verifying local interaction/reload bugs.
- `fabric-skills:semantic-model-authoring` — for read-only inspection of semantic-model metadata or any future model operations; preserve read-only scope unless the user explicitly authorizes changes.

## Recommended next sequence

1. Read the ADRs, open questions, snapshot contract, and the latest website commits.
2. Fix extractor staging so it cannot crash the development server.
3. Re-run extraction and verify manifest/model replacement plus fallback behavior.
4. Test reload, model selection, search, deep links, hidden-object toggle, partitions, and DAX against the real 410-table snapshot.
5. Profile graph initialization and interaction at 410 tables/724 relationships.
6. Settle the remaining ownership/failure-notification/special-object questions in `docs/open-questions.md`.
7. Agree on internal hosting and scheduled extraction before deploying real metadata.

