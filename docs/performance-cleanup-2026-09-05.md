# Performance cleanup — 2026-09-05

Implemented on `threejs-renderer`; no merge or deployment performed.

## Changes

- Preserve full device pixel ratio, sphere geometry, grain, curved links, moving particles, hover gravitation, proximity labels, and camera controls.
- Suspend rendering after camera damping/hover motion settles when no particles are active. Suspend explicitly for hidden documents.
- Cache projected node positions, label drawing and active particle curves independently; reuse line buffers.
- Coalesce pointer movement picking to animation frames, with a final pick on click for accuracy.
- Keep the same WebGL renderer/camera across hidden-object toggles. Dispose instance buffers on model teardown.
- Remove 60 unused UI scaffold components and orphaned helpers, 14 direct dependencies and 351 installed packages. Retain the existing hosting integration.
- Revalidate mutable snapshot paths; cache immutable generation paths. Provide static hosting cache headers.
- Abort stale model/search requests, guard detail updates, cache DAX by its path, fix URL cleanup, and provide explicit loading failures/retries. Demo data is available through `?demo=1` rather than silently substituting for a failed snapshot.
- Keep only the best eight search results instead of sorting all matches.
- Publish immutable snapshot generations and replace the manifest only after copying finishes. Reject empty extractions. Retain old generations for open readers; host operations own retention.
- Emit dictionary-encoded search and split DAX bundles exceeding 128 KiB into individual measure files. The loader still accepts existing v2 snapshots.

## Measurements and checks

- Client CSS: 167,567 → 20,308 bytes uncompressed, an 87.9% reduction.
- Existing 9,337-entry search file: 1,678,589 bytes. An in-memory conversion to the new encoding measured 729,156 bytes (56.6% smaller), approximately 60 KiB gzip. This is an encoding estimate; the live snapshot was not rewritten or re-extracted.
- Production browser: 352 visible and 410 total tables verified. The renderer ID, camera position and four geometry allocations remained unchanged on the visibility toggle.
- Idle diagnostic frame count remained at 10 across observations.
- During settled hover, frame count advanced from 406 to 881 with eight moving particles; label draws stayed at 50 and curve rebuilds at 49.
- Verified hover labels/curves, click selection, table focus, fit, rotation without accidental selection, reduced motion, keyboard search, lazy DAX content, and 18 rendered measure rows for a virtualized list. No console errors were reported in the checked browser session.
- Frontend lint, TypeScript check, four Node regression tests and production build passed.
- Offline .NET checks passed for manifest publication, retained generations, empty/staging failure, Windows manifest-lock failure, filename collisions, compact search references and split DAX. Extractor build passed without warnings.

These measurements demonstrate avoided work and smaller CSS/data encoding; they are not an FPS or CPU-percentage benchmark across devices. Opt-in `?profile=1` exposes renderer counters as DOM data attributes without a visible overlay.

## Delivery notes

Existing real snapshots remain unchanged. Deploy the updated loader before running the updated extractor. The next extraction enables compact search, split DAX and immutable generation caching. Configure Brotli/gzip on the selected host; other hosts must translate the supplied Cloudflare `_headers` rules. See `snapshot-contract.md` for caching and retention.

The optional move to plain Vite/static hosting and the existing social-preview image were left unchanged. The build still reports its existing large Three.js-containing chunk warning; the renderer remains a core feature.

## Follow-up: selection clarity and rotation

Implemented after approval of the three-part visual proposal:

- Unrelated nodes fade toward the canvas while selected/related nodes stay dark. An instanced emphasis pass keeps foreground context from obscuring them; picking prioritizes that same neighborhood.
- Selected labels use 16px text; related/hover labels use 13px text. Labels have cached full-resolution plates, leader lines, wrapping, viewport checks and overlap handling. Selected/hovered labels take priority. Dense neighborhoods retain all nodes but suppress labels that cannot be placed legibly.
- Selection fits every visible direct relative in camera space with horizontal/vertical padding, including the panel's reduced graph width. Viewing direction is retained. Camera position and target use the same easing; manual navigation cancels automatic movement.
- Rotation uses explicit control start/end events. Hover picking and gravitation pause through dragging/damping; selected connectors remain stable, and label artwork is reused. Rotation sensitivity is 1.0 and damping is 0.12; resolution is unchanged.
- Browser verification: Dim Date - Start Time and five relatives fit with all six labels placed. Fact Billing with hidden objects enabled fits all 86 neighborhood nodes; 27 labels were placed in the tested dense orientation. Selection survived rotation and no console errors were observed.
- Frontend lint, TypeScript, six regression tests and production build passed. Camera tests cover multiple orientations, portrait/landscape viewports and isolated nodes. No universal FPS claim is made; the browser's sampled frame work was about 0.3–1.8 ms during the checked interactions.
