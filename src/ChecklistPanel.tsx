import React, { useEffect, useState } from 'react'
import { dependencies, type CharacterSpec, type ChecklistItem, type ChecklistReview } from './checklist'
import { channelLabel, metricLabel, type ChecklistChecks } from './checklist-checks'
import type { LoomMode } from './loom-mode'

const groups = [
  ['space', 'Space size'],
  ['asset', 'Needed assets'],
  ['placement', 'Placements'],
  ['behavior', 'Behaviors'],
] as const
const coords = (value: number[]) => value.map(axis => Number(axis.toFixed(3))).join(', ')
const length = (value: number) => String(Number(value.toFixed(4))) + ' m'
const describeLimit = ({ min, max }: { min?: number; max?: number }) => {
  if (min !== undefined && max !== undefined) return length(min) + ' to ' + length(max)
  if (min !== undefined) return 'at least ' + length(min)
  if (max !== undefined) return 'at most ' + length(max)
  return 'unbounded'
}
const size = (value: number[]) => value.join(' × ') + ' m'

function ItemDetails({ item, items }: { item: ChecklistItem; items: ChecklistItem[] }) {
  const label = (id: string) => items.find(entry => entry.id === id)?.label ?? id
  const assetName = (id: string) => items.find(entry => entry.type === 'asset' && entry.assetId === id)?.label ?? id
  if (item.type === 'space') return <p>{size(item.dimensions)} (width × height × depth)</p>
  if (item.type === 'asset') return <>
    <p>{item.name} · {size(item.dimensions)}</p>
    <p>Pivot at {item.pivot.anchor.replace('-', ' ')} ({coords(item.pivot.position)} m)</p>
    <p>Scale reference {item.scaleReference.label} ({item.scaleReference.height} m)</p>
    {item.clearances.map(clearance => <p key={clearance.id}>Keep clear {clearance.label} · {size(clearance.size)}
      {' '}at ({coords(clearance.center)} m), rotation ({coords(clearance.rotationEuler)} rad)</p>)}
  </>
  if (item.type === 'placement') return <p>{assetName(item.assetId)} in {label(item.spaceId)} at ({coords(item.position)} m).
    Rotation ({coords(item.rotationEuler)} rad).</p>
  return <>
    <p>{item.name} · {item.trigger}</p>
    <p>Pinned to {item.pin.type === 'space' ? label(item.pin.spaceId) : label(item.pin.placementId)}.
      {' '}Anchor ({coords(item.anchor.position)} m), facing {item.anchor.facingYaw} rad, pose {item.pose}.</p>
    {item.reachTargets.map(target => <p key={target.id}>{channelLabel[target.channel]}
      {' '}target ({coords(target.position)} m)</p>)}
    {item.clearances.map(clearance => <p key={clearance.id}>{metricLabel[clearance.metric]} at {label(clearance.placementId)}
      {clearance.min !== undefined && ' · minimum ' + clearance.min + ' m'}
      {clearance.max !== undefined && ' · maximum ' + clearance.max + ' m'}</p>)}
    {item.props.map(prop => <p key={prop.placementId + '/' + prop.action}>{prop.action === 'hold' ? 'Hold' : 'Touch'} {label(prop.placementId)}</p>)}
    <p>{item.durationSeconds} s · {item.loop.mode === 'once' ? 'Play once' : <>Repeat{item.loop.count !== undefined && ' ' + item.loop.count + ' times'}
      {item.loop.stopTrigger && ' until ' + item.loop.stopTrigger}</>}</p>
  </>
}

