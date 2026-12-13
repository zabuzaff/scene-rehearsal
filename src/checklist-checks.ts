import type { CharacterSpec, ChecklistItem } from './checklist.ts'

type Metric = 'seatHeight' | 'deskUnderside'
type Vec3 = [number, number, number]
type Range = { min?: number; max?: number }
type Behavior = Extract<ChecklistItem, { type: 'behavior' }>
type Result = { id: string; label: string } & (
  | { status: 'pass' | 'fail'; measured: number[]; limits: Range[] }
  | { status: 'unchecked'; reason: string }
)
export type ChecklistChecks = Record<string, Result[]>

export const channelLabel = { leftHand: 'Left hand', rightHand: 'Right hand', eyes: 'Eyes' }
export const metricLabel = { seatHeight: 'Seat height', deskUnderside: 'Desk underside' }
const tolerance = 1e-9
const within = (value: number, { min, max }: Range) =>
  (min === undefined || value >= min - tolerance) && (max === undefined || value <= max + tolerance)

function relativeToPelvis(position: Vec3, anchor: Behavior['anchor']): Vec3 {
  const x = position[0] - anchor.position[0]
  const y = position[1] - anchor.position[1]
  const z = position[2] - anchor.position[2]
  const cos = Math.cos(anchor.facingYaw)
  const sin = Math.sin(anchor.facingYaw)
  return [x * cos - z * sin, y, x * sin + z * cos]
}

export function checkBehaviors(items: ChecklistItem[], character: CharacterSpec | undefined,
  previews: { placementId?: string; measurements?: Partial<Record<Metric, number>> }[]): ChecklistChecks {
  const results: [string, Result[]][] = []
  for (const item of items) {
    if (item.type !== 'behavior') continue
    const pose = character?.poses[item.pose]
    const checks: Result[] = []
    for (const target of item.reachTargets) {
      const id = 'reach/' + target.id
      const label = channelLabel[target.channel] + ' reach'
      const bounds = pose?.reach[target.channel]
      if (!bounds) {
        checks.push({ id, label, status: 'unchecked', reason: 'The character spec has no reach limits for this target in this pose.' })
        continue
      }
      const measured = relativeToPelvis(target.position, item.anchor)
      if (!measured.every(Number.isFinite)) {
        checks.push({ id, label, status: 'unchecked', reason: 'The target coordinates are outside the supported numeric range.' })
        continue
      }
      const limits = bounds.min.map((min, axis) => ({ min, max: bounds.max[axis] }))
      const status = measured.every((value, axis) => within(value, limits[axis])) ? 'pass' : 'fail'
      checks.push({ id, label, status, measured, limits })
    }
    for (const clearance of item.clearances) {
      const id = 'clearance/' + clearance.id
      const placement = items.find(entry => entry.id === clearance.placementId)
      const label = metricLabel[clearance.metric] + (placement ? ' at ' + placement.label : '')
      const measured = previews.find(preview => preview.placementId === clearance.placementId)?.measurements?.[clearance.metric]
      if (measured === undefined) {
        checks.push({ id, label, status: 'unchecked', reason: 'The placeholder has no measurement for this clearance.' })
        continue
      }
      const poseLimit = pose?.clearance[clearance.metric]
      const min = Math.max(clearance.min ?? -Infinity, poseLimit?.min ?? -Infinity)
      const max = Math.min(clearance.max ?? Infinity, poseLimit?.max ?? Infinity)
      const limit = { min: Number.isFinite(min) ? min : undefined, max: Number.isFinite(max) ? max : undefined }
      const status = min <= max && within(measured, limit) ? 'pass' : 'fail'
      checks.push({ id, label, status, measured: [measured], limits: [limit] })
    }
    for (const metric of Object.keys(metricLabel) as Metric[]) {
      if (pose?.clearance[metric] && !item.clearances.some(clearance => clearance.metric === metric)) {
        checks.push({ id: 'pose/' + metric, label: metricLabel[metric], status: 'unchecked',
          reason: 'This pose requires the measurement. Add a placement to check it against.' })
      }
    }
    results.push([item.id, checks])
  }
  return Object.fromEntries(results)
}
