import assert from 'node:assert/strict'
import test from 'node:test'
import { checkBehaviors } from '../src/checklist-checks.ts'
import type { CharacterSpec, ChecklistItem } from '../src/checklist.ts'

const character: CharacterSpec = {
  id: 'test', name: 'Fictional rig', version: 1, revision: '1', evidenceDigest: 'sha256:' + '1'.repeat(64),
  poses: {
    seated: { reach: { rightHand: { min: [-.15, -.1, 0], max: [.15, .25, .3] } },
      clearance: { seatHeight: { min: .4, max: .5 }, deskUnderside: { min: .65 } } },
  },
}
const behavior: Extract<ChecklistItem, { type: 'behavior' }> = {
  type: 'behavior', id: 'work', label: 'Work', name: 'Work', trigger: 'Start shift',
  pin: { type: 'space', spaceId: 'room' },
  anchor: { spaceId: 'room', position: [1, 1, 2], facingYaw: Math.PI / 2 },
  pose: 'seated', reachTargets: [],
  clearances: [], props: [], durationSeconds: 1, loop: { mode: 'once' },
}

test('reach uses the character data and rotates the target into the pelvis frame', () => {
  const item = { ...behavior, reachTargets: [
    { id: 'boundary', channel: 'rightHand', position: [1.3, 1.25, 2] },
    { id: 'far', channel: 'rightHand', position: [1.301, 1.25, 2] },
    { id: 'behind', channel: 'rightHand', position: [.99, 1, 2] },
    { id: 'missing', channel: 'leftHand', position: [1, 1, 2] },
  ] } satisfies typeof behavior
  const checks = checkBehaviors([item], character, []).work
  const reach = checks.filter(check => check.id.startsWith('reach/'))
  assert.deepEqual(reach.map(check => check.status), ['pass', 'fail', 'fail', 'unchecked'])
  assert.deepEqual(checks.filter(check => check.id.startsWith('pose/')).map(check => check.status), ['unchecked', 'unchecked'])
  const altered = structuredClone(character)
  altered.poses.seated.reach.rightHand!.max[2] = .4
  assert.equal(checkBehaviors([item], altered, []).work[1].status, 'pass')
})

test('clearance combines stated constraints with pose requirements and reports missing observations', () => {
  const item = { ...behavior, clearances: [
    { id: 'seat', placementId: 'seat', metric: 'seatHeight', min: .35, max: .55 },
    { id: 'desk', placementId: 'desk', metric: 'deskUnderside', min: .7 },
    { id: 'spare', placementId: 'spare', metric: 'seatHeight', max: .6 },
  ] } satisfies typeof behavior
  const checked = (seatHeight: number, deskUnderside: number) => checkBehaviors([item], character, [
    { placementId: 'seat', measurements: { seatHeight } },
    { placementId: 'desk', measurements: { deskUnderside } },
  ]).work.map(check => check.status)
  assert.deepEqual(checked(.4, .7), ['pass', 'pass', 'unchecked'])
  assert.deepEqual(checked(.39, .68), ['fail', 'fail', 'unchecked'])
  assert.deepEqual(checked(.51, .8), ['fail', 'pass', 'unchecked'])
})
