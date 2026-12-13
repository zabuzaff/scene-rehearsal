import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Slider, Tabs } from 'radix-ui'
import { ArrowLeft, Box, Check, ChevronDown, CircleHelp, Clock, Columns2, Copy, Download, History, MapPin, Maximize, Pause, Play, RotateCcw, SkipForward, TriangleAlert } from 'lucide-react'
import { Button, CopyButton } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription, GlassClose } from '@/components/ui/dialog'
import { Popover, PopoverTrigger, PopoverClose, PopoverContent } from '@/components/ui/popover'
import { Tooltip } from '@/components/ui/tooltip'
import { toast } from '@/components/ui/sonner'
import { api, message } from './api'
import { evaluate, missingActivities, missingAsset, ticksPerSecond, type Manifest } from './model'
import { defaultView, draftOverview, type Vec, type View, type Pick } from './view'
import { objectSize, revisionStatus, type LibraryRevision } from './library-data'
import { Chip, groupName, ServiceIndicator, skipShortcut, splitTitle, StatusChip, useOpenedScene } from './StudioChrome'
import { StudioSelect } from './StudioSelect'
import { ChecklistPanel } from './ChecklistPanel'
import type { ChecklistReview } from './checklist'
import type { ChecklistChecks } from './checklist-checks'
import type { LoomMode } from './loom-mode'
import { reviewPrompt } from './prompts'

const Viewport = lazy(() => import('./Viewport'))
type Note = View & { id: number; revision: string; scenario: string; tick: number; end?: number; text: string; resolved: boolean } & Partial<Pick>
type Revision = { digest: string; draftRev?: number; checklistReview?: ChecklistReview; checklistChecks?: ChecklistChecks; scene: Manifest; sources: { object: string; project: string; asset: string; revision: string; hash: string }[]; notes: Note[]; draftReview?: { checked: string }; approvals: { kind: string; at: string }[] }
const activityLabels = { quiet: 'Quiet work', outbound: 'Outbound travel', inspect: 'Terminal inspection', return: 'Return travel' }
const time = (tick: number) => (tick / ticksPerSecond).toFixed(1) + ' s'
type SceneEvent = Manifest['scenarios'][number]['events'][number]
const eventName = (event: SceneEvent) => 'label' in event ? event.label : 'kind' in event ? event.kind.replaceAll('-', ' ') : event.feed
const eventDetail = (event: SceneEvent) => 'intent' in event ? event.intent : 'label' in event ? '' : event.feed

