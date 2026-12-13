import type { ApprovedChecklist } from './spec.ts'

export function foundryPrompt(origin: string, checklist: ApprovedChecklist) {
  const { source, items } = checklist
  const sourceChecklist = { loomStoryboardId: source.storyboardId, sceneId: source.sceneId,
    checklistRevision: source.checklistRevision, digest: source.contentDigest }
  const placements = items.filter(item => item.type === 'placement')
  const behaviors = items.filter(item => item.type === 'behavior')
  const requests = items.filter(item => item.type === 'asset').map(asset => {
    const placementIds = placements.filter(placement => placement.assetId === asset.assetId).map(placement => placement.id)
    return {
      assetId: asset.assetId, specItemId: asset.id, placementIds,
      behaviorIds: behaviors.filter(behavior =>
        (behavior.pin.type === 'asset' && behavior.pin.assetId === asset.assetId) ||
        behavior.props.some(prop => prop.assetId === asset.assetId) ||
        behavior.clearances.some(clearance => placementIds.includes(clearance.placementId))).map(behavior => behavior.id),
    }
  })
  const query = new URLSearchParams({ scene: source.draftId, expect: source.contentDigest })
  return `Stage: Mesh Foundry standard 2D concept intake.
Recipient: the Mesh Foundry builder for Loom project ${source.loomProjectId}, storyboard ${source.storyboardId}, scene ${source.sceneId}.

Verify the current Rehearsal snapshot at ${origin}/api/spec?${query}. Require an HTTP 200 with checklist revision ${source.checklistRevision} and spec digest ${checklist.specDigest}. If stale, reopened, or unavailable, stop and ask the owner to copy a fresh Foundry handoff from Rehearsal.

Find the Mesh Foundry project whose sceneLoomProjectId equals ${source.loomProjectId}. Read its current version. Apply a version-checked CLI batch with checklist.import as its only operation, using the exact approved JSON below as that operation's checklist field. Omit the batch sceneLoom field. Foundry derives one standard concept request per asset. The request index maps each asset to the approved spec, placements and relevant behavior contracts in the snapshot. An empty index requires no concept work.

Check each asset's dimensions, local pivot, keep-clear volumes and scale reference in meters and Y-up. Check selected placement transforms in XYZ radians and check behavior anchors, reach targets, prop contacts and pose clearances. Resolve the exact pinned character evidence before checking numeric limits and report missing evidence. Carry the recorded waivers. Keep the source checklist identity on requests and revisions. The game implements motion from the behavior contract.

Hand off each prepared concept to the owner for concept review in Mesh Foundry.

Source checklist identity:
${JSON.stringify(sourceChecklist)}

Request index:
${JSON.stringify(requests, null, 2)}

Approved checklist JSON (import as-is):
${JSON.stringify(checklist, null, 2)}`
}

export function reviewPrompt(origin: string, digest: string, scenario: string, title: string, sceneRevision?: number) {
  return `Stage: Scene Rehearsal draft review.
Recipient: the Rehearsal builder and the owner in Scene Rehearsal.
Stay read-only. Report findings and proposed corrections without editing the draft or changing owner decisions.

Draft title: ${JSON.stringify(title)}
Open: ${origin}/revision/${digest}/${scenario}
Read from the Scene Rehearsal checkout: npm --silent run cli -- read ${digest}
${sceneRevision === undefined ? '' : 'Confirm the draft content revision is ' + sceneRevision + '. If it changed, report that and ask for a fresh review prompt.\n'}
Check the scene size, proxy dimensions, pivots, scale, placement transforms and stable IDs in meters, Y-up and XYZ Euler radians. Check scenario timing, camera and traversal cues against scene intent.

For each behavior, use the pinned character spec, pose and evidence reference. Transform each target into the pelvis frame from the anchor and facing. Report observed and allowed side, height and forward reach. Compare seat height and desk underside measurements in meters above the space floor with the stated limits and pose limits. Report measured values and thresholds, flag out-of-range results, and say “Cannot check” when a required measurement is missing. Verify held and touched prop references, triggers, duration and loop rules. The checklist describes the behavior contract for the game.

Return a verdict, numbered findings with item IDs and evidence, and a paste-ready correction for the Rehearsal builder. Hand the verdict and corrections to the owner in Scene Rehearsal for selection and finalization.`
}
