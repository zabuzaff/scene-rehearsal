import { z } from 'zod'
import { canonical, hash } from './handoff.ts'
import type { CharacterSpec, ChecklistReview } from './checklist.ts'
import { checklistSource } from './checklist.ts'
import type { Manifest } from './model.ts'

type Draft = Extract<Manifest, { version: 3 }>
type FinalizedReview = ChecklistReview & { approvedAt: string }
export const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const checklistDigest = (value: unknown) => 'sha256:' + hash(canonical(value))

function characterReference({ id, version, revision, evidenceDigest }: CharacterSpec) {
  return { id, version, revision, evidenceDigest }
}

export function buildChecklistSpec(input: {
  draftId: string
  sceneRevision: number
  scene: Draft
  review: FinalizedReview
}) {
  const { draftId, sceneRevision, scene, review } = input
  if (!scene.checklist) throw Error('Checklist required.')
  const source = checklistSource.parse(scene.plan)
  const selected = new Set(review.selected)
  const items = scene.checklist.items.filter(item => selected.has(item.id))
  const contentDigest = checklistDigest({
    draftContentDigest: checklistDigest(scene),
    selectedItemIds: [...selected].sort(),
  })
  const character = items.some(item => item.type === 'behavior') && scene.checklist.characterSpec
  const body = {
    format: 'scene-rehearsal-approved-checklist' as const,
    version: 1 as const,
    units: { length: 'meter', up: 'Y', rotation: 'euler-xyz-radians' } as const,
    source: { ...source, draftId, sceneRevision, checklistRevision: review.checklistRevision, contentDigest },
    approval: { approvedAt: review.approvedAt, ...(review.waivers.length ? { waivers: review.waivers } : {}) },
    ...(character ? { characterSpec: characterReference(character) } : {}),
    items,
  }
  return { ...body, specDigest: checklistDigest(body) }
}

export type ApprovedChecklist = ReturnType<typeof buildChecklistSpec>
