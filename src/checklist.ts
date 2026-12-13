import { z } from 'zod'

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/)
const label = z.string().trim().min(1).max(120)
const text = z.string().trim().min(1).max(2000)
const meters = z.number().positive()
const vector = z.tuple([z.number(), z.number(), z.number()])
const dimensions = z.tuple([meters, meters, meters])
const fields = { id, label }
const prop = { assetId: id, placementId: id }
const channel = z.enum(['leftHand', 'rightHand', 'eyes'])
const metric = z.enum(['seatHeight', 'deskUnderside'])
const range = z.strictObject({ min: z.number().optional(), max: z.number().optional() })
  .refine(({ min, max }) => (min !== undefined || max !== undefined) &&
    (min === undefined || max === undefined || min <= max), 'Provide ordered clearance limits.')
const bounds = z.strictObject({ min: vector, max: vector })
  .refine(({ min, max }) => min.every((value, axis) => value <= max[axis]), 'Provide ordered reach bounds.')

export const checklistSource = z.strictObject({
  loomProjectId: id, storyboardId: id, sceneId: id, loomContentRevision: z.number().int().nonnegative(),
})

const item = z.discriminatedUnion('type', [
  z.strictObject({ ...fields, type: z.literal('space'), dimensions }),
  z.strictObject({
    ...fields, type: z.literal('asset'), assetId: id, name: label, dimensions,
    pivot: z.strictObject({ anchor: z.enum(['base-center', 'center', 'custom']), position: vector }),
    clearances: z.array(z.strictObject({ id, label, center: vector, size: dimensions, rotationEuler: vector })).max(32),
    scaleReference: z.strictObject({ assetId: id, label, height: meters }),
    pinnedRevision: z.strictObject({ projectId: id, assetId: id, revisionId: id }).optional(),
  }),
  z.strictObject({ ...fields, type: z.literal('placement'), assetId: id, spaceId: id, position: vector, rotationEuler: vector }),
  z.strictObject({
    ...fields, type: z.literal('behavior'), name: label, trigger: text,
    pin: z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('space'), spaceId: id }),
      z.strictObject({ type: z.literal('asset'), ...prop }),
    ]),
    anchor: z.strictObject({ spaceId: id, position: vector, facingYaw: z.number() }),
    pose: id,
    reachTargets: z.array(z.strictObject({ id, channel, position: vector })).max(32),
    clearances: z.array(z.strictObject({ id, metric, placementId: id, min: z.number().optional(), max: z.number().optional() })
      .refine(({ min, max }) => range.safeParse({ min, max }).success, 'Provide ordered clearance limits.')).max(32),
    props: z.array(z.strictObject({ ...prop, action: z.enum(['hold', 'touch']) })).max(32),
    durationSeconds: z.number().positive(),
    loop: z.discriminatedUnion('mode', [
      z.strictObject({ mode: z.literal('once') }),
      z.strictObject({ mode: z.literal('repeat'), count: z.number().int().positive().optional(), stopTrigger: text.optional() }),
    ]),
  }),
])
export type ChecklistItem = z.infer<typeof item>
export type CharacterSpec = NonNullable<z.infer<typeof checklistSchema>['characterSpec']>

export function previewCenter(placement: Extract<ChecklistItem, { type: 'placement' }>,
  asset: Extract<ChecklistItem, { type: 'asset' }>) {
  const [x, y, z] = asset.pivot.position.map(value => -value)
  const [a, b, c] = placement.rotationEuler
  const xyX = x * Math.cos(c) - y * Math.sin(c)
  const xyY = x * Math.sin(c) + y * Math.cos(c)
  const yzZ = z * Math.cos(b) - xyX * Math.sin(b)
  return [
    placement.position[0] + xyX * Math.cos(b) + z * Math.sin(b),
    placement.position[1] + xyY * Math.cos(a) - yzZ * Math.sin(a),
    placement.position[2] + xyY * Math.sin(a) + yzZ * Math.cos(a),
  ]
}

export const checklistSchema = z.strictObject({
  version: z.literal(1),
  items: z.array(item).max(256),
  characterSpec: z.strictObject({
    id, name: label, version: z.literal(1), revision: label,
    evidenceDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    poses: z.record(id, z.strictObject({
      reach: z.partialRecord(channel, bounds),
      clearance: z.partialRecord(metric, range),
    })),
  }).optional(),
}).superRefine(({ items, characterSpec }, ctx) => {
  const ids = new Set(items.map(entry => entry.id))
  const assetIds = items.filter(entry => entry.type === 'asset').map(entry => entry.assetId)
  if (ids.size !== items.length || new Set(assetIds).size !== assetIds.length) {
    ctx.addIssue({ code: 'custom', message: 'Use unique checklist item IDs and project asset IDs.' })
  }
  for (const entry of items) {
    if (dependencies(entry, items).includes(undefined)) {
      ctx.addIssue({ code: 'custom', message: 'Invalid checklist reference on ' + entry.label + '.' })
    }
    if (entry.type === 'asset') {
      if (entry.pinnedRevision && entry.pinnedRevision.assetId !== entry.assetId) {
        ctx.addIssue({ code: 'custom', message: 'Pinned revision must use the same asset ID as ' + entry.label + '.' })
      }
      if (new Set(entry.clearances.map(clearance => clearance.id)).size !== entry.clearances.length) {
        ctx.addIssue({ code: 'custom', message: 'Use unique clearance IDs for ' + entry.label + '.' })
      }
    }
    if (entry.type === 'behavior') {
      if (!characterSpec || !Object.hasOwn(characterSpec.poses, entry.pose)) {
        ctx.addIssue({ code: 'custom', message: 'Declare pose ' + entry.pose + ' in the character spec for ' + entry.label + '.' })
      }
      for (const checks of [entry.reachTargets, entry.clearances]) {
        if (new Set(checks.map(check => check.id)).size !== checks.length) {
          ctx.addIssue({ code: 'custom', message: 'Use unique check IDs for ' + entry.label + '.' })
        }
      }
    }
  }
})

export function dependencies(entry: ChecklistItem, items: ChecklistItem[]): (ChecklistItem | undefined)[] {
  const space = (spaceId: string) => items.find(item => item.type === 'space' && item.id === spaceId)
  const asset = (assetId: string) => items.find(item => item.type === 'asset' && item.assetId === assetId)
  if (entry.type === 'placement') return [space(entry.spaceId), asset(entry.assetId)]
  if (entry.type !== 'behavior') return []
  const placement = (id: string, assetId?: string) => items.find(item =>
    item.type === 'placement' && item.id === id && item.spaceId === entry.anchor.spaceId &&
    (assetId === undefined || item.assetId === assetId))
  const pin = entry.pin.type === 'asset' ? placement(entry.pin.placementId, entry.pin.assetId) :
    entry.pin.spaceId === entry.anchor.spaceId ? space(entry.pin.spaceId) : undefined
  return [space(entry.anchor.spaceId), pin, ...entry.props.map(prop => placement(prop.placementId, prop.assetId)),
    ...entry.clearances.map(clearance => placement(clearance.placementId))]
}

export const waiverSchema = z.strictObject({ itemId: id, reason: text })
export type Waiver = z.infer<typeof waiverSchema>

export type ChecklistReview = {
  selected: string[]
  version: number
  checklistRevision: number
  approvedAt: string | null
  waivers: Waiver[]
}
