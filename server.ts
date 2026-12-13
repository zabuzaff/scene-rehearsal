import { objectSize, revisionStatus } from './src/library-data.ts'
import type { Manifest } from './src/model.ts'
import Fastify, { type FastifyRequest } from 'fastify'
import serveStatic from '@fastify/static'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, realpathSync } from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { assetClips, draftReviewSchema, defaultRoom, missingAsset, manifestSchema, noteSchema, sha, type AssetBinding } from './src/model.ts'
import { canonical, hash, sourceKey, sourceSchema } from './src/handoff.ts'
import { dependencies, waiverSchema, type ChecklistReview } from './src/checklist.ts'
import { readLoomMode } from './src/loom-mode.ts'
import { checkBehaviors } from './src/checklist-checks.ts'
import { verifyGlbNode } from './src/glb-node.ts'
import { foundryPrompt } from './src/prompts.ts'
import { buildChecklistSpec, sha256 } from './src/spec.ts'
import { execFileSync } from 'node:child_process'

const root = process.env.SCENE_REHEARSAL_DATA_DIR ?? join(homedir(), 'Library/Application Support/Scene Rehearsal')
let port = Number(process.env.SCENE_REHEARSAL_PORT ?? 4331)
if (!isAbsolute(root) || !Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid local configuration.')
let origin = 'http://127.0.0.1:' + port
const runtimePath = join(root, 'runtime.json')
const checkoutRoot = import.meta.dirname
const git = (...args: string[]) => { try { return execFileSync('git', args, { cwd: checkoutRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return '' } }
const packageVersion = (JSON.parse(readFileSync(join(checkoutRoot, 'package.json'), 'utf8')) as { version: string }).version
const codeRevision = (git('rev-parse', '--short', 'HEAD') || 'unknown') + (git('status', '--porcelain') ? '+uncommitted' : '')
type RuntimeInfo = { url: string; pid: number; port?: number; dataDir?: string; revision?: string; version?: string; startedAt?: string }
const readRuntime = () => { try { return JSON.parse(readFileSync(runtimePath, 'utf8')) as RuntimeInfo } catch { return undefined } }
const isAlive = (pid: unknown) => { if (!Number.isInteger(pid)) return false; try { process.kill(pid as number, 0); return true } catch { return false } }
const describe = (info: RuntimeInfo) => info.url + ' (pid ' + info.pid + ', port ' + (info.port ?? new URL(info.url).port) + ', code ' + (info.revision ?? 'unknown') + ', started ' + (info.startedAt ?? 'unknown') + ')'
if (process.argv.includes('--status')) {
  const info = readRuntime()
  const live = info && isAlive(info.pid) ? info : undefined
  console.log(JSON.stringify({
    root: existsSync(root) ? realpathSync(root) : root, origin, database: join(root, 'review.sqlite'),
    checkout: { path: checkoutRoot, revision: codeRevision, version: packageVersion },
    running: live ? { ...live, port: live.port ?? Number(new URL(live.url).port), dataDir: live.dataDir ?? root, stale: live.revision !== codeRevision } : null,
  }))
  process.exit(0)
}
mkdirSync(root, { recursive: true, mode: 0o700 })
if (realpathSync(root) !== root) throw Error('Use the canonical data path.')
const running = readRuntime()
if (running && isAlive(running.pid)) {
  console.error('Scene Rehearsal is already running for this data directory, so no second instance was started.\nRunning: ' + describe(running) + '\nData: ' + root +
    (running.revision && running.revision !== codeRevision ? '\nThis checkout is at ' + codeRevision + ', so the running service has older or different code. Stop pid ' + running.pid + ' and start again to use this checkout.' : '') +
    '\nUse the running URL, or set SCENE_REHEARSAL_DATA_DIR to a different absolute path for a separate library.')
  process.exit(1)
}
// One service per data directory: whoever creates the lock first runs, others exit.
const lockPath = join(root, 'service.lock')
for (let attempt = 0; ; attempt++) {
  try {
    writeFileSync(lockPath, String(process.pid), { flag: 'wx', mode: 0o600 })
    break
  } catch (error) {
    if ((error as { code?: string }).code !== 'EEXIST') throw error
    const owner = Number(readFileSync(lockPath, 'utf8'))
    let alive = false
    try { process.kill(owner, 0); alive = owner !== process.pid } catch { /* stale lock */ }
    if (alive || attempt > 2) {
      const live = readRuntime()
      console.error('Scene Rehearsal is already starting or running for this data directory (pid ' + owner + (live ? ', ' + describe(live) : '') + '). No second instance was started.\nData: ' + root)
      process.exit(1)
    }
    rmSync(lockPath, { force: true })
  }
}
const blobDir = join(root, 'blobs')
mkdirSync(blobDir, { mode: 0o700, recursive: true })
const db = new DatabaseSync(join(root, 'review.sqlite'))
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS revisions (digest TEXT PRIMARY KEY, parent TEXT, scene TEXT NOT NULL, links TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS head (id INTEGER PRIMARY KEY CHECK(id=1), digest TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS drafts (key TEXT PRIMARY KEY, digest TEXT NOT NULL, rev INTEGER NOT NULL, updated TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS plan_heads (plan TEXT PRIMARY KEY, digest TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS checklist_reviews (
    draft TEXT PRIMARY KEY, selected TEXT NOT NULL DEFAULT '[]', version INTEGER NOT NULL DEFAULT 0,
    finalized_revision INTEGER NOT NULL DEFAULT 0, approved_at TEXT, waivers TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS draft_reviews (revision TEXT PRIMARY KEY, checked TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, request_hash TEXT NOT NULL, revision TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, revision TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS note_decisions (id INTEGER PRIMARY KEY, note INTEGER NOT NULL, resolved INTEGER NOT NULL, at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS approvals (revision TEXT NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(revision,kind));
  CREATE TABLE IF NOT EXISTS asset_sources (key TEXT PRIMARY KEY, source TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS assets (hash TEXT PRIMARY KEY, source TEXT NOT NULL);
`)
const head = () => db.prepare('SELECT digest FROM head').get()?.digest as string | undefined
const transaction = <T>(work: () => T) => {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
const planKey = (scene: z.infer<typeof manifestSchema>) => scene.version === 3 ? canonical(scene.plan) : undefined
function saveRevision(parent: string | null, scene: z.infer<typeof manifestSchema>, links: number[]) {
  const digest = hash(canonical({ parent, scene, links }))
  db.prepare('INSERT OR IGNORE INTO revisions VALUES(?,?,?,?)').run(digest, parent, JSON.stringify(scene), JSON.stringify(links))
  const plan = planKey(scene)
  if (plan) db.prepare('INSERT INTO plan_heads VALUES(?,?) ON CONFLICT(plan) DO UPDATE SET digest=excluded.digest').run(plan, digest)
  else db.prepare('INSERT INTO head VALUES(1,?) ON CONFLICT(id) DO UPDATE SET digest=excluded.digest').run(digest)
  return digest
}
const tokenPath = join(root, 'author.token')
if (!existsSync(tokenPath)) writeFileSync(tokenPath, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
const authorToken = readFileSync(tokenPath, 'utf8')
const ownerSecret = randomBytes(32).toString('hex')
const ownerCookie = () => 'scene_rehearsal_owner_' + port
const app = Fastify({ bodyLimit: 1_000_000 })
function requireRole(pass: boolean) {
  if (!pass) throw Object.assign(Error('This action requires the appropriate local role.'), { statusCode: 403 })
}
function requireOwner(req: FastifyRequest) {
  const name = ownerCookie()
  const cookie = req.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(name + '='))
  const secret = cookie?.slice(name.length + 1) ?? ''
  requireRole(!req.headers.authorization && req.headers.origin === origin && /^[a-f0-9]{64}$/.test(secret) &&
    timingSafeEqual(Buffer.from(secret), Buffer.from(ownerSecret)))
}
const bad = (message: string, statusCode = 400) => Object.assign(Error(message), { statusCode })
function revision(id: string) {
  const row = db.prepare('SELECT * FROM revisions WHERE digest=?').get(id)
  if (!row) throw bad('Revision not found.', 404)
  return { digest: id, parent: row.parent as string | null, scene: manifestSchema.parse(JSON.parse(String(row.scene))), links: JSON.parse(String(row.links)) as number[] }
}
const params = z.object({ digest: sha })
const getRevision = (input: unknown) => revision(params.parse(input).digest)
function resolveSource(asset: AssetBinding) {
  const legacy = db.prepare('SELECT source FROM assets WHERE hash=?').get(asset.hash)
  const key = 'source' in asset ? asset.source : undefined
  const row = key ? db.prepare('SELECT source FROM asset_sources WHERE key=?').get(key) : legacy
  const record = row ? sourceSchema.parse(JSON.parse(String(row.source))) : undefined
  if (record?.hash === asset.hash) return record
  if (!row && key && legacy) {
    const fallback = sourceSchema.parse(JSON.parse(String(legacy.source)))
    if (sourceKey(fallback) === key) return fallback
  }
}

function mappings(rev: ReturnType<typeof revision>, required: boolean) {
  const result = new Map<string, { source: z.infer<typeof sourceSchema>; file: Buffer; legacy: boolean }>()
  for (const object of rev.scene.objects) {
    if (required && missingAsset(object)) throw bad('Complete the required asset and clip mappings for ' + object.label + '.')
    if (!('asset' in object) || !object.asset) continue
    const source = resolveSource(object.asset)
    if (!source) throw bad('Mapped asset not found.')
    if (rev.scene.version !== 1 && !source.ownerChecked) throw bad('Confirm the Mesh Foundry source record for ' + object.label + '.')
    const file = readFileSync(join(blobDir, source.hash))
    const clips = assetClips(object.asset)
    if (clips.some(clip => !source.clips.includes(clip)) || hash(file) !== source.hash) throw bad('Mapped asset or clip is invalid.')
    if (object.asset.node !== undefined) {
      verifyGlbNode(file, object.asset.node, object.id, clips)
    }
    const key = sourceKey(source)
    const explicit = 'source' in object.asset && object.asset.source
    result.set(key, { source, file, legacy: !explicit || result.get(key)?.legacy === true })
  }
  return result
}

app.addHook('onRequest', async (req) => {
  if (req.headers.host !== '127.0.0.1:' + port ||
      (req.headers.origin && req.headers.origin !== origin) ||
      req.headers['sec-fetch-site'] === 'cross-site') throw bad('Invalid local origin.', 403)
  if (req.method !== 'GET' && !req.headers.authorization && req.headers.origin !== origin) throw bad('Browser origin required.', 403)
})
app.setErrorHandler((error, _req, reply) => {
  const err = error as Error & {statusCode?: number}
  const status = err.statusCode ?? 400
  reply.code(status).send({ error: err instanceof z.ZodError ? err.issues.map(i => i.message).join(' ') : err.message })
})
app.get('/api/session', async (req, reply) => {
  requireRole(!req.headers.authorization && req.headers['sec-fetch-site'] === 'same-origin' &&
    req.headers['sec-fetch-mode'] !== 'navigate')
  return reply.header('Cache-Control', 'no-store')
    .header('Set-Cookie', ownerCookie() + '=' + ownerSecret + '; HttpOnly; SameSite=Strict; Path=/api')
    .send({ owner: true })
})
const startedAt = new Date().toISOString()
app.get('/api/status', async () => ({ port, pid: process.pid, dataDir: root, revision: codeRevision, version: packageVersion, startedAt }))
function finalizedChecklist(draftId: string) {
  const row = db.prepare('SELECT rev FROM drafts WHERE digest=?').get(draftId)
  if (!row) throw bad('Draft not found. Use the draft ID.', 404)
  const { digest, scene } = revision(draftId)
  if (scene.version !== 3 || !scene.checklist) throw bad('Only checklist drafts can be exported as a scene spec.', 404)
  const review = checklistReview(digest)
  if (!review.approvedAt) return null
  return buildChecklistSpec({ draftId: digest, sceneRevision: Number(row.rev), scene,
    review: { ...review, approvedAt: review.approvedAt } })
}

app.get('/api/spec', async (req, reply) => {
  const query = z.strictObject({ scene: sha, expect: sha256.optional() }).parse(req.query)
  reply.header('Cache-Control', 'no-store')
  const spec = finalizedChecklist(query.scene)
  if (!spec) {
    return reply.code(409).send({ code: 'CHECKLIST_UNAPPROVED', error: 'Finalize the selected checklist in Scene Rehearsal before exporting.' })
  }
  const current = spec.source.contentDigest
  if (query.expect && query.expect !== current) {
    return reply.code(409).send({ check: { expected: query.expect, current, stale: true } })
  }
  return spec
})

app.get('/api/revision/:digest/handoff-prompt', async (req, reply) => {
  const { digest } = params.parse(req.params)
  const { checklistRevision } = z.strictObject({ checklistRevision: z.coerce.number().int().positive() }).parse(req.query)
  reply.header('Cache-Control', 'no-store')
  const spec = finalizedChecklist(digest)
  if (!spec || spec.source.checklistRevision !== checklistRevision) {
    throw bad('The finalized checklist changed. Reload it before copying a Foundry handoff.', 409)
  }
  return { prompt: foundryPrompt(origin, spec) }
})
app.get('/api/library', async () => {
  const currentHead = head()
  const planHeads = db.prepare('SELECT plan, digest FROM plan_heads ORDER BY plan').all()
    .map(row => ({ plan: JSON.parse(String(row.plan)), digest: row.digest }))
  const drafts = db.prepare('SELECT key, digest, rev, updated FROM drafts ORDER BY key').all()
  const current = new Set([currentHead, ...planHeads.map(row => row.digest), ...drafts.map(row => row.digest)])
  const approvals = db.prepare('SELECT kind FROM approvals WHERE revision=?')
  const checklist = db.prepare('SELECT approved_at FROM checklist_reviews WHERE draft=?')
  const openNotes = db.prepare(`SELECT n.id, n.revision FROM notes n
    WHERE COALESCE((SELECT resolved FROM note_decisions WHERE note=n.id ORDER BY id DESC LIMIT 1),0)=0`).all()
  const revisions = db.prepare('SELECT digest, parent, scene, links FROM revisions ORDER BY rowid DESC').all()
    .map(row => {
      // Publications already validate the manifest and links before storage.
      const scene = JSON.parse(String(row.scene)) as Manifest
      const links = new Set<number>(JSON.parse(String(row.links)))
      const loomProjectId = scene.version === 3 && 'loomProjectId' in scene.plan ? scene.plan.loomProjectId : undefined
      const final = scene.version === 3 && Boolean(scene.checklist && checklist.get(row.digest)?.approved_at)
      return {
        digest: row.digest, parent: row.parent, title: scene.title, loomProjectId, current: current.has(row.digest),
        status: revisionStatus(scene, approvals.all(row.digest) as { kind: string }[], final),
        openNotes: openNotes.filter(note => note.revision === row.digest || links.has(Number(note.id))).length,
        objects: scene.objects.map(object => {
          const [width, , depth] = objectSize(object)
          return { id: object.id, kind: object.kind, x: object.position[0], z: object.position[2], width, depth }
        }),
      }
    })
  return { head: currentHead, planHeads, drafts, revisions }
})
app.get('/api/revision/:digest', async req => {
  const rev = getRevision(req.params)
  const notes = db.prepare(`SELECT n.id,n.revision,n.data,
    COALESCE((SELECT resolved FROM note_decisions WHERE note=n.id ORDER BY id DESC LIMIT 1),0) AS resolved
    FROM notes n ORDER BY n.id`).all()
  const sources = rev.scene.objects.flatMap(object => {
    if (!('asset' in object) || !object.asset) return []
    const source = resolveSource(object.asset)
    return source ? [{ ...source, object: object.id }] : []
  })
  const draft = db.prepare('SELECT rev, updated FROM drafts WHERE digest=?').get(rev.digest)
  return { ...rev, ...(rev.scene.version === 3 && rev.scene.checklist ? {
    checklistReview: checklistReview(rev.digest),
    checklistChecks: checkBehaviors(rev.scene.checklist.items, rev.scene.checklist.characterSpec, rev.scene.objects),
  } : {}), ...(draft ? { draftRev: draft.rev, updatedAt: draft.updated } : {}), sources, notes: notes.filter(n => n.revision === rev.digest || rev.links.includes(Number(n.id)))
    .map(n => ({ id: n.id, revision: n.revision, resolved: Boolean(n.resolved), ...JSON.parse(String(n.data)) })),
    draftReview: db.prepare('SELECT checked FROM draft_reviews WHERE revision=?').get(rev.digest),
    approvals: db.prepare('SELECT kind,at FROM approvals WHERE revision=?').all(rev.digest) }
})
app.post('/api/publish', async req => {
  requireRole(req.headers.authorization === 'Bearer ' + authorToken)
  const input = z.strictObject({ request: z.string().min(1).max(100), parent: sha.nullable().default(null), scene: manifestSchema, links: z.array(z.number().int().positive()).max(200).default([]) }).parse(req.body)
  return transaction(() => {
    const checksum = hash(canonical(input))
    const previous = db.prepare('SELECT * FROM receipts WHERE id=?').get(input.request)
    if (previous) {
      if (previous.request_hash !== checksum) throw bad('Request ID already used.', 409)
      return { revision: previous.revision }
    }
    if (input.scene.version === 3) {
      const { plan } = input.scene
      const key = ('loomProjectId' in plan ? plan.loomProjectId + '/' : '') + plan.storyboardId + '/' + plan.sceneId
      const existing = db.prepare('SELECT digest, rev FROM drafts WHERE key=?').get(key)
      const digest = existing ? String(existing.digest) : hash(canonical({ draft: key }))
      for (const link of input.links) {
        const note = db.prepare('SELECT revision FROM notes WHERE id=?').get(link)
        if (!note || note.revision !== digest) throw bad('Linked note not found on this draft.')
      }
      if (!existing) db.prepare('INSERT INTO revisions VALUES(?,?,?,?)').run(digest, null, JSON.stringify(input.scene), JSON.stringify(input.links))
      const changed = existing && canonical(revision(digest).scene) !== canonical(input.scene)
      if (changed) {
        db.prepare('UPDATE revisions SET scene=?, links=? WHERE digest=?').run(JSON.stringify(input.scene), JSON.stringify(input.links), digest)
        db.prepare('DELETE FROM approvals WHERE revision=?').run(digest)
        db.prepare('DELETE FROM draft_reviews WHERE revision=?').run(digest)
        db.prepare("UPDATE checklist_reviews SET selected='[]', version=version+1, approved_at=NULL, waivers='[]' WHERE draft=?").run(digest)
      }
      const now = new Date().toISOString()
      if (!existing) db.prepare('INSERT INTO drafts VALUES(?,?,1,?)').run(key, digest, now)
      else if (changed) db.prepare('UPDATE drafts SET rev=rev+1, updated=? WHERE key=?').run(now, key)
      if (input.scene.checklist) db.prepare('INSERT OR IGNORE INTO checklist_reviews(draft) VALUES(?)').run(digest)
      mappings(revision(digest), false)
      db.prepare('INSERT INTO receipts VALUES(?,?,?)').run(input.request, checksum, digest)
      return { revision: digest }
    }
    const base = head()
    if ((base ?? null) !== input.parent) throw bad('The base revision changed. Read the head before publishing.', 409)
    for (const link of input.links) {
      if (!db.prepare('SELECT id FROM notes WHERE id=?').get(link)) throw bad('Linked note not found.')
    }
    const requiredSlots = input.parent ? revision(input.parent).scene.objects.filter(object => 'requiresAsset' in object && object.requiresAsset) : []
    if (requiredSlots.some(slot => !input.scene.objects.some(object => object.id === slot.id && 'requiresAsset' in object && object.requiresAsset && object.kind === slot.kind &&
      (!('requiredActivities' in slot) || (slot.requiredActivities ?? []).every(beat =>
        'requiredActivities' in object && object.requiredActivities?.includes(beat)))))) {
      throw bad('This revision must preserve required asset slots.')
    }
    const scene = input.scene.version === 1 ? { ...input.scene, room: input.scene.room ?? defaultRoom } : input.scene
    const digest = saveRevision(input.parent, scene, input.links)
    mappings(revision(digest), false)
    db.prepare('INSERT INTO receipts VALUES(?,?,?)').run(input.request, checksum, digest)
    return { revision: digest }
  })
})
app.post('/api/revision/:digest/remove', async req => {
  requireRole(req.headers.authorization === 'Bearer ' + authorToken)
  const rev = getRevision(req.params)
  if (db.prepare('SELECT 1 FROM drafts WHERE digest=?').get(rev.digest)) throw bad('A scene\'s live draft cannot be removed.', 409)
  return transaction(() => {
    const notes = db.prepare('SELECT id FROM notes WHERE revision=?').all(rev.digest).map(row => Number(row.id))
    for (const id of notes) db.prepare('DELETE FROM note_decisions WHERE note=?').run(id)
    db.prepare('DELETE FROM notes WHERE revision=?').run(rev.digest)
    db.prepare('DELETE FROM approvals WHERE revision=?').run(rev.digest)
    db.prepare('DELETE FROM draft_reviews WHERE revision=?').run(rev.digest)
    db.prepare('DELETE FROM receipts WHERE revision=?').run(rev.digest)
    db.prepare('DELETE FROM head WHERE digest=?').run(rev.digest)
    db.prepare('DELETE FROM plan_heads WHERE digest=?').run(rev.digest)
    db.prepare('UPDATE revisions SET parent=NULL WHERE parent=?').run(rev.digest)
    db.prepare('DELETE FROM revisions WHERE digest=?').run(rev.digest)
    return { removed: rev.digest }
  })
})
app.post('/api/revision/:digest/note', async req => {
  requireOwner(req)
  const rev = getRevision(req.params)
  const note = noteSchema.parse(req.body)
  if (!rev.scene.scenarios.some(s => s.id === note.scenario) || note.tick > rev.scene.duration ||
      (note.end !== undefined && (note.end < note.tick || note.end > rev.scene.duration)) ||
      (note.object && !rev.scene.objects.some(o => o.id === note.object))) throw bad('Invalid pin context.')
  return { id: Number(db.prepare('INSERT INTO notes(revision,data) VALUES(?,?)').run(rev.digest, JSON.stringify(note)).lastInsertRowid) }
})
app.post('/api/note/:id/decision', async req => {
  requireOwner(req)
  const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params)
  const { resolved } = z.object({ resolved: z.boolean() }).parse(req.body)
  if (!db.prepare('SELECT id FROM notes WHERE id=?').get(id)) throw bad('Note not found.', 404)
  db.prepare('INSERT INTO note_decisions(note,resolved,at) VALUES(?,?,?)').run(id, +resolved, new Date().toISOString())
  return { resolved }
})
function checklistReview(draft: string): ChecklistReview {
  const row = db.prepare('SELECT * FROM checklist_reviews WHERE draft=?').get(draft)
  if (!row) throw bad('Checklist review not found.', 404)
  return {
    selected: JSON.parse(String(row.selected)),
    version: Number(row.version),
    checklistRevision: Number(row.finalized_revision),
    approvedAt: row.approved_at as string | null,
    waivers: JSON.parse(String(row.waivers)),
  }
}

const reviewVersion = { sceneRevision: z.number().int().positive(), version: z.number().int().nonnegative() }
function withChecklist(req: FastifyRequest, expected: z.infer<z.ZodObject<typeof reviewVersion>>,
  update: (draft: string, scene: Extract<ReturnType<typeof revision>['scene'], { version: 3 }>, review: ChecklistReview) => void) {
  return transaction(() => {
    const { digest, scene } = getRevision(req.params)
    if (scene.version !== 3 || !scene.checklist) throw bad('Checklist draft required.', 404)
    const draft = db.prepare('SELECT rev FROM drafts WHERE digest=?').get(digest)
    const review = checklistReview(digest)
    if (draft?.rev !== expected.sceneRevision || review.version !== expected.version) {
      throw bad('The checklist changed. Reload it before reviewing.', 409)
    }
    update(digest, scene, review)
    return checklistReview(digest)
  })
}

app.post('/api/revision/:digest/checklist/select', async req => {
  requireOwner(req)
  const input = z.strictObject({ ...reviewVersion, itemId: z.string(), selected: z.boolean() }).parse(req.body)
  return withChecklist(req, input, (draft, scene, review) => {
    if (!scene.checklist!.items.some(item => item.id === input.itemId)) throw bad('Suggestion not found.', 404)
    const selected = new Set(review.selected)
    if (selected.has(input.itemId) === input.selected) return
    if (input.selected) selected.add(input.itemId)
    else selected.delete(input.itemId)
    db.prepare("UPDATE checklist_reviews SET selected=?, version=version+1, approved_at=NULL, waivers='[]' WHERE draft=?")
      .run(JSON.stringify([...selected].sort()), draft)
  })
})

function checklistPlan(req: FastifyRequest) {
  const { scene } = getRevision(req.params)
  if (scene.version !== 3 || !scene.checklist || !('loomProjectId' in scene.plan)) {
    throw bad('Checklist draft required.', 404)
  }
  return scene.plan
}

app.get('/api/revision/:digest/development-mode', async (req, reply) => {
  reply.header('Cache-Control', 'no-store')
  return readLoomMode(checklistPlan(req))
})

app.post('/api/revision/:digest/checklist/finalize', async req => {
  requireOwner(req)
  const input = z.strictObject({ ...reviewVersion, waivers: z.array(waiverSchema).max(256).default([]) }).parse(req.body)
  const mode = await readLoomMode(checklistPlan(req))
  return withChecklist(req, input, (draft, scene, review) => {
    const { items, characterSpec } = scene.checklist!
    if (review.approvedAt) return
    const selected = new Set(review.selected)
    for (const item of items.filter(item => selected.has(item.id))) {
      const missing = dependencies(item, items).find(dependency => dependency && !selected.has(dependency.id))
      if (missing) throw bad('Select ' + missing.label + ' before finalizing ' + item.label + '.', 409)
    }
    const checks = checkBehaviors(items, characterSpec, scene.objects)
    const flagged = new Set([...selected].filter(id => Object.hasOwn(checks, id) && checks[id].some(check => check.status !== 'pass')))
    const remaining = new Set(flagged)
    for (const waiver of input.waivers) {
      if (!remaining.delete(waiver.itemId)) throw bad('Each waiver must belong to one selected behavior with a flagged check.')
    }
    if (mode.effectiveMode === 'strict' && remaining.size) throw bad('Record a waiver reason for each selected behavior with a flagged check.', 409)
    const waivers = input.waivers.sort((left, right) => left.itemId < right.itemId ? -1 : Number(left.itemId > right.itemId))
    db.prepare('UPDATE checklist_reviews SET approved_at=?, waivers=?, version=version+1, finalized_revision=finalized_revision+1 WHERE draft=?')
      .run(new Date().toISOString(), JSON.stringify(waivers), draft)
  })
})

app.post('/api/revision/:digest/approve', async req => {
  requireOwner(req)
  const rev = getRevision(req.params)
  if (rev.scene.version === 3 && rev.scene.checklist) throw bad('Use checklist review for this draft.', 409)
  const { kind, review } = z.object({ kind: z.enum(['blockout', 'final']), review: draftReviewSchema.optional() }).parse(req.body)
  if (rev.scene.version === 3 && (kind !== 'final' || !review)) throw bad('Record what you checked to approve this exact draft.')
  if (kind === 'final' && rev.scene.version !== 3 && !rev.scene.room) throw bad('Publish a new revision to include the room before final approval.')
  mappings(rev, kind === 'final')
  transaction(() => {
    if (rev.scene.version === 3 && review) {
      const prior = db.prepare('SELECT checked FROM draft_reviews WHERE revision=?').get(rev.digest)
      if (prior && prior.checked !== review.checked) throw bad('This draft already has review evidence.', 409)
      db.prepare('INSERT OR IGNORE INTO draft_reviews VALUES(?,?)').run(rev.digest, review.checked)
    }
    db.prepare('INSERT OR IGNORE INTO approvals VALUES(?,?,?)').run(rev.digest, kind, new Date().toISOString())
  })
  return { kind }
})
app.post('/api/revision/:digest/export', async req => {
  requireOwner(req)
  const rev = getRevision(req.params)
  if (rev.scene.version === 3 && rev.scene.checklist) throw bad('Use checklist review for this draft.', 409)
  if (rev.scene.version !== 3 && !rev.scene.room) throw bad('Publish and approve a new revision that includes the room.')
  const approval = db.prepare("SELECT kind,at FROM approvals WHERE revision=? AND kind='final'").get(rev.digest)
  if (!approval) throw bad('Final approval is required.')
  const assets = []
  const blobs: Record<string, string> = {}
  const entries = [...mappings(rev, true).values()]
  const hashCounts = new Map<string, number>()
  for (const { source } of entries) hashCounts.set(source.hash, (hashCounts.get(source.hash) ?? 0) + 1)
  for (const entry of entries) {
    const path = 'assets/' + entry.source.hash + '.glb'
    const { ownerChecked, ...source } = entry.source
    assets.push({ path, source: rev.scene.version !== 1 ? { ...source, ownerChecked } : source,
      ...(entry.legacy && (hashCounts.get(source.hash) ?? 0) > 1 ? { legacy: true } : {}) })
    blobs[path] = entry.file.toString('base64')
  }
  const manifest = { format: 'scene-rehearsal-' + rev.scene.version, revision: rev.scene.version === 3 ? hash(canonical({ parent: rev.parent, scene: rev.scene, links: rev.links })) : rev.digest, parent: rev.parent, links: rev.links, scene: rev.scene, approval, assets,
    ...(rev.scene.version === 3 ? { draftReview: db.prepare('SELECT checked FROM draft_reviews WHERE revision=?').get(rev.digest) } : {}) }
  return { digest: hash(canonical(manifest)), package: { manifest, blobs } }
})
app.get('/api/assets/:digest', async (req, reply) => {
  const { digest } = params.parse(req.params)
  if (!db.prepare('SELECT hash FROM assets WHERE hash=?').get(digest)) throw bad('Asset not found.', 404)
  const file = readFileSync(join(blobDir, digest))
  if (hash(file) !== digest) throw bad('Asset digest mismatch.')
  return reply.type('model/gltf-binary').send(file)
})
await app.register(serveStatic, { root: join(import.meta.dirname, 'dist') })
app.setNotFoundHandler((req, reply) => req.method === 'GET' && !req.url.startsWith('/api/')
  ? reply.sendFile('index.html') : reply.code(404).send({ error: 'Not found.' }))
try {
  await app.listen({ host: '127.0.0.1', port })
} catch (error) {
  if ((error as { code?: string }).code !== 'EADDRINUSE' || process.env.SCENE_REHEARSAL_PORT) throw error
  await app.listen({ host: '127.0.0.1', port: 0 })
  port = (app.server.address() as { port: number }).port
  origin = 'http://127.0.0.1:' + port
}
writeFileSync(runtimePath, JSON.stringify({ url: origin, pid: process.pid, port, dataDir: root, revision: codeRevision, version: packageVersion, startedAt }), { mode: 0o600 })
console.log('Scene Rehearsal at ' + origin + ' (pid ' + process.pid + ', code ' + codeRevision + ')\nData: ' + root)
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
  await app.close()
  db.close()
  rmSync(runtimePath, { force: true })
  rmSync(lockPath, { force: true })
  process.exit(0)
})
