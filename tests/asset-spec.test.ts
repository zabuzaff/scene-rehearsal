import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { canonical } from '../src/handoff.ts'
import { checklistDigest } from '../src/spec.ts'
import type { Waiver } from '../src/checklist.ts'

const vectors = [
  ['{"z":2,"a":true}', '{"a":true,"z":2}', 'da052c406337c760913b699171f5fbe76c74cc8f0cc22403e1a44a6229f8fe3f'],
  ['{"items":[{"z":"café ☕","a":[2,null,false]}],"approval":{"approvedAt":"2026-11-25T00:00:00.000Z"}}',
    '{"approval":{"approvedAt":"2026-11-25T00:00:00.000Z"},"items":[{"a":[2,null,false],"z":"café ☕"}]}',
    'eb1afc3f65b686df4b8ee84c61e9eb046a50d17cff1a934f59cbe320ee1e8c3d'],
  ['{"2":-0,"10":0.0000001,"é":[1e21,0.30]}', '{"10":1e-7,"2":0,"é":[1e+21,0.3]}',
    '1a8914335224e5383781ac8e840d07063e053edfaca3b9539b610b0841da46fc'],
]

test('canonical JSON matches the published C2 vectors', () => {
  for (const [input, encoded, digest] of vectors) {
    assert.equal(canonical(JSON.parse(input)), encoded)
    assert.equal(checklistDigest(JSON.parse(input)), 'sha256:' + digest)
  }
  assert.throws(() => checklistDigest({ height: Infinity }), /finite numbers/)
})

async function freePort() {
  const spare = createServer().listen(0, '127.0.0.1')
  await once(spare, 'listening')
  const port = (spare.address() as { port: number }).port
  await new Promise<void>(resolve => spare.close(() => resolve()))
  return port
}

