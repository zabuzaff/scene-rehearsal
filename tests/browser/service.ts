import { mkdir, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'

const root = '/private/tmp/scene-rehearsal-browser-tests'
const env = {
  ...process.env,
  SCENE_REHEARSAL_DATA_DIR: root,
  SCENE_REHEARSAL_PORT: '4341',
  SCENE_LOOM_CLI_DIR: '',
  SCENE_LOOM_DATA_DIR: '',
}
// Own this directory exclusively so a test run cannot reuse or clean up a preexisting library.
await mkdir(root, { mode: 0o700 })
async function command(args: string[]) {
  const child = spawn('npm', args, { env, stdio: 'inherit' })
  const stop = () => child.kill('SIGTERM')
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', code => resolve(code ?? 1))
    })
  } finally {
    process.off('SIGTERM', stop)
    process.off('SIGINT', stop)
  }
}
try {
  const status = await command(['start', '--', '--status'])
  process.exitCode = status || await command(['start'])
} finally {
  await rm(root, { recursive: true, force: true })
}
