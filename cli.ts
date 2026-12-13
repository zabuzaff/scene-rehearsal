import { closeSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { parseArgs } from 'node:util'
import { isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'
import { verifyPackage } from './src/handoff.ts'

async function locate(root: string) {
  if (process.env.SCENE_REHEARSAL_PORT) return 'http://127.0.0.1:' + process.env.SCENE_REHEARSAL_PORT
  const read = () => { try { return JSON.parse(readFileSync(join(root, 'runtime.json'), 'utf8')) as { url: string; pid: number } } catch { return undefined } }
  const live = (info?: { pid: number }) => { if (!info) return false; try { process.kill(info.pid, 0); return true } catch { return false } }
  let info = read()
  if (!live(info)) {
    spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'server.ts')], { detached: true, stdio: 'ignore', env: process.env }).unref()
    for (let i = 0; i < 50 && !(info = read(), live(info)); i++) await new Promise(r => setTimeout(r, 200))
    if (!live(info)) throw Error('Could not start Scene Rehearsal. Run npm start in its checkout.')
  }
  return info!.url
}

const [command, ...args] = process.argv.slice(2)
try {
  const root = process.env.SCENE_REHEARSAL_DATA_DIR ?? join(homedir(), 'Library/Application Support/Scene Rehearsal')
  let result
  if (command === 'verify') {
    const [file, digest] = args
    result = verifyPackage(JSON.parse(readFileSync(file, 'utf8')), new Set([digest]))
  } else if (command === 'spec') {
    const { values, positionals } = parseArgs({
      args, allowPositionals: true,
      options: { expect: { type: 'string' }, out: { type: 'string' } },
    })
    if (positionals.length !== 1) throw Error('Use spec DRAFT_ID [--expect CONTENT_DIGEST] [--out FILE].')
    if (values.out !== undefined && !isAbsolute(values.out)) throw Error('Use an absolute --out path.')
    const query = new URLSearchParams({ scene: positionals[0], ...(values.expect !== undefined ? { expect: values.expect } : {}) })
    const origin = await locate(root)
    const response = await fetch(origin + '/api/spec?' + query)
    const spec = await response.json()
    if (response.status === 409 && spec.check?.stale) {
      process.exitCode = 3
      result = spec
    } else if (response.status === 409 && spec.code === 'CHECKLIST_UNAPPROVED') {
      process.exitCode = 4
      result = spec
    } else if (!response.ok) {
      throw Error(spec.error)
    } else {
      if (spec.format !== 'scene-rehearsal-approved-checklist' || spec.version !== 1) {
        throw Error('The running service does not provide the approved checklist format.')
      }
      if (values.out) {
        const pending = values.out + '.' + randomBytes(8).toString('hex') + '.tmp'
        const descriptor = openSync(pending, 'wx', 0o600)
        try {
          try {
            writeFileSync(descriptor, JSON.stringify(spec, null, 2) + '\n')
          } finally {
            closeSync(descriptor)
          }
          renameSync(pending, values.out)
        } finally {
          rmSync(pending, { force: true })
        }
        result = { written: values.out, contentDigest: spec.source.contentDigest, specDigest: spec.specDigest }
      } else {
        result = spec
      }
    }
  } else {
    const [file] = args
    const publish = command === 'publish'
    const removing = command === 'remove'
    const path = publish ? '/api/publish' : removing ? '/api/revision/' + encodeURIComponent(file) + '/remove' : command === 'read' ? '/api/revision/' + encodeURIComponent(file) : '/api/library'
    if (!['publish', 'read', 'list', 'remove'].includes(command)) throw Error('Use list, read DIGEST, remove DIGEST, spec DRAFT, publish FILE, or verify PACKAGE TRUSTED_DIGEST.')
    const origin = await locate(root)
    const body = publish ? readFileSync(file, 'utf8') : removing ? '{}' : undefined
    const response = await fetch(origin + path, publish || removing ? {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + readFileSync(join(root, 'author.token'), 'utf8') },
      body,
    } : undefined)
    result = await response.json()
    if (!response.ok) throw Error(result.error)
  }
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
