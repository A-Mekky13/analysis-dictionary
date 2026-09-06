# Selection camera experiment

Status: disabled at the user's request. Selection uses the previous direct neighborhood fit. The independent hover fix remains enabled.

Baseline checkpoint: `bd3c159` (before this experiment and isolated selection-hover change).

The experiment is controlled by `ENABLE_OUTSIDE_ORBIT_SELECTION_FIT` in `web/lib/graph-camera.ts`. Setting it to false restores the previous selection-camera behavior while retaining the independent hover fix.

Selection uses the node's current world-space direction from the model pivot. The camera first retreats outward if needed, traverses a spherical arc outside the full visible model bound, then approaches a fitted neighborhood view. Near-center selections retain the current viewing direction. The final approach extends along the fitted viewing ray to preserve the projection fit. The 620 ms movement is interruptible; reduced motion completes directly.

While selected, hovering another node only highlights it and shows its label. The selected neighborhood's connectors and particles remain; hovering adds none and applies no gravitational displacement. Selection link buffers no longer invalidate on unrelated hover changes.

Validation: lint, ten regression tests and production build passed. Tests sample intermediate path positions, including exact opposite directions and interior starts, and check clearance, continuity, and final projection fit. The local route returned HTTP 200. The experiment is ready for user evaluation; these checks do not establish subjective camera comfort or frame rate on every device.

The row-count capability probe was separate and read-only. It did not modify the extractor, snapshots, or server. Its temporary utility and raw output are under ignored `web/outputs/row-probe/`; no endpoint or credentials are stored here.
