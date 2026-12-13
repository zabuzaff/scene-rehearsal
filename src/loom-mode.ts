import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { checklistSource } from './checklist.ts'

type Target = z.infer<typeof checklistSource>
export type LoomMode = { live: false; effectiveMode: 'strict' } | {
  live: true
  effectiveMode: 'strict' | 'development'
  developmentStarted: boolean
  strictOverride: boolean
}
const notLive: LoomMode = { live: false, effectiveMode: 'strict' }
const run = promisify(execFile)
const response = z.object({
  success: z.literal(true),
  data: z.object({
    projectId: z.string(), storyboardId: z.string(), sceneId: z.string(),
    developmentStarted: z.boolean(), strictOverride: z.boolean().optional(),
    effectiveMode: z.enum(['strict', 'development']), readAt: z.iso.datetime(),
  }),
})

export async function readLoomMode(target: Target): Promise<LoomMode> {
  const checkout = process.env.SCENE_LOOM_CLI_DIR
  const dataRoot = process.env.SCENE_LOOM_DATA_DIR
  if (!checkout || !dataRoot || !isAbsolute(checkout) || !isAbsolute(dataRoot)) return notLive
  try {
    const { stdout } = await run(process.execPath, [
      join(checkout, 'node_modules/tsx/dist/cli.mjs'), join(checkout, 'cli/index.ts'),
      'scene', 'development-mode', target.storyboardId, target.sceneId,
    ], {
      cwd: checkout, env: { ...process.env, SCENE_LOOM_DATA_DIR: dataRoot }, timeout: 2500, maxBuffer: 32_768,
      killSignal: 'SIGTERM',
    })
    const { data } = response.parse(JSON.parse(stdout))
    if (data.projectId !== target.loomProjectId || data.storyboardId !== target.storyboardId || data.sceneId !== target.sceneId) {
      return notLive
    }
    const effectiveMode = data.developmentStarted && !data.strictOverride ? 'development' : 'strict'
    return data.effectiveMode === effectiveMode ? {
      live: true, effectiveMode, developmentStarted: data.developmentStarted, strictOverride: data.strictOverride ?? false,
    } : notLive
  } catch {
    return notLive
  }
}
