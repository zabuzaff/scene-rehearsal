# Scene Rehearsal

A local studio for reviewing scene placement, cues and intended behavior before game implementation. Agents publish Loom-linked drafts and historical revisions. The owner inspects scenarios, pins feedback, reviews checklists and approves handoffs.

## Start locally

Use Node 24 LTS (24.15 or newer in that line) and npm.

```sh
npm ci
npm run build
npm start -- --status
npm start
```

Open http://127.0.0.1:4331. The default local library is `~/Library/Application Support/Scene Rehearsal`. A new library starts empty. The status command prints the effective datastore before opening it. For a separate library, set an absolute canonical `SCENE_REHEARSAL_DATA_DIR` and use that same setting for startup and CLI calls. `SCENE_REHEARSAL_PORT` overrides the default loopback port.

Review actions are available directly in the local browser. Checklist selection and
finalization use a per-start owner cookie. This separates the normal browser
workflow from the CLI and agent paths. A local process can forge the browser
request headers and obtain a cookie.

## Review and publish

Open a rehearsal from the library and use the timeline to play or inspect a scenario. Press **P** and click the scene to pin feedback, or start a pin from **Objects** or **Feedback**. Select a saved note’s time to restore its original context. Use **Compare** in the studio status row to replay a second revision at the same time. When a scene has a checklist, use **Review** on the inspector’s checklist summary to select suggestions, record any required waiver reasons and finalize.

```sh
npm run cli -- list
npm run cli -- read REVISION_SHA256
npm run cli -- publish /absolute/path/to/request.json
npm run cli -- verify /absolute/path/to/package.json OWNER_CONFIRMED_SHA256
```

For a new scene, start from the exact owner-approved Loom plan and publish a v3 placeholder draft. Inspect its placement and cues, record what was checked and approve the exact draft for implementation. [Plan draft authoring and Loom writeback](docs/PLAN_DRAFTS.md) covers the request shape, clean draft targets, review evidence and handoff export.

Foundry receives the [approved checklist](docs/PLAN_DRAFTS.md#approved-checklist-export)
through `npm run cli -- spec DRAFT_ID`. The export contains the owner's selected
space, assets, placements and behaviors. `npm start -- --status` reports the running service's port, pid, data directory and code revision, and the **Live** popover shows the current service details in the app. A second start for the same data directory exits with code 1 and reports where the first one runs.

## Checks

Run `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:browser`. The browser tests build the app, publish fictional fixtures through the CLI, and use Chrome against an isolated library on port 4341.

[Development plan](docs/DEVELOPMENT_PLAN.md)

## Historical Kairo fixture (v2)

The [Kairo plan](docs/KAIRO_REHEARSAL_PLAN.md) and [authored draft](fixtures/kairo-office.json) cover the two-station office with synthetic quiet, interruption and recovery scenarios. To publish it locally, use an isolated library: the overrides below are for tests and fixtures only. Normal use needs no variables.

```sh
export SCENE_REHEARSAL_DATA_DIR=/private/tmp/kairo-rehearsal-local
export SCENE_REHEARSAL_PORT=4332
npm start -- --status
npm start
```

In a second terminal from this checkout:

```sh
export SCENE_REHEARSAL_DATA_DIR=/private/tmp/kairo-rehearsal-local
export SCENE_REHEARSAL_PORT=4332
npm run cli -- publish "$PWD/fixtures/kairo-office.json"
```

Open http://127.0.0.1:4332 and select **Kairo · Research and collector office** to inspect the fictional placeholder scene.
