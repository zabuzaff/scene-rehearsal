import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function publishFixtures(root: string, port: string) {
  const env = { ...process.env, SCENE_REHEARSAL_DATA_DIR: root, SCENE_REHEARSAL_PORT: port }
  function publish(path: string) {
    const result = execFileSync('npm', ['--silent', 'run', 'cli', '--', 'publish', path], { env, encoding: 'utf8' })
    return JSON.parse(result).revision as string
  }
  const workshop = JSON.parse(readFileSync('fixtures/checklist-workshop.json', 'utf8'))
  workshop.scene.title = '2.1.1 — Bell workshop · Test the bell'
  workshop.scene.checklist.items[3].reachTargets[0].position[2] = 1.5
  const strictPath = join(root, 'strict-workshop.json')
  writeFileSync(strictPath, JSON.stringify(workshop))

  const lighthouse = publish('fixtures/lighthouse-arrival.json')
  const earlier = publish('fixtures/kairo-office.json')
  const office = JSON.parse(readFileSync('fixtures/kairo-office.json', 'utf8'))
  office.request = 'fictional-office-child'
  office.parent = earlier
  office.scene.title = '1.2.3 — Research office · Collector response'
  const childPath = join(root, 'office-child.json')
  writeFileSync(childPath, JSON.stringify(office))
  const current = publish(childPath)
  return { lighthouse, earlier, current, workshop: publish(strictPath) }
}

export default function setup() {
  publishFixtures('/private/tmp/scene-rehearsal-browser-tests', '4341')
}
