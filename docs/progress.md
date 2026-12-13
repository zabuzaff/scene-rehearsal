# Progress

## 2026-12-13

- Rebuilt the library and 3D review studio on the shared Scene Loom vvd shell with glass surfaces, a generated theatre backdrop and a phone inspector sheet.
- Added SVG scene previews, current revision groups, search and review filters. The library API returns additive metadata from existing records.
- Added Playwright Chrome checks for navigation, playback, spatial feedback, strict checklist waivers, toast stacking and service status against isolated fictional fixtures.
- Verified 16 Node tests and 6 Chrome tests, including the toast displayed above the checklist dialog and acceptance with open feedback.
- Stage pass: the rail marks the current page, view buttons glide instead of snapping, and draft stand-ins render with stage lighting, floor glow, contact shadows, tints, short name pills and dashed amber routes. The drafter template is unchanged; the look comes from the renderer.
- Review fixes: Space activates a focused button instead of toggling playback, typed waiver reasons survive closing the checklist window, missing clips show on every object row, cue buttons show for every event at the current time, a scene click keeps a half-written pin, and the scene title keeps priority in the studio status row. Library previews lay the long axis across the card with a minimum object size.

## 2026-11-22
- Added the per-draft asset spec (`src/spec.ts`, `cli spec`, `GET /api/spec`), optional `scaleReference`, `objects[].build` and cue `targets` fields, and the digest-based staleness check. Documented in PLAN_DRAFTS.md.
- Service hygiene: `runtime.json`, `--status`, `GET /api/status` and the header now show port, pid, data dir, code revision and start time. A second start reports the running instance.
- Tests: tests/asset-spec.test.ts. No lint, format or browser test scripts exist in this repo.
- Not done: no Impeccable review of the small header status line, no browser check.