export function ChecklistPanel({ items, character, checks, review, mode, save, children }: {
  items: ChecklistItem[]
  character?: CharacterSpec
  checks: ChecklistChecks
  review: ChecklistReview
  mode: LoomMode
  children: React.ReactNode
  save: (action: 'select' | 'finalize', body: object) => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  const [reasons, setReasons] = useState<Record<string, string>>({})
  useEffect(() => {
    if (review.approvedAt) setReasons({})
  }, [review.approvedAt])
  const selected = new Set(review.selected)
  const itemChecks = (id: string) => Object.hasOwn(checks, id) ? checks[id] : []
  const flagged = items.filter(item => selected.has(item.id) && itemChecks(item.id).some(check => check.status !== 'pass'))
  const reason = (id: string) => Object.hasOwn(reasons, id) ? reasons[id] : ''
  const waivers = flagged.map(item => ({ itemId: item.id, reason: reason(item.id).trim() }))
  const strict = mode.effectiveMode === 'strict'
  const needsWaiver = strict && waivers.some(waiver => !waiver.reason)
  const missing = (item: ChecklistItem) => [...new Set(dependencies(item, items)
    .filter(dependency => dependency && !selected.has(dependency.id)).map(dependency => dependency?.label))]
  const incomplete = items.some(item => selected.has(item.id) && missing(item).length)
  const update = async (action: 'select' | 'finalize', body: object) => {
    setSaving(true)
    try { await save(action, body) } finally { setSaving(false) }
  }
  return <section className="handoff checklist" aria-labelledby="checklist-heading">
    <h2 id="checklist-heading">Scene checklist</h2>
    <p aria-live="polite">Loom mode · {!mode.live ? 'Not live · strict' : !strict ? 'Development' :
      mode.strictOverride && mode.developmentStarted ? 'Development started · strict for this scene' : 'Strict'}</p>
    {character && <details>
      <summary>Character spec {character.name} · {character.revision}</summary>
      <p className="checklist-details">Evidence <code>{character.evidenceDigest}</code></p>
      {Object.entries(character.poses).map(([pose, limits]) => <div className="checklist-details" key={pose}>
        <p>{pose}</p>
        {Object.entries(limits.reach).map(([channel, range]) => <p key={channel}>{channelLabel[channel as keyof typeof channelLabel]} reach
          {' '}({coords(range.min)}) to ({coords(range.max)}) m from the pelvis</p>)}
        {Object.entries(limits.clearance).map(([metric, range]) => <p key={metric}>{metricLabel[metric as keyof typeof metricLabel]}
          {range.min !== undefined && ' · minimum ' + range.min + ' m'}
          {range.max !== undefined && ' · maximum ' + range.max + ' m'}</p>)}
      </div>)}
    </details>}
    <p aria-live="polite">{review.approvedAt ? 'Checklist finalized' : 'Awaiting finalization'} · {selected.size} of {items.length} selected</p>
    {items.length === 0 && <p>This draft has no suggestions.</p>}
    {groups.map(([type, title]) => {
      const entries = items.filter(item => item.type === type)
      return entries.length > 0 && <fieldset key={type} disabled={saving}>
        <legend>{title}</legend>
        <ul>{entries.map(item => <li key={item.id}>
          <label className="checklist-choice"><input type="checkbox" checked={selected.has(item.id)}
            onChange={event => {
              const selected = event.target.checked
              if (!selected) setReasons(current => ({ ...current, [item.id]: '' }))
              void update('select', { itemId: item.id, selected })
            }}/>{item.label}</label>
          <div className="checklist-details">
            <ItemDetails item={item} items={items}/>
            {itemChecks(item.id).map(check => <p key={check.id} className={check.status === 'pass' ? undefined : 'checklist-warning'}>
              <strong>{check.status === 'pass' ? 'Pass' : check.status === 'fail' ? 'Outside limits' : 'Cannot check'}</strong>
              {' · '}{check.label}. {check.status === 'unchecked' ? check.reason :
                check.measured.map((measured, index) =>
                  (check.measured.length === 3 ? ['Side', 'Height', 'Forward'][index] + ' ' : '') +
                  length(measured) + ' (required ' + describeLimit(check.limits[index]) + ')').join(' · ')}
            </p>)}
            {flagged.includes(item) && !review.approvedAt && <label>Waiver reason for {item.label}{strict ? '' : ' (optional)'}
              <textarea rows={2} maxLength={2000} required={strict} value={reason(item.id)}
                onChange={event => setReasons(current => ({ ...current, [item.id]: event.target.value }))}/>
            </label>}
            {review.waivers.filter(waiver => waiver.itemId === item.id).map(waiver => <p key={waiver.itemId}>Waiver · {waiver.reason}</p>)}
            {selected.has(item.id) && missing(item).length > 0 && <p>Select also {missing(item).join(', ')}.</p>}
          </div>
        </li>)}</ul>
      </fieldset>
    })}
    <button className="primary" disabled={saving || incomplete || needsWaiver || Boolean(review.approvedAt)}
      onClick={() => void update('finalize', { waivers: waivers.filter(waiver => waiver.reason) })}>Finalize selected suggestions</button>
    <div className="actions">{children}</div>
  </section>
}