export function Workbench({ revisions, refreshLibrary }: { revisions: LibraryRevision[]; refreshLibrary: () => void }) {
  const { digest = '', scenario: routeScenario = '' } = useParams()
  const { search } = useLocation()
  const reportOpenedScene = useOpenedScene()
  const navigate = useNavigate()
  const [rev, setRev] = useState<Revision>()
  const [loomMode, setLoomMode] = useState<LoomMode>({ live: false, effectiveMode: 'strict' })
  const hasChecklist = Boolean(rev?.checklistReview)
  const [loadError, setLoadError] = useState('')
  const [compareOpen, setCompareOpen] = useState(false)
  const [pinMode, setPinMode] = useState(false)
  const [checklistOpen, setChecklistOpen] = useState(false)
  const [waiverReasons, setWaiverReasons] = useState<Record<string, string>>({})
  const [sheetOpen, setSheetOpen] = useState(false)
  const [draftFormOpen, setDraftFormOpen] = useState(false)
  const [savingNote, setSavingNote] = useState(false)
  const checklistTrigger = useRef<HTMLButtonElement>(null)
  const compareRequest = useRef(0)
  const openedPin = useRef(false)
  const [tick, setTick] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState('1')
  const [view, setView] = useState<View>(defaultView)
  const [pick, setPick] = useState<Pick>()
  const [readyScene, setReadyScene] = useState<Manifest>()
  const [draftPin, setDraftPin] = useState<(View & Partial<Pick> & { scenario: string; tick: number })>()
  const [tab, setTab] = useState('events')
  const [old, setOld] = useState<Revision>()
  const [restore, setRestore] = useState<Note>()
  const [approval, setApproval] = useState(false)
  const [checked, setChecked] = useState('')
  const [accepting, setAccepting] = useState(false)
  const [exportDigest, setExportDigest] = useState('')
  const approvalTrigger = useRef<HTMLButtonElement>(null)
  function requestBlockoutApproval(event: MouseEvent<HTMLButtonElement>) {
    approvalTrigger.current = event.currentTarget
    setApproval(true)
  }
  const refresh = async () => {
    setRev(await api<Revision>('revision/' + digest))
    refreshLibrary()
  }

  useEffect(() => {
    let live = true
    api<Revision>('revision/' + digest).then(data => {
      if (!live) return
      if (data.scene.version === 3) setView(draftOverview(data.scene.objects))
      setRev(data)
    }).catch(err => { if (live) setLoadError(message(err)) })
    return () => { live = false }
  }, [digest])
  useEffect(() => {
    if (!hasChecklist) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const refreshMode = async () => {
      let mode: LoomMode = { live: false, effectiveMode: 'strict' }
      try { mode = await api<LoomMode>('revision/' + digest + '/development-mode', undefined, AbortSignal.timeout(3500)) } catch {}
      if (!active) return
      setLoomMode(mode)
      timer = setTimeout(() => void refreshMode(), 5000)
    }
    void refreshMode()
    return () => { active = false; clearTimeout(timer) }
  }, [digest, hasChecklist])
  useEffect(() => {
    const id = new URLSearchParams(search).get('note')
    const note = id && rev?.notes.find(n => String(n.id) === id && n.revision === digest)
    if (note) {
      setTab('notes')
      setRestore(note)
    }
  }, [search, rev, digest])
  const scene = rev?.scene
  const requestedScenario = scene?.scenarios.find(s => s.id === routeScenario)
  const scenario = requestedScenario ?? scene?.scenarios[0]
  const openDefault = !routeScenario || (routeScenario === 'first' && !requestedScenario)
  useEffect(() => {
    if (openDefault && scenario) navigate('/revision/' + digest + '/' + scenario.id, { replace: true })
  }, [openDefault, scenario, navigate, digest])
  useEffect(() => {
    if (requestedScenario) reportOpenedScene('/revision/' + digest + '/' + requestedScenario.id)
  }, [digest, reportOpenedScene, requestedScenario])
  useLayoutEffect(() => {
    setPlaying(false)
    setTick(0)
    setPick(undefined)
    setDraftPin(undefined)
    setPinMode(false)
  }, [scenario?.id])
  useEffect(() => {
    if (restore && scenario?.id === restore.scenario) {
      setPlaying(false)
      setTick(restore.tick)
      setView({ camera: restore.camera, target: restore.target })
      setPick(restore.point ? { point: restore.point, object: restore.object } : undefined)
      setTab('notes')
      setDraftPin({ scenario: restore.scenario, tick: restore.tick, camera: restore.camera, target: restore.target, object: restore.object, point: restore.point })
      setRestore(undefined)
    }
  }, [restore, scenario?.id])
  useEffect(() => {
    if (!playing || !scene) return
    const started = performance.now()
    const start = tick
    let id = 0
    const frame = (now: number) => {
      const next = Math.min(scene.duration, start + Math.floor((now - started) / 1000 * ticksPerSecond * Number(speed)))
      setTick(next)
      if (next < scene.duration) id = requestAnimationFrame(frame)
      else setPlaying(false)
    }
    id = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(id)
    // The clock starts from the current tick only when playback or speed changes.
  }, [playing, speed, scene?.duration])

  const focusAdjustment = useCallback((node: HTMLTextAreaElement | null) => {
    if (!node || !openedPin.current) return
    openedPin.current = false
    const frame = requestAnimationFrame(() => node.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  const events = [...(scenario?.events ?? [])].sort((a, b) => a.tick - b.tick || a.id.localeCompare(b.id))
  const setTime = (value: number) => { setPlaying(false); setTick(Math.min(scene?.duration ?? 0, Math.max(0, value))) }
  const stepEvent = (direction: number) => {
    const event = direction > 0 ? events.find(event => event.tick > tick) : events.findLast(event => event.tick < tick)
    setTime(event?.tick ?? (direction > 0 ? scene?.duration ?? 0 : 0))
  }
  const togglePlayback = () => {
    if (tick === scene?.duration) setTick(0)
    setPlaying(!playing)
  }
  const togglePin = () => {
    if (!pinMode) { setPlaying(false); setSheetOpen(false) }
    setPinMode(!pinMode)
  }
  // A new draft update starts with no typed waiver reasons, as the remounted panel did.
  useEffect(() => setWaiverReasons({}), [digest, rev?.draftRev])
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!scene || !scenario || approval || checklistOpen || skipShortcut(event) || event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target instanceof Element ? event.target : null
      if (event.key === 'Escape' && pinMode) {
        setPinMode(false)
        event.preventDefault()
        return
      }
      if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && target?.closest('[role="slider"], [role="tablist"]')) return
      // Space still activates a focused button, link or tab.
      if (event.key === ' ' && target?.closest('button, a, summary, [role="tab"], [role="slider"]')) return
      if (event.key === ' ') togglePlayback()
      else if (event.key === 'ArrowRight') stepEvent(1)
      else if (event.key === 'ArrowLeft') stepEvent(-1)
      else if (event.key.toLowerCase() === 'p' && !event.repeat) togglePin()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })

  const routeStatus = <div className="status"><span className="grow"/><ServiceIndicator/></div>
  if (loadError) return <>{routeStatus}<section className="route-state"><h1>Rehearsal unavailable</h1><p role="alert">{loadError}</p><Link viewTransition to="/">Return to library</Link></section></>
  if (!rev || !scene || !scenario) return <>{routeStatus}<p role="status" className="route-state">Loading rehearsal…</p></>
  if (!openDefault && !requestedScenario) {
    return <>{routeStatus}<section className="route-state"><h1>Scenario unavailable</h1><Link viewTransition to={'/revision/' + digest + '/' + scenario.id}>Open {scenario.label}</Link></section></>
  }

  const state = evaluate(scene, scenario.id, tick)
  const changeScenario = (id: string) => navigate('/revision/' + digest + '/' + id, { viewTransition: true })
  const act = async (work: () => Promise<void>) => {
    try { await work(); return true }
    catch (err) { toast.error('Action could not be completed', { description: message(err) }); return false }
  }
  const capturePin = (selection = pick, pickedView = view) => {
    setPlaying(false)
    setPinMode(false)
    setSheetOpen(true)
    openedPin.current = true
    setDraftPin({ scenario: scenario.id, tick, ...pickedView, ...selection })
    setTab('notes')
  }
  const selectTab = (value: string) => {
    if (tab === 'notes' && value !== 'notes') setDraftPin(undefined)
    setTab(value)
  }
  const saveNote = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!draftPin || savingNote) return
    setSavingNote(true)
    const form = event.currentTarget
    const fields = new FormData(form)
    void act(async () => {
      const end = fields.get('end')
      await api('revision/' + digest + '/note', {
        ...draftPin, end: end === '' ? undefined : Math.round(Number(end) * ticksPerSecond),
        text: fields.get('note'),
      })
      form.reset()
      setDraftPin(undefined)
      await refresh()
      setSheetOpen(true)
      toast.success('Feedback saved.', { description: 'The pin keeps its time, position and camera view.' })
    }).finally(() => setSavingNote(false))
  }
  const openNote = (note: Note) => {
    if (note.revision !== digest) {
      navigate('/revision/' + note.revision + '/' + note.scenario + '?note=' + note.id, { viewTransition: true })
      return
    }
    setRestore(note)
    if (scenario.id !== note.scenario) changeScenario(note.scenario)
  }
  const missing = scene.objects.filter(missingAsset)
  const draft = scene.version === 3 ? scene : undefined
  const exportable = scene.version === 3 || Boolean(scene.room)
  const finalReady = exportable && !missing.length && readyScene === scene && (!draft || Boolean(checked.trim()))
  const accepted = rev.approvals.some(item => item.kind === 'final')
  const acceptRevision = () => {
    if (!finalReady || accepting || accepted) return
    setAccepting(true)
    void act(async () => {
      await api('revision/' + digest + '/approve', { kind: 'final', ...(draft ? { review: { checked } } : {}) })
      await refresh()
      toast.success(draft ? 'Draft approved.' : 'Revision accepted.', {
        description: draft ? 'Export the placement and intent for implementation.' : 'Final approval applies to this revision.',
      })
    }).finally(() => setAccepting(false))
  }
  const copyReview = () => act(async () => {
    await navigator.clipboard.writeText(reviewPrompt(window.location.origin, digest, scenario.id, scene.title, rev.draftRev))
    toast.success('Review prompt copied.', { description: 'Paste it into a read-only review chat.' })
  })
  const copyFoundryHandoff = () => act(async () => {
    const { prompt } = await api<{ prompt: string }>('revision/' + digest + '/handoff-prompt?checklistRevision=' + rev.checklistReview?.checklistRevision)
    await navigator.clipboard.writeText(prompt)
    toast.success('Foundry handoff prompt copied.', { description: 'Paste it into Mesh Foundry to carry the selected assets forward.' })
  })
  const own = revisions.find(item => item.digest === digest)
  const project = draft?.plan && 'loomProjectId' in draft.plan ? draft.plan.loomProjectId : own?.loomProjectId
  const title = splitTitle(scene.title)
  const status = revisionStatus(scene, rev.approvals, Boolean(rev.checklistReview?.approvedAt))
  const openNotes = rev.notes.filter(note => !note.resolved)
  const timelineNotes = openNotes.filter(note => note.revision === digest && note.scenario === scenario.id)
  const currentEvent = events.findLast(event => event.tick <= tick)
  const trace = new Map(state.trace.map(entry => [entry.id, entry.result]))
  const describeEvent = (event: SceneEvent) => 'intent' in event ? event.intent
    : [...new Set([eventDetail(event), trace.get(event.id)].filter(Boolean))].join(' · ')
  const checklistItems = draft?.checklist?.items
  const checklistReview = rev.checklistReview
  const checks = rev.checklistChecks ?? {}
  const checkResults = Object.values(checks).flat()
  const exportPackage = () => void act(async () => {
    const result = await api<{ digest: string; package: unknown }>('revision/' + digest + '/export', {})
    const url = URL.createObjectURL(new Blob([JSON.stringify(result.package)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'rehearsal-' + digest.slice(0, 10) + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setExportDigest(result.digest)
  })
  const compare = (id?: string) => {
    setCompareOpen(false)
    const request = ++compareRequest.current
    if (!id) { setOld(undefined); return }
    void act(async () => {
      const compared = await api<Revision>('revision/' + id)
      if (request === compareRequest.current) setOld(compared)
    })
  }
  const home = draft ? draftOverview(draft.objects) : defaultView
  const distance = Math.hypot(...home.camera.map((axis, index) => axis - home.target[index]))
  const fixedView = (offset: Vec) => setView({
    target: home.target,
    camera: home.target.map((axis, index) => axis + distance * offset[index]) as Vec,
  })
  const footerReason = checklistReview ? checklistReview.approvedAt ? 'The selected suggestions are finalized.' : 'Review and finalize the checklist suggestions.'
    : accepted ? exportable ? 'This revision is ready to export.' : 'Publish a new revision with room data to export.'
    : !exportable ? 'Publish a new revision with room data for final approval.'
    : missing.length ? 'Required model or clip missing for ' + missing.map(object => object.label).join(', ') + '.'
    : readyScene !== scene ? 'Final approval requires a rendered scene with all mapped models and clips.'
    : draft && !checked.trim() ? 'Record what you checked to accept this draft.'
    : 'Ready for the owner to accept.'
  return <section className={'view studio' + (pinMode ? ' pinning' : '')} aria-label="Rehearsal studio">
    <div className="status">
      <Link viewTransition className="crumb" aria-label={'Back to library · ' + groupName(project)} to="/"><ArrowLeft/><span className="lab">{groupName(project)}</span></Link>
      <span className="sep"/>
      <Popover onOpenChange={open => { if (open) refreshLibrary() }}>
        <PopoverTrigger asChild><button className="picker" aria-label={'Open revision · ' + scene.title}>
          {title.number && <code>{title.number}</code>}<b>{title.title}</b><small><code>{digest.slice(0, 10)}</code></small><ChevronDown/>
        </button></PopoverTrigger>
        <PopoverContent align="start" aria-label="Open revision">
          <h2>{groupName(project)}</h2>
          {revisions.filter(item => item.loomProjectId === project && item.current).map(item =>
            <PopoverClose key={item.digest} asChild><Link viewTransition className="popover-row" to={'/revision/' + item.digest}
              aria-current={item.digest === digest ? 'page' : undefined}>{item.title}<code>{item.digest.slice(0, 10)}</code></Link></PopoverClose>)}
          <PopoverClose asChild><Link viewTransition className="popover-row" to="/">All rehearsals</Link></PopoverClose>
        </PopoverContent>
      </Popover>
      <span className="status-chip hide-s"><StatusChip status={status}/></span>
      <span className="grow"/>
      <div className="hide-s"><StudioSelect label="Scenario" value={scenario.id}
        options={scene.scenarios.map(item => ({ value: item.id, label: item.label }))} onChange={changeScenario}/></div>
      <Popover open={compareOpen} onOpenChange={open => { setCompareOpen(open); if (open) refreshLibrary() }}>
        <PopoverTrigger asChild><button className="pill" aria-label="Compare" aria-pressed={Boolean(old)}><Columns2/><span className="hide-s">Compare</span></button></PopoverTrigger>
        <PopoverContent align="end" aria-label="Compare revision">
          <h2>Compare revision</h2>
          {old && <button className="popover-row" onClick={() => compare()}>Stop comparing</button>}
          {revisions.filter(item => item.digest !== digest).map(item => <button key={item.digest} className="popover-row"
            aria-pressed={item.digest === old?.digest} onClick={() => compare(item.digest)}>{item.title}<code>{item.digest.slice(0, 10)}</code></button>)}
          {!revisions.some(item => item.digest !== digest) && <p>No other revisions are available.</p>}
        </PopoverContent>
      </Popover>
      <ServiceIndicator/>
    </div>

    <div className={'stage' + (old ? ' compare' : '')}>
      <Suspense fallback={<p role="status" className="viewport-error">Loading 3D viewport…</p>}>
        {old && <div className="vpwrap" key={old.digest}>
          <p className="vplabel glass"><History/>Earlier · <code>{old.digest.slice(0, 10)}</code></p>
          <Viewport manifest={old.scene} scenario={scenario.id} tick={Math.min(tick, old.scene.duration)} view={view}/>
        </div>}
        <div className="vpwrap current" key={digest}>
          {old && <p className="vplabel glass">Current · <code>{digest.slice(0, 10)}</code></p>}
          <Viewport manifest={scene} scenario={scenario.id} tick={tick} view={view} onView={setView}
            onReady={ready => setReadyScene(ready ? scene : undefined)} pin={pick}
            onPick={(value, pickedView) => {
              setPick(value)
              if (pinMode) capturePin(value, pickedView)
              else setTab('objects')
            }}/>
        </div>
      </Suspense>
    </div>
    <div className="vptools glass" role="group" aria-label="View controls">
      <Tooltip label="Reset view"><button aria-label="Reset view" onClick={() => setView(home)}><RotateCcw/></button></Tooltip>
      <Tooltip label="Top view"><button aria-label="Top view" onClick={() => fixedView([0, 1, .0001])}><Maximize/></button></Tooltip>
      <Tooltip label="Side view"><button aria-label="Side view" onClick={() => fixedView([1, .09, 0])}><Box/></button></Tooltip>
      <hr/>
      <Tooltip label="Pin feedback (P)"><button aria-label="Pin feedback" aria-pressed={pinMode} onClick={togglePin}><MapPin/></button></Tooltip>
    </div>
    {pinMode && <p className="pinhint glass" role="status">Click the scene where the feedback belongs · Esc to cancel</p>}
    <div className="timeline glass">
      <div className="transport" role="group" aria-label="Playback controls">
        <Tooltip side="top" label="Reset"><button aria-label="Reset" onClick={() => setTime(0)}><RotateCcw/></button></Tooltip>
        <Tooltip side="top" label={playing ? 'Pause (Space)' : 'Play (Space)'}><button className="play" aria-label={playing ? 'Pause' : 'Play'} onClick={togglePlayback}>
          {playing ? <Pause/> : <Play/>}
        </button></Tooltip>
        <Tooltip side="top" label="Next event (→)"><button aria-label="Next event" onClick={() => stepEvent(1)}><SkipForward/></button></Tooltip>
        <StudioSelect value={speed} label="Playback speed" options={['0.5', '1', '2'].map(value => ({ value, label: value + '×' }))} onChange={setSpeed}/>
      </div>
      <div className="scrub">
        <Slider.Root className="slider" value={[tick]} max={scene.duration} step={1} onValueChange={([value]) => setTime(value)}>
          <Slider.Track className="track"><Slider.Range className="range"/></Slider.Track><Slider.Thumb className="thumbk" aria-label="Playback time" aria-valuetext={time(tick)}/>
        </Slider.Root>
        {events.map(event => {
          const label = time(event.tick) + ' · ' + eventName(event)
          return <Tooltip key={event.id} side="top" label={label}><button aria-label={label}
            className={'cue' + (event.tick <= tick ? ' past' : '')} style={{ left: (event.tick / scene.duration) * 100 + '%' }}
            onClick={() => {
              setTime(event.tick)
              selectTab('events')
              if ('camera' in event && event.camera) setView({ camera: event.camera.position, target: event.camera.target })
            }}><i/></button></Tooltip>
        })}
        {timelineNotes.map(note => {
          const label = time(note.tick) + ' · ' + note.text
          return <Tooltip key={note.id} side="top" label={label}><button aria-label={label} className="cue note"
            style={{ left: (note.tick / scene.duration) * 100 + '%' }} onClick={() => setTime(note.tick)}><i/></button></Tooltip>
        })}
      </div>
      <output className="clock"><b>{time(tick)}</b> / {time(scene.duration)}</output>
      {currentEvent && <p className="now"><span className="t">{time(currentEvent.tick)}</span><b>{eventName(currentEvent)}</b>
        <span>{describeEvent(currentEvent)}</span></p>}
    </div>

    <aside className={'insp float' + (sheetOpen ? ' full' : '')} aria-label="Scene inspector">
      <button className="sheet-handle" aria-expanded={sheetOpen} aria-label={sheetOpen ? 'Collapse inspector' : 'Expand inspector'}
        onClick={() => setSheetOpen(!sheetOpen)}/>
      {checklistItems && checklistReview && <div className="insp-top"><div className="ck">
        <svg className="progress-ring" viewBox="0 0 44 44" aria-hidden="true">
          <circle cx="22" cy="22" r="18" fill="none" stroke="rgb(255 255 255 / 12%)" strokeWidth="4"/>
          <circle cx="22" cy="22" r="18" fill="none" stroke="var(--accent)" strokeWidth="4" pathLength="100" strokeLinecap="round"
            strokeDasharray="100" strokeDashoffset={100 - (checklistReview.selected.length / (checklistItems.length || 1)) * 100} transform="rotate(-90 22 22)"/>
          <text x="22" y="26" textAnchor="middle">{checklistReview.selected.length}/{checklistItems.length}</text>
        </svg>
        <b>Scene checklist <small>{checklistReview.selected.length} of {checklistItems.length} selected</small></b>
        <div className="sub">{checklistReview.approvedAt ? <span className="p"><Check/> Finalized</span> : <>
          <span className="p"><Check/> {checkResults.filter(check => check.status === 'pass').length} pass</span>
          <span className="f"><TriangleAlert/> {checkResults.filter(check => check.status === 'fail').length} outside</span>
          <span className="u"><CircleHelp/> {checkResults.filter(check => check.status === 'unchecked').length} unchecked</span>
        </>}</div>
        <Button ref={checklistTrigger} className="sm" onClick={() => setChecklistOpen(true)}>Review</Button>
      </div></div>}
      <Tabs.Root className="inspect-tabs" value={tab} onValueChange={selectTab}>
        <Tabs.List className="tabs" aria-label="Inspect">
          <span className="ind" aria-hidden="true" style={{ transform: 'translateX(' + ['events', 'objects', 'notes'].indexOf(tab) * 100 + '%)' }}/>
          <Tabs.Trigger value="events">Events</Tabs.Trigger><Tabs.Trigger value="objects">Objects</Tabs.Trigger>
          <Tabs.Trigger value="notes">Feedback{openNotes.length > 0 && <span className="badge" aria-label={openNotes.length + ' open'}>{openNotes.length}</span>}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="events" className="panes pane">
          <h3>Scenario intent</h3>
          <p className="intent"><b>{scenario.label}</b>{draft?.intent ?? 'Repeated events from the same feed merge during an active response.'}</p>
          <p className="activity">{state.activity}</p>
          {scene.version === 2 && <dl className="scene-status">
            {state.actors.map(actor => <div key={actor.id}><dt>{scene.objects.find(o => o.id === actor.id)?.label}</dt><dd>{actor.activity === 'quiet' ? scene.actors.find(a => a.id === actor.id)?.task : state.activity}</dd></div>)}
            {state.evidence.map(item => <div key={item.station}><dt>{scene.objects.find(o => o.id === item.station)?.label}</dt><dd>{item.freshness} · {item.health}</dd></div>)}
          </dl>}
          {events.length > 0 && <h3>Events</h3>}
          {!draft && !state.trace.length && <p className="muted">No events have arrived at this point.</p>}
          <ol className="evlist">{events.map(event => {
            const current = currentEvent?.id === event.id
            const future = event.tick > tick
            return <li key={event.id} className={current ? 'cur' : future ? 'future' : ''}>
              <button onClick={() => setTime(event.tick)} aria-current={current ? 'step' : undefined}>
                <span className="t">{time(event.tick)}</span>
                <span className="what">{eventName(event)}<small>{future && <span className="event-upcoming"><Clock aria-hidden="true"/>Upcoming</span>}{future && describeEvent(event) && ' · '}{describeEvent(event)}</small></span>
              </button>
              {currentEvent?.tick === event.tick && 'intent' in event && <div className="cues">
                {event.route && <Button className="sm" onClick={() => setTime(event.tick)}>Show traversal cue</Button>}
                {event.camera && <Button className="sm" onClick={() => {
                  setTime(event.tick)
                  setView({ camera: event.camera!.position, target: event.camera!.target })
                }}>View camera cue</Button>}
              </div>}
            </li>
          })}</ol>
          {draft && draft.pendingChecks.length > 0 && <><h3>Pending implementation checks</h3>
            <ul className="pending-checks">{draft.pendingChecks.map((check, index) => <li key={index}>{check}</li>)}</ul></>}
        </Tabs.Content>
        <Tabs.Content value="objects" className="panes pane"><h3>Scene objects</h3><ul className="objs">
          {scene.objects.map(object => {
            const asset = 'asset' in object ? object.asset : undefined
            const source = rev.sources.find(source => source.object === object.id)
            const clips = asset && 'clips' in asset ? Object.entries(asset.clips ?? {}) : []
            const absent = missingActivities(object)
            const selected = pick?.object === object.id
            return <li className={selected ? 'sel' : ''} key={object.id}>
              <button aria-expanded={selected} onClick={() => setPick(selected ? undefined : { object: object.id, point: [0, draft ? 0 : .6, 0] })}>
                <span className={'sw ' + object.kind}/><span className="nm">{object.label}</span><span className="dim">{objectSize(object).map(n => Number(n.toFixed(2))).join(' × ')}</span>
              </button>
              {absent.length > 0 && <p className="obj-warn">Missing clips for {absent.map(beat => activityLabels[beat]).join(', ')}.</p>}
              {selected && <div className="more">
                {'size' in object && <>
                  <p><code>{object.id}</code>{object.pieces && <> · Pieces {object.pieces.join(', ')}</>}</p>
                  <p>Position (m) <code>{object.position.join(', ')}</code><br/>Size (m) <code>{object.size.join(', ')}</code><br/>
                    Scale <code>{object.scale.join(', ')}</code><br/>Rotation (rad) <code>{object.rotation.join(', ')}</code></p>
                </>}
                {asset && <>
                  <p>Model <code>{asset.hash}</code>{source && <><br/>Mesh Foundry {source.project} / {source.asset} / {source.revision}</>}</p>
                  {'clip' in asset ? <p>Clip {asset.clip}</p> : clips.length > 0 ? <dl className="scene-status">
                    {clips.map(([beat, clip]) => <div key={beat}><dt>{activityLabels[beat as keyof typeof activityLabels]}</dt><dd>{clip}</dd></div>)}
                  </dl> : !absent.length && <p>Static model</p>}
                </>}
                <Button className="sm" onClick={() => capturePin()}><MapPin/>Pin feedback here</Button>
              </div>}
            </li>
          })}
        </ul>
          {pick && !pick.object && <div className="floor-pick"><p>Floor position · <code>{pick.point.map(value => value.toFixed(2)).join(', ')}</code></p>
            <Button onClick={() => capturePin()}><MapPin/>Pin feedback here</Button></div>}
        </Tabs.Content>
        <Tabs.Content value="notes" className="panes pane">
          {draftPin ? <form key={draftPin.scenario + '/' + draftPin.tick + '/' + (draftPin.object ?? draftPin.point?.join(','))} className="pinbox" onSubmit={saveNote}>
            <p className="ctx"><MapPin/>Pin at <code>{time(draftPin.tick)}</code>{draftPin.object ? 'on ' + (scene.objects.find(o => o.id === draftPin.object)?.label ?? draftPin.object) : draftPin.point ? 'on the floor' : ''}</p>
            <label>Adjustment<textarea ref={focusAdjustment} name="note" required maxLength={2000} rows={3}/></label>
            <label>End time in seconds (optional)<input type="number" name="end" min={draftPin.tick / ticksPerSecond} max={scene.duration / ticksPerSecond} step=".1"/></label>
            <div className="row"><span className="grow"/><Button variant="ghost" disabled={savingNote} onClick={() => setDraftPin(undefined)}>Cancel</Button><Button variant="primary" type="submit" disabled={savingNote}>Save feedback</Button></div>
          </form> : <Button onClick={() => capturePin()}><MapPin/>Pin feedback at {time(tick)}</Button>}
          <h3>Feedback</h3>
          {!rev.notes.length && <p className="muted">No feedback yet.</p>}
          <ul className="notes">{[...openNotes, ...rev.notes.filter(note => note.resolved)].map(note => <li key={note.id} className={note.resolved ? 'resolved' : ''}>
            <div className="nh"><button className="t" onClick={() => openNote(note)}>{time(note.tick)}{note.end !== undefined ? '–' + time(note.end) : ''}</button>
              <Chip tone={note.resolved ? 'good' : 'bad'}>{note.resolved ? 'Resolved' : 'Open'}</Chip></div>
            <p>{note.text}</p>
            <div className="acts"><Button variant="ghost" className="sm" onClick={() => void act(async () => {
              await api('note/' + note.id + '/decision', { resolved: !note.resolved })
              await refresh()
            })}>{note.resolved ? 'Reopen' : 'Resolve'}</Button></div>
          </li>)}</ul>
        </Tabs.Content>
      </Tabs.Root>

      <footer className="insp-foot">
        <div className="state"><StatusChip status={status}/><span>{footerReason}</span></div>
        {draft && !checklistReview && <>
          <p className="muted">Loom {draft.plan.storyboardId} / {draft.plan.sceneId}{rev.draftRev ? ' · Draft update ' + rev.draftRev : ''}</p>
          {accepted ? <details><summary>Checked by owner</summary><p>{rev.draftReview?.checked}</p></details>
            : <label>What did you check?<textarea required maxLength={2000} rows={draftFormOpen ? 3 : 1}
                onFocus={() => setDraftFormOpen(true)} value={checked} onChange={event => setChecked(event.target.value)}/></label>}
        </>}
        <div className="row">
          <CopyButton copy={copyReview} className="sm"><Copy/>Copy review prompt</CopyButton>
          {checklistReview ? checklistReview.approvedAt && <CopyButton copy={copyFoundryHandoff} className="sm">Copy Foundry handoff prompt</CopyButton>
            : <>
              {!draft && <Button className="sm" onClick={requestBlockoutApproval}>Approve blockout</Button>}
              {!accepted && <Button className="sm" variant="primary" disabled={!finalReady || accepting} onClick={acceptRevision}>
                {accepting ? 'Accepting…' : draft ? 'Accept draft' : 'Accept revision'}
              </Button>}
              {accepted && exportable && <Button className="sm" variant="primary" onClick={exportPackage}><Download/>Export</Button>}
            </>}
        </div>
        {exportDigest && <label>Confirm this digest separately with the consumer<input readOnly value={exportDigest}/></label>}
      </footer>
    </aside>

    {checklistItems && checklistReview && <Dialog open={checklistOpen} onOpenChange={setChecklistOpen}>
      <DialogContent className="checklist-dialog" aria-describedby={undefined}
        onCloseAutoFocus={event => { event.preventDefault(); checklistTrigger.current?.focus() }}>
        <ChecklistPanel key={rev.draftRev} reasons={waiverReasons} setReasons={setWaiverReasons} items={checklistItems} checks={checks} review={checklistReview}
          mode={loomMode} character={draft?.checklist?.characterSpec} save={async (action, body) => {
            await act(async () => {
              const updated = await api<ChecklistReview>('revision/' + digest + '/checklist/' + action,
                { ...body, sceneRevision: rev.draftRev, version: checklistReview.version })
              setRev(current => current?.digest === digest && current.draftRev === rev.draftRev ? { ...current, checklistReview: updated } : current)
              refreshLibrary()
              if (action === 'finalize') toast.success('Checklist finalized.', { description: updated.selected.length + ' suggestions saved for handoff.' })
            })
          }}/>
      </DialogContent>
    </Dialog>}
    <Dialog open={approval} onOpenChange={setApproval}>
      <DialogContent className="approval-dialog" onCloseAutoFocus={event => { event.preventDefault(); approvalTrigger.current?.focus() }}>
        <header className="dialog-head"><DialogTitle>Approve blockout?</DialogTitle><GlassClose/></header>
        <DialogDescription>Your approval applies to revision <code>{digest.slice(0, 10)}</code>.</DialogDescription>
        <div className="dialog-actions"><Button onClick={() => setApproval(false)}>Cancel</Button>
          <Button variant="primary" onClick={() => void act(async () => {
            setApproval(false)
            await api('revision/' + digest + '/approve', { kind: 'blockout' })
            await refresh()
            toast.success('Approval recorded.', { description: 'Blockout approval applies to this revision.' })
          })}>Confirm approval</Button>
        </div>
      </DialogContent>
    </Dialog>
  </section>
}
