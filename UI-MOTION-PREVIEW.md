# UI motion preview

Branch: `codex/ui-motion-polish` (not merged).

Run `npm run dev` from `web`, then open the URL printed by the dev server (currently http://localhost:3000). No extraction is needed.

## Try these
1. **Sliding indicators:** switch Tables / Measure lineage; in table details switch Columns / Measures. The header stays centered.
2. **Tooltips:** hover an icon for 350 ms or reach it with Tab. Try Focus, Show hidden objects, View DAX, Copy, and Fit. Escape dismisses.
3. **Expansion:** click a measure to open/close its DAX; toggle Partitions; choose a table with more than 12 connections and use Show more / Show less. Closing content becomes inert immediately.
4. **DAX window:** in Lineage, open View DAX, close it, and reopen rapidly. Drag and resize still work. The small entrance/exit is 180/160 ms.
5. **Copy feedback:** copy a source, table DAX, expanded DAX, or lineage DAX. A checkmark replaces the icon for 1.4 seconds only after successful copying.
6. **Loading:** open an uncached table or expression after a reload. Placeholder lines reserve space, then content fades in. Cached results remain immediate.
7. **Momentum:** in Lineage, drag empty canvas briskly and release. It coasts briefly; a click, wheel scroll, zoom or measure change stops it. Slow dragging or pausing before release should not coast. Single-click still does not zoom; double-click does.

Use Reduce motion in Tables and repeat: motion should be disabled, with states and feedback still functioning.

No animation-library dependencies were added. No snapshot/extractor changes.
