# Scene Rehearsal

A local studio for reviewing scene placement, cues and intended behavior before game implementation. Agents publish immutable revisions. The owner inspects scenarios, pins feedback, approves a revision and exports a package.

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

Open a published rehearsal and use the timeline to play or inspect a scenario. Pick a point in the viewport or select an object from the inspector. Open **Feedback** to save the pin or time range. Use **Compare revision** to replay a second revision at the same time. Clicking a saved note restores its original context.

```sh
npm run cli -- list
npm run cli -- read REVISION_SHA256
npm run cli -- publish /absolute/path/to/request.json
npm run cli -- verify /absolute/path/to/package.json OWNER_CONFIRMED_SHA256
```

For a new scene, start from the exact owner-approved Loom plan and publish a v3 placeholder draft. Inspect its placement and cues, record what was checked and approve the exact draft for implementation. [Plan draft authoring and Loom writeback](docs/PLAN_DRAFTS.md) covers the request shape, clean draft targets, review evidence and handoff export.

Foundry receives the [approved checklist](docs/PLAN_DRAFTS.md#approved-checklist-export)
through `npm run cli -- spec DRAFT_ID`. The export contains the owner's selected
space, assets, placements and behaviors. `npm start -- --status` reports the running service's port, pid, data directory and code revision, and a second start for the same data directory exits with code 1 and says on stderr where the first one runs.

## Checks

Run `npm run typecheck`, `npm test`, and `npm run build`. Use an isolated local library when exercising writes in automated tests.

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
