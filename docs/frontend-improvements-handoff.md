# Coordinate details-pane and camera transitions

## Current task

Fix the current pane/layout/camera transition implementation. This document replaces the earlier graph-styling handoff: do not restore rings, change node shading, or redesign connections. Inspect the current diff and repository instructions before editing; preserve all unrelated work.

The user explicitly requires **motion enabled by default**, including when the OS prefers reduced motion. The site's Reduce motion control remains available and must consistently govern both CSS and graph animation. Do not undo that product decision.

Primary files:
- `web/components/premium-graph.tsx`
- `web/components/model-catalog.tsx`
- `web/app/globals.css`

No server access, extractor changes, new dependencies, deployment, or commits unless separately requested. Preserve full rendering resolution, particle animation, bounded rotation inertia, stable graph pivot, existing selection-neighborhood framing, and the disabled outside-orbit camera experiment.

## Problems found in the current diff

1. Selection framing uses `window.innerWidth - panel.width`. At the narrow breakpoint, the pane is below the graph and is full width, so this calculation collapses to 1px and can cause extreme camera zoom-out.
2. Graph/header layout transitions take 620ms, while clear-selection camera fitting takes 300ms. Their motion is not coordinated.
3. The graph defaults to motion enabled, but the global CSS `prefers-reduced-motion` rule independently disables CSS transitions. With that OS preference, the layout jumps while the camera still animates.
4. Skipping resize-triggered refits only while a camera tween exists is insufficient coordination: a final resize can restart a completed fit, and interrupted movement can be restarted by subsequent resize notifications.

## Required behavior

### A. One effective motion setting

Keep motion enabled by default. Derive a single effective application setting and apply it to CSS transitions, camera movement, rotation inertia, particles, and other affected motion.

Audit the global CSS reduced-motion media rule so it cannot override the user's enabled setting for pane/layout transitions. Preserve the explicit Reduce motion control: when enabled, transitions become immediate, inertia stops, and particle travel stops. Switching the setting mid-transition must settle coherently, without leaving the camera or viewport half-finished. Re-enabling motion must restore normal behavior.

Do not silently revert the default to following the OS. Verify both OS preference states with each application setting.

### B. Correct destination viewport geometry

Determine the graph's final usable width AND height from the actual application container and responsive layout. Do not assume the container always equals the window.

- Desktop side pane: account for the horizontal space it occupies.
- Narrow bottom pane: account for its vertical footprint according to the existing CSS; do not subtract its full width.
- Closed pane: use the final graph area with no pane reservation.

Use these destination dimensions for selection and clear-selection fits. Keep the renderer's drawing buffer, projection aspect, labels, and picking synchronized with the current animated viewport dimensions. Do not fake resizing by stretching a fixed canvas bitmap.

Prefer existing layout measurements/shared layout values over scattered hardcoded breakpoint and width assumptions. Avoid measuring intermediate animated dimensions as if they were final. Keep bounds finite and positive, but do not conceal incorrect geometry behind `Math.max(1, ...)`.

### C. Coordinate timing and easing

Use a compatible ease-in-out curve with gentle acceleration and deceleration. Start around 620ms for opening and closing; tune only if needed. Coordinate camera and viewport transitions so neither visibly jumps, races ahead, or starts a second movement after the other finishes.

Keep immediate click/selection feedback. The selected neighborhood must fit the final graph viewport; clearing selection must finish with the whole sphere centered and visible.

Account for the pane itself appearing/disappearing as well as graph/header layout. If the pane is immediately unmounted on clear, provide an appropriate exit lifecycle if needed, without retaining an interactive stale pane or delaying graph deselection. Do not introduce a broad animation framework.

### D. Explicit resize and interruption handling

Track layout-transition state or an equivalent reliable mechanism. Do not repeatedly call focus/fit for each ResizeObserver notification. At settlement, perform at most one necessary correction, not a redundant animated restart.

- Rapidly selecting another table replaces the previous target using the current interpolated camera state.
- Clearing during opening and selecting during closing must reverse/retarget smoothly.
- Dragging or scrolling takes control immediately; later resize notifications must not resurrect a cancelled camera tween.
- Genuine window/container resizing must still update aspect and fit appropriately after settlement.
- Clean up transition listeners, timers, animation frames, and stale callbacks. Do not rely solely on `transitionend`, which may not fire with zero duration or cancellation.

Keep per-frame React state updates out of the render loop. Avoid additional curve rebuilding or label rasterization solely because of layout motion. Maintain existing full-resolution rendering; report measured performance limits rather than claiming the transition is free.

## Acceptance checks

Browser-test against current source, not a stale production preview. Use local synthetic fixtures if real snapshots are unavailable; no server connection is required.

1. Desktop: open a table, switch tables, clear selection. Verify smooth graph/header/pane motion and correct final framing.
2. Narrow layout: repeat with the bottom pane. Verify no extreme zoom-out, 1px fitting assumption, clipping, or incorrect vertical framing.
3. Resize across the responsive breakpoint while selected and while transitioning.
4. Clear halfway through opening; select halfway through closing; rapidly choose several tables. No jumps, stale target, or repeated fit restart.
5. Drag and scroll during transition. Camera control must remain with the user afterward.
6. Test application motion enabled and reduced under both OS reduced-motion preferences. Default remains enabled; explicit reduction disables all relevant motion consistently. Toggle mid-transition too.
7. Confirm particles, inertia, labels/picking, fixed rotation center, and final clear-selection full-model fit still work.

Run appropriate existing tests, lint, TypeScript checks, and production build. Add focused regression tests for destination viewport geometry and transition cancellation/state where practical; arithmetic-only tests do not replace browser verification of movement.

## Delivery

Record the starting commit and pre-existing modifications. Report changed files, implementation decisions, exact checks/results, browser scenarios verified, and any unverified cases. Leave the actual diff available for review. Do not claim completion based solely on a successful build.
