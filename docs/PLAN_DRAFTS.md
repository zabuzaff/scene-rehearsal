# Placeholder drafts

There is one mutable draft per Loom storyboard scene. Publishing again for the same `storyboardId` and `sceneId` overwrites that draft in place. There is no revision chain, parent digest or per-plan head. The owner reviews it in Rehearsal and clicks **Accept draft**. Loom only links to it.

## Publish and read back

The CLI needs no setup. It finds the running service through `runtime.json` in the data directory (default `~/Library/Application Support/Scene Rehearsal`) and starts it if it is not running. The service uses port 4331, or a free port if that one is busy. `SCENE_REHEARSAL_DATA_DIR` and `SCENE_REHEARSAL_PORT` remain as overrides for tests and isolated libraries only.

```sh
npm --silent run cli -- list
npm --silent run cli -- publish draft-request.json
npm --silent run cli -- read DRAFT_ID
```

The request shape is `{ request, scene, links? }`. `parent` is accepted and ignored for v3. See [Lighthouse landing](../fixtures/lighthouse-arrival.json). For v3, `scene.plan` needs `storyboardId` and `sceneId`. `planId`, `planRevision` and `approvalId` are optional and kept only for older drafts.

Publication returns `{ revision }`, the stable draft ID. It stays the same for the life of the scene's draft, so the URL `http://127.0.0.1:PORT/revision/DRAFT_ID/SCENARIO_ID` does not change. `read` shows `draftRev` (a counter of content changes) and `updatedAt`. `list` returns `drafts` with each `key` (`storyboardId/sceneId`), `digest`, `rev` and `updated`.

- **Update:** a publish with changed content replaces the draft, bumps `draftRev`, and clears acceptance and its review text. A publish with identical content changes nothing and keeps acceptance.
- **Feedback pins:** pins stay on the draft across updates. Pins are stored with the draft, so an update keeps them even if the object they point at was removed. Link pins you addressed with `links`, and the owner resolves them.
- **Retries:** an identical request with the same request ID returns the same draft.
- **Older history:** v1/v2 revisions and earlier placeholder-only v3 revisions remain readable by digest. Use a fresh library for the redesigned workflow. Earlier v3 drafts with imported models are outside the supported draft format.

The owner keeps no exact-revision guarantee. Acceptance applies to the draft content at the time the owner clicked, and any later change resets it.

## Author and inspect

Coordinates and proxy dimensions use meters in a Y-up frame. Each box or marker has a stable ID, center position, base size, positive scale factors and XYZ Euler rotation in radians. A group proxy lists the stable IDs of the pieces represented by its placement. A box uses its given dimensions, and an octahedral marker uses those dimensions as its extents. Version 3 drafts accept placeholders only.

Scenarios advance at 10 ticks per second. As playback reaches a traversal cue, its authored polyline appears. Select a camera cue to inspect its supplied position and target. The event list carries intended behaviors and timing, and the pending checks carry work for the game implementation. Traversal previews show a path, with player control, collision, navigation, animation and game timing left to implementation checks.

Reviewers open the draft, use **Copy review prompt** to start a read-only review in a new chat, use placement and playback controls, and pin feedback for needed changes. To approve, record what was checked and choose **Approve this draft**. The review action (**Accept draft**) uses the local reviewer session, with `POST /api/revision/DRAFT_ID/approve` and body `{ "kind": "final", "review": { "checked": "…" } }`. `read DIGEST` returns the review text as `draftReview.checked` and the approval timestamp in `approvals`. Loom should read this exact evidence back and check that the digest and plan still match the recorded active draft before advancing to implementation. A child revision starts with its own review state.

The approved handoff is a `scene-rehearsal-3` package containing the exact plan, proxy transforms, piece IDs, cues, pending checks and review evidence. A placeholder-only export has empty `assets` and `blobs`. Use `cli verify PACKAGE OWNER_CONFIRMED_SHA256` for package integrity. The game implementer should carry the approved placements and intent forward and run the pending implementation checks in the game.

## Loom integration

Loom records the plan, then a `draft` link (`url`, `draftId`, `scenarioId`) after reading this service. Loom's start-implementation prompt reads the draft back, requires the final approval, and continues in the game. Package digests identify one export snapshot only.

## Approved checklist export

Read the finalized checklist by its stable Rehearsal draft ID. The same JSON
is available through the CLI and `GET /api/spec?scene=DRAFT_ID&expect=CONTENT_DIGEST`.
The `expect` parameter is optional.

```sh
npm --silent run cli -- spec DRAFT_ID [--expect CONTENT_DIGEST] [--out /absolute/spec.json]
```

