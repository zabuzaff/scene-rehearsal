import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { manifestSchema } from '../src/model.ts'

const sample = JSON.parse(await readFile(new URL('../fixtures/checklist-workshop.json', import.meta.url), 'utf8'))

test('checklist authoring rejects invalid references, geometry and supplied owner decisions', () => {
  assert.ok(manifestSchema.safeParse(sample.scene).success)
  const invalid = structuredClone(sample.scene)
  invalid.checklist.items[2].spaceId = 'missing'
  assert.equal(manifestSchema.safeParse(invalid).success, false)
  const offset = structuredClone(sample.scene)
  offset.objects[0].position[0] = 0.1
  assert.equal(manifestSchema.safeParse(offset).success, false)
  const unknownPose = structuredClone(sample.scene)
  unknownPose.checklist.items[3].pose = 'unknown'
  assert.equal(manifestSchema.safeParse(unknownPose).success, false)
  const ticked = structuredClone(sample.scene)
  ticked.checklist.items[0].selected = true
  assert.equal(manifestSchema.safeParse(ticked).success, false)
})

test('owner decisions are isolated, versioned and reset on edits', { timeout: 15000 }, async () => {
  const spare = createServer().listen(0, '127.0.0.1')
  await once(spare, 'listening')
  const port = (spare.address() as { port: number }).port
  await new Promise<void>(resolve => spare.close(() => resolve()))
  const root = await mkdtemp(join(await realpath(tmpdir()), 'rehearsal-checklist-'))
  const origin = 'http://127.0.0.1:' + port
  const checkout = join(root, 'loom-cli')
  const dataRoot = join(root, 'loom-data')
  const stateFile = join(dataRoot, 'mode.json')
  await mkdir(join(checkout, 'node_modules/tsx/dist'), { recursive: true })
  await mkdir(dataRoot)
  await writeFile(join(checkout, 'node_modules/tsx/dist/cli.mjs'), `
    import assert from 'node:assert/strict'
    import { readFile } from 'node:fs/promises'
    import { join } from 'node:path'
    const [target, domain, command, storyboard, scene] = process.argv.slice(2)
    assert.equal(target, join(process.cwd(), 'cli/index.ts'))
    assert.deepEqual([domain, command, storyboard, scene], ['scene', 'development-mode', 'workshop-day', 'bell-test'])
    const state = await readFile(join(process.env.SCENE_LOOM_DATA_DIR, 'mode.json'), 'utf8')
    if (state === 'timeout') await new Promise(resolve => setTimeout(resolve, 10000))
    process.stdout.write(state)
  `)
  const env = { ...process.env, SCENE_REHEARSAL_DATA_DIR: root, SCENE_REHEARSAL_PORT: String(port),
    SCENE_LOOM_CLI_DIR: checkout, SCENE_LOOM_DATA_DIR: dataRoot }
  const app = spawn(process.execPath, ['server.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    await new Promise<void>((resolve, reject) => {
      app.stdout.on('data', data => { if (String(data).includes(origin)) resolve() })
      app.once('exit', code => reject(Error('Rehearsal exited with ' + code)))
      app.once('error', reject)
    })
    const authorization = 'Bearer ' + await readFile(join(root, 'author.token'), 'utf8')
    const browser = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' }
    const session = origin + '/api/session'
    assert.equal((await fetch(session)).status, 403)
    const authorSession = await fetch(session, { headers: { ...browser, authorization } })
    assert.equal(authorSession.status, 403)
    assert.equal(authorSession.headers.has('set-cookie'), false)
    const owner = await fetch(session, { headers: browser })
    assert.deepEqual(await owner.json(), { owner: true })
    const setCookie = owner.headers.get('set-cookie')!
    assert.match(setCookie, /HttpOnly; SameSite=Strict/)
    const cookie = setCookie.split(';')[0]
    const post = (path: string, body: object, headers: Record<string, string> = { cookie }) =>
      fetch(origin + '/api/' + path, {
        method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
      })
    const created = await post('publish', sample, { authorization })
    assert.equal(created.status, 200)
    const { revision } = await created.json()
    const path = 'revision/' + revision
    const read = () => fetch(origin + '/api/' + path).then(response => response.json())
    const libraryEntry = async () => {
      const library = await fetch(origin + '/api/library').then(response => response.json())
      return library.revisions.find((entry: { digest: string }) => entry.digest === revision)
    }
    const proxy = sample.scene.objects[0]
    assert.deepEqual(await libraryEntry(), {
      digest: revision, parent: null, title: sample.scene.title, loomProjectId: sample.scene.plan.loomProjectId,
      current: true, status: 'Checklist draft', openNotes: 0,
      objects: [{ id: proxy.id, kind: proxy.kind, x: proxy.position[0], z: proxy.position[2],
        width: proxy.size[0] * proxy.scale[0], depth: proxy.size[2] * proxy.scale[2] }],
    })
    assert.ok((await post(path + '/note', {
      scenario: 'main', tick: 0, text: 'Check the bench', camera: [0, 3, 0], target: [0, 0, 0],
    })).ok)
    assert.equal((await libraryEntry()).openNotes, 1)

    const select = (itemId: string, version: number, selected = true) =>
      post(path + '/checklist/select', { itemId, selected, version, sceneRevision: 1 })
    const finalize = (version: number) =>
      post(path + '/checklist/finalize', { version, sceneRevision: 1 })
    const first = { itemId: 'bench-by-door', selected: true, version: 0, sceneRevision: 1 }
    assert.equal((await post(path + '/checklist/select', first, { authorization })).status, 403)
    assert.equal((await post(path + '/checklist/finalize', { version: 0, sceneRevision: 1 }, { authorization })).status, 403)
    assert.equal((await post(path + '/checklist/select', first, { cookie, origin: 'https://example.com' })).status, 403)
    assert.equal((await post(path + '/approve', { kind: 'final', review: { checked: 'test' } })).status, 409)
    assert.equal((await post(path + '/export', {})).status, 409)
    assert.equal((await fetch(origin + '/api/spec?scene=' + revision + '&unapproved=1')).status, 400)
    assert.ok((await select('bench-by-door', 0)).ok)
    assert.equal((await select('workshop', 0)).status, 409)
    assert.equal((await finalize(1)).status, 409)
    assert.ok((await select('workshop', 1)).ok)
    assert.ok((await select('bench-spec', 2)).ok)
    assert.ok((await finalize(3)).ok)
    const finalized = (await read()).checklistReview
    assert.deepEqual(finalized.selected, ['bench-by-door', 'bench-spec', 'workshop'])
    assert.equal(finalized.checklistRevision, 1)
    assert.ok(finalized.approvedAt)
    assert.equal((await libraryEntry()).status, 'Checklist finalized')
    assert.ok((await post('publish', { ...sample, request: 'identical' }, { authorization })).ok)
    assert.deepEqual((await read()).checklistReview, finalized)
    assert.ok((await select('bench-by-door', 4, false)).ok)
    assert.equal((await read()).checklistReview.approvedAt, null)
    assert.ok((await finalize(5)).ok)
    assert.equal((await read()).checklistReview.checklistRevision, 2)
    const edit = await post('publish', { request: 'edited', scene: { ...sample.scene, intent: 'Updated.' } }, { authorization })
    assert.deepEqual(await edit.json(), { revision })
    const current = await read()
    assert.equal(current.draftRev, 2)
    assert.deepEqual(current.checklistReview, { selected: [], version: 7, checklistRevision: 2, approvedAt: null, waivers: [] })
    assert.equal((await select('workshop', 7)).status, 409)

    const failing = structuredClone(sample.scene)
    failing.checklist.items[3].reachTargets[0].position[2] = 1.5
    failing.checklist.items[3].clearances = [{ id: 'desk', metric: 'deskUnderside', placementId: 'bench-by-door', min: 0.7 }]
    assert.ok((await post('publish', { request: 'not-reachable', scene: failing }, { authorization })).ok)
    assert.deepEqual((await read()).checklistChecks.ring.map(({ status }: { status: string }) => status), ['fail', 'unchecked'])
    const itemIds = ['workshop', 'bench-spec', 'bench-by-door', 'ring']
    for (const [index, itemId] of itemIds.entries()) {
      assert.ok((await post(path + '/checklist/select', { sceneRevision: 3, version: 8 + index, itemId, selected: true })).ok)
    }
    const reviewSnapshot = { sceneRevision: 3, version: 12 }
    const finalizePath = path + '/checklist/finalize'
    assert.equal((await post(finalizePath, reviewSnapshot)).status, 409)
    const waivers = [{ itemId: 'ring', reason: 'Use a shorter approach in the game.' }]
    assert.equal((await post(finalizePath, { ...reviewSnapshot, waivers }, { authorization })).status, 403)
    assert.equal((await post(finalizePath, { ...reviewSnapshot, waivers: [...waivers, ...waivers] })).status, 400)
    assert.equal((await post(finalizePath, { ...reviewSnapshot, waivers: [{ itemId: 'workshop', reason: 'Unrelated' }] })).status, 400)
    assert.ok((await post(finalizePath, { ...reviewSnapshot, waivers })).ok)
    assert.deepEqual((await read()).checklistReview.waivers, waivers)
    assert.ok((await post(path + '/checklist/select', { sceneRevision: 3, version: 13, itemId: 'ring', selected: false })).ok)
    assert.deepEqual((await read()).checklistReview.waivers, [])

    const mode = async () => {
      const response = await fetch(origin + '/api/' + path + '/development-mode')
      assert.equal(response.headers.get('cache-control'), 'no-store')
      return response.json()
    }
    const notLive = { live: false, effectiveMode: 'strict' }
    const development = { live: true, effectiveMode: 'development', developmentStarted: true, strictOverride: false }
    const writeMode = (override: object = {}) => writeFile(stateFile, JSON.stringify({ success: true, data: {
      projectId: 'workshop', storyboardId: 'workshop-day', sceneId: 'bell-test', readAt: new Date().toISOString(),
      developmentStarted: true, strictOverride: false, effectiveMode: 'development', ...override,
    } }))
    const latest = (version: number) => ({ sceneRevision: 3, version })
    const toggleRing = (version: number, selected: boolean) =>
      post(path + '/checklist/select', { ...latest(version), itemId: 'ring', selected })
    await writeMode()
    assert.deepEqual(await mode(), development)
    assert.ok((await toggleRing(14, true)).ok)
    assert.ok((await post(finalizePath, latest(15))).ok)
    assert.deepEqual((await read()).checklistReview.waivers, [])

    await writeMode({ strictOverride: true, effectiveMode: 'strict' })
    assert.deepEqual(await mode(), { live: true, effectiveMode: 'strict', developmentStarted: true, strictOverride: true })
    assert.ok((await toggleRing(16, false)).ok)
    assert.ok((await toggleRing(17, true)).ok)
    assert.equal((await post(finalizePath, latest(18))).status, 409)

    await writeMode()
    assert.deepEqual(await mode(), development)
    await rm(stateFile)
    assert.deepEqual(await mode(), notLive)
    assert.equal((await post(finalizePath, latest(18))).status, 409)
    await writeMode({ projectId: 'different-project' })
    assert.deepEqual(await mode(), notLive)
    await writeFile(stateFile, '{bad json')
    assert.deepEqual(await mode(), notLive)
    await writeFile(stateFile, 'timeout')
    assert.deepEqual(await mode(), notLive)
    await writeMode()
    assert.ok((await post(finalizePath, { ...latest(18), waivers })).ok)
    assert.deepEqual((await read()).checklistReview.waivers, waivers)
  } finally {
    if (app.exitCode === null && app.signalCode === null) {
      const exited = once(app, 'exit')
      app.kill()
      await exited
    }
    await rm(root, { recursive: true, force: true })
  }
})
