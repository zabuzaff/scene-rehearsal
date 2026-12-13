import type { Manifest } from './model.ts'

const primitiveSizes = {
  researcher: [.42, 1.81, .42],
  chair: [.6, 1, .64],
  desk: [1.7, 1.4, .82],
  terminal: [1.7, 1.4, .82],
} as const

export function objectSize(object: Manifest['objects'][number]) {
  return 'size' in object
    ? object.size.map((length, axis) => length * object.scale[axis])
    : primitiveSizes[object.kind]
}

export function revisionStatus(scene: Manifest, approvals: { kind: string }[], checklistFinalized: boolean) {
  if (scene.version === 3 && scene.checklist) return checklistFinalized ? 'Checklist finalized' : 'Checklist draft'
  if (approvals.some(approval => approval.kind === 'final')) {
    return scene.version === 3 || scene.room ? 'Approved for implementation' : 'Legacy approval · republish to export'
  }
  if (approvals.length) return 'Blockout approved'
  if (scene.version === 3) return 'Placeholder draft'
  return scene.objects.some(object => object.asset) ? 'Asset review' : 'Blockout'
}

export type PreviewObject = { id: string; kind: string; x: number; z: number; width: number; depth: number }
export type LibraryRevision = {
  digest: string
  parent: string | null
  title: string
  loomProjectId?: string
  current: boolean
  status: ReturnType<typeof revisionStatus>
  openNotes: number
  objects: PreviewObject[]
}