The snapshot contains `format: "scene-rehearsal-approved-checklist"`, `version: 1`,
`units` (meters, Y-up, XYZ Euler radians), `source`, `approval`, `items` and
`specDigest`. The source includes `loomProjectId`, `storyboardId`, `sceneId`,
`loomContentRevision`, `draftId`, `sceneRevision`, `checklistRevision` and
`contentDigest`. Scene revision tracks draft content; checklist revision increments
when the owner finalizes a new selection. Approval carries `approvedAt` and any
`waivers`. Items contain the owner's selected suggestions only. When any behavior is
selected, the top-level `characterSpec` identifies the exact pinned input by
`id`, `version`, `revision` and `evidenceDigest`.

A missing or reopened approval returns HTTP 409 with `CHECKLIST_UNAPPROVED` and
CLI exit 4. A finalized snapshot whose digest differs from `expect` returns HTTP
409 with `check: {expected, current, stale: true}` and CLI exit 3. Neither error
returns a snapshot or writes the output file. A matching digest returns the same
snapshot as an unchecked read. A successful `--out` writes atomically and prints
`{written, contentDigest, specDigest}`.

The digests use `sha256:<lowercase hex>` over UTF-8 canonical JSON. Keys sort
lexically by UTF-16 code units at every level. Arrays retain order and finite numbers
and strings use ECMAScript JSON encoding. Hash the authored draft scene for
`draftContentDigest`. Hash the object `{draftContentDigest, selectedItemIds}` with
IDs lexically sorted for `source.contentDigest`. Hash the complete snapshot without
`specDigest` for `specDigest`. Foundry requests carry
`sourceChecklist {loomStoryboardId, sceneId, checklistRevision, digest}` from the
snapshot source, using `source.storyboardId` and `source.contentDigest`.

## Service status and single instance

`npm start -- --status` prints JSON with `root`, `origin`, `database`, `checkout` (path, git short SHA with `+uncommitted` when the tree is dirty, package version) and `running` (`url`, `pid`, `port`, `dataDir`, `revision`, `version`, `startedAt`, and `stale` when the running code differs from this checkout), or `running: null`. The same details come from `GET /api/status` and show in the app header. A second `npm start` for the same data directory starts nothing and exits with code 1. It prints (to stderr) where the instance runs (URL, pid, port, code revision, start time) and warns when the running code is older than this checkout. Different data directories (and ports) mean separate libraries, so the data directory is always shown.

## Structured checklist drafts

Publish the version 3 scene using the shape in [Bell workshop](../fixtures/checklist-workshop.json).
For checklist drafts, Loom supplies the owning project ID, exact storyboard ID, scene
ID and Loom content revision in `scene.plan`. One draft stays addressable by the same ID
for that project, storyboard and scene. Checklist suggestions carry stable item IDs.
Placement positions identify the asset's pivot in the space. Asset pivot offsets
are measured from the preview geometry's center in the asset frame, and each
placement's placeholder depicts its dimensions and rotation. The behavior anchor
represents the pelvis, and positive Z means forward in the actor frame. The character
spec names its evidence and revision and supplies measured limits.

The owner opens the draft in the browser, selects individual suggestions and
finalizes the set. The browser shows items that selected suggestions depend on.
Changing a tick reopens a finalized checklist. Republishing changed scene content
also clears selections, while identical publication preserves them. The author CLI
can read review state and publish suggestions. The browser holds the per-start
owner cookie for checklist and review actions.

The cookie distinguishes the normal browser workflow from the author CLI and agent
routes. A local process that forges browser request headers can obtain a cookie.

### Reach and clearance review

Reach targets are points in the behavior's space. Rehearsal subtracts the
pelvis anchor and rotates the difference by the inverse facing yaw before
checking the chosen pose and channel. The character spec defines the limits
in meters. Clearance checks use the target placement's placeholder
`measurements` fields, `seatHeight` and `deskUnderside`. Both observations
and limits are measured in meters above the space floor at Y = 0. The result
must satisfy the behavior's stated limits and any limit for that pose and
metric in the character spec. If the pose requires a clearance but the
behavior has no placement for that metric, the result is uncheckable.

The browser shows failed and uncheckable results before selection. In strict
mode the owner can leave a flagged behavior unchecked or select it and record
a waiver reason when finalizing. A selection or content edit clears the
finalized waivers. These checks cover the authored targets and measurements;
game animation and collision are verified in the game.

### Live Loom development mode

Set the service's `SCENE_LOOM_CLI_DIR` and `SCENE_LOOM_DATA_DIR` to the absolute
Loom checkout and data root used by the project. Rehearsal reads the named
storyboard and scene through Loom's read-only CLI. The browser refreshes the
display periodically and finalization checks mode again. A scene-level strict
override takes precedence. Missing, invalid or timed-out reads show “Not live”
and enforce strict mode. Development mode leaves the warnings visible and
waiver reasons optional.

### Copy prompts

Use **Copy review prompt** to send the current draft to a read-only reviewer.
The prompt pins the draft revision and asks for measured reach and clearance
findings before the owner finalizes the checklist. After finalization,
**Copy Foundry handoff prompt** includes the exact approved export and indexes
one standard concept request per selected asset. Foundry rechecks the source
digest and derives the requests through its checklist intake.