test('C2 exports only finalized selections and detects staleness; status reports the single instance', { timeout: 20000 }, async () => {
  const port = await freePort()
  const root = await mkdtemp(join(await realpath(tmpdir()), 'rehearsal-spec-'))
  const origin = 'http://127.0.0.1:' + port
  const env = { ...process.env, SCENE_REHEARSAL_DATA_DIR: root, SCENE_REHEARSAL_PORT: String(port),
    SCENE_LOOM_CLI_DIR: '', SCENE_LOOM_DATA_DIR: '' }
  const service = spawn(process.execPath, ['server.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    await new Promise<void>((resolve, reject) => {
      service.stdout.on('data', data => { if (String(data).includes(origin)) resolve() })
      service.once('exit', code => reject(Error('Service exited with ' + code)))
    })
    const run = (args: string[], file = 'cli.ts') => promisify(execFile)(process.execPath, [file, ...args], { env })
    const cli = async (...args: string[]) => JSON.parse((await run(args)).stdout)
    const request = JSON.parse(await readFile(new URL('../fixtures/checklist-workshop.json', import.meta.url), 'utf8'))
    const { scene } = request
    scene.checklist.items[3].reachTargets[0].position[2] = 1.5
    const author = await readFile(join(root, 'author.token'), 'utf8')
    const session = await fetch(origin + '/api/session', { headers: { 'sec-fetch-site': 'same-origin' } })
    const cookie = session.headers.get('set-cookie')!.split(';')[0]
    const post = (path: string, body: unknown, credential?: string) => fetch(origin + '/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', origin, ...(credential ? { Authorization: 'Bearer ' + credential } : { cookie }) }, body: JSON.stringify(body),
    })
    const published = await post('publish', request, author)
    assert.ok(published.ok)
    const { revision } = await published.json()
    const path = 'revision/' + revision + '/checklist/'
    const select = (itemId: string, version: number) =>
      post(path + 'select', { itemId, version, sceneRevision: 1, selected: true })
    const finalize = (version: number, waivers: Waiver[] = []) =>
      post(path + 'finalize', { version, waivers, sceneRevision: 1 })
    const exportURL = origin + '/api/spec?scene=' + revision
    const handoff = (checklistRevision: number) => fetch(origin + '/api/revision/' + revision +
      '/handoff-prompt?checklistRevision=' + checklistRevision)
    const output = join(root, 'spec.json')
    const rejected = (code: number) => (error: { code: number }) => error.code === code
    assert.equal((await fetch(exportURL)).status, 409)
    assert.equal((await handoff(1)).status, 409)
    await assert.rejects(run(['spec', revision, '--out', output]), rejected(4))
    await assert.rejects(readFile(output), { code: 'ENOENT' })
    assert.equal((await fetch(exportURL + '&unapproved=1')).status, 400)
    assert.ok((await select('workshop', 0)).ok)
    assert.equal((await fetch(exportURL)).status, 409)
    assert.ok((await finalize(1)).ok)
    const approved = await cli('spec', revision)
    assert.equal(approved.format, 'scene-rehearsal-approved-checklist')
    assert.deepEqual(approved.items.map((item: { id: string }) => item.id), ['workshop'])
    assert.equal(Object.hasOwn(approved, 'characterSpec'), false)
    assert.equal(Object.hasOwn(approved, 'objects'), false)
    const { prompt: noAssetPrompt } = await (await handoff(1)).json()
    assert.match(noAssetPrompt, /Request index:\n\[\]/)
    assert.doesNotMatch(noAssetPrompt, /Workbench|Test the bell/)
    assert.deepEqual(approved.source, {
      loomProjectId: 'workshop', storyboardId: 'workshop-day', sceneId: 'bell-test', loomContentRevision: 2,
      draftId: revision, sceneRevision: 1, checklistRevision: 1,
      contentDigest: checklistDigest({ draftContentDigest: checklistDigest(scene), selectedItemIds: ['workshop'] }),
    })
    const { specDigest, ...body } = approved
    assert.equal(specDigest, checklistDigest(body))
    assert.deepEqual(await cli('spec', revision, '--expect', approved.source.contentDigest), approved)
    assert.deepEqual(await cli('spec', revision, '--out', output), {
      written: output, contentDigest: approved.source.contentDigest, specDigest,
    })
    assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), approved)

    assert.ok((await select('bench-by-door', 2)).ok)
    await assert.rejects(run(['spec', revision, '--expect', approved.source.contentDigest]), rejected(4))
    assert.ok((await select('bench-spec', 3)).ok)
    assert.ok((await select('ring', 4)).ok)
    const waivers = [{ itemId: 'ring', reason: 'Adjust the hand target in the game.' }]
    assert.ok((await finalize(5, waivers)).ok)
    const updated = await cli('spec', revision)
    assert.equal(updated.source.sceneRevision, 1)
    assert.equal(updated.source.checklistRevision, 2)
    assert.notEqual(updated.source.contentDigest, approved.source.contentDigest)
    assert.deepEqual(updated.approval.waivers, waivers)
    const { id, version, revision: characterRevision, evidenceDigest } = scene.checklist.characterSpec
    assert.deepEqual(updated.characterSpec, { id, version, revision: characterRevision, evidenceDigest })
    assert.deepEqual(updated.items, scene.checklist.items)
    assert.equal((await handoff(1)).status, 409)
    const { prompt } = await (await handoff(2)).json()
    assert.match(prompt, /Stage: Mesh Foundry standard 2D concept intake/)
    assert.ok(prompt.includes(updated.specDigest))
    const [, index, embedded] = prompt.match(/Request index:\n([\s\S]+)\n\nApproved checklist JSON \(import as-is\):\n([\s\S]+)$/)
    assert.deepEqual(JSON.parse(index), [{ assetId: 'bench', specItemId: 'bench-spec',
      placementIds: ['bench-by-door'], behaviorIds: ['ring'] }])
    assert.deepEqual(JSON.parse(embedded), updated)
    const expected = approved.source.contentDigest
    const stale = { check: { expected, current: updated.source.contentDigest, stale: true } }
    const staleResponse = await fetch(exportURL + '&expect=' + expected)
    assert.equal(staleResponse.status, 409)
    assert.deepEqual(await staleResponse.json(), stale)
    await assert.rejects(run(['spec', revision, '--expect', expected, '--out', output]),
      (error: { code: number; stdout: string }) => {
        assert.equal(error.code, 3)
        assert.deepEqual(JSON.parse(error.stdout), stale)
        return true
      })
    assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), approved)
    assert.ok((await post('publish', { request: 'spec-edit', scene: { ...scene, intent: 'Revised.' } }, author)).ok)
    await assert.rejects(run(['spec', revision, '--expect', updated.source.contentDigest]), rejected(4))

    // Status and the second-start message report the running instance.
    const status = JSON.parse((await run(['--status'], 'server.ts')).stdout)
    assert.equal(status.running.pid, service.pid)
    assert.equal(status.running.port, port)
    assert.equal(status.running.dataDir, root)
    assert.match(status.running.revision, /\S/)
    assert.equal((await (await fetch(origin + '/api/status')).json()).pid, service.pid)
    await assert.rejects(run([], 'server.ts'), (second: { code: number; stderr: string }) => second.code === 1 && /already running/.test(second.stderr) &&
      second.stderr.includes(origin) && second.stderr.includes('pid ' + service.pid) && second.stderr.includes(root))
    assert.equal(JSON.parse(await readFile(join(root, 'runtime.json'), 'utf8')).pid, service.pid)
  } finally {
    if (service.exitCode === null && service.signalCode === null) {
      const exited = once(service, 'exit')
      service.kill()
      await exited
    }
    await rm(root, { recursive: true, force: true })
  }
})
