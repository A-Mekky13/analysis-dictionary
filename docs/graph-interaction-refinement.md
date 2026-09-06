# Graph interaction refinement

## Approved scope

- Preserve the current name-based table classification and metadata extraction.
- During selection, heavily soften unrelated nodes using a shared pre-blurred texture on instanced quads; keep relevant spheres sharp and background nodes clickable.
- Use a shared procedural matte-shading texture for sphere depth, without live lights, shadows, or reduced device resolution.
- A short left click on empty graph space clears selection. Dragging and application controls do not.
- Every dismissal closes the panel and smoothly fits the whole visible model in the expanded viewport in approximately 300 ms. Manual interaction cancels the automatic fit.
- Remove screen-proximity labels. Hover shows the node and at most 12 direct relatives, subject to overlap checks. Selection remains the primary label context.
- Primary dragging spins the graph around a stable full-model center with a stationary camera. Wheel zoom remains available. Framing, labels, billboards and picking must share the rotated coordinate system.

## Acceptance checks

1. The 352-visible/410-total-table model loads with the existing palette, full resolution and metadata behavior.
2. Relevant nodes remain sharp against a soft background; matte shading is visible without overwhelming the design.
3. Blank clicks clear selection, node clicks select, and drags do neither accidentally.
4. Blank-click, close-button and clear-button dismissal all restore a centered full-model view; user input interrupts the transition.
5. Model-center position and camera position remain fixed during primary spin. Hidden-object toggles do not change the spin pivot.
6. Selection framing and hover picking work after arbitrary graph rotations.
7. Hover labels contain only the hovered node and a bounded set of direct relatives. Dense selected neighborhoods retain overlap handling.
8. Textures, buffers and listeners are disposed; no new background render loop remains after motion settles.

## Implementation and verification

Implemented and reviewed. The graph uses a fixed-pivot root/content transform, instanced blur quads, and a shared procedural matte texture. Context opacity crossfades while the original sphere geometry remains available for picking. Billboard orientation updates independently of graph-local links. Clear fitting is cancellable and uses transformed model points plus the expanded viewport dimensions.

Validation: lint, TypeScript, eight regression tests, and production build passed. The final material correction was followed by lint/build and browser visual verification. No new dependencies were added. Table classification and extractor behavior were not changed in this batch.

Browser evidence on the real model:

- Both 352-visible and 410-total-table states load.
- Primary spin changed the root quaternion while camera position and root pivot remained exactly unchanged. The selected node stayed selected and curve-build count stayed unchanged during the measured drag.
- A drag away and back to its start did not clear selection.
- Empty-space clicking closed the panel, removed the table URL parameter and restored a fully visible centered overview. The close button uses the same clear action and was also checked.
- Background defocus remained soft after rotation; the restored overview has shaded gray spheres, rather than solid black or flat circles.
- A post-spin hover showed only its own label and its direct related table, with no proximity labels. Hover neighborhoods are capped at 12 related labels in code.
- No console errors were observed in the reviewed browser sessions.

The matte texture and overlapping blur quads have a rendering cost; this implementation avoids live lighting, shadows and a full-screen blur pass. No universal FPS or zero-cost claim is made.
