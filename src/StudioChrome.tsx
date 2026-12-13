import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Check, CircleHelp, Clock, LayoutGrid, Box, MessageCircle, Pencil, X, TriangleAlert } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Dialog, DialogContent, DialogTitle, DialogTrigger, GlassClose } from '@/components/ui/dialog'
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover'
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import { api } from './api'

export function splitTitle(title: string) {
  const [, number, remainder] = /^(\d+(?:\.\d+)*) — (.+)$/.exec(title) ?? []
  if (!remainder) return { title }
  const [name, slice] = remainder.split(/ · (.*)/s)
  return { number, title: name, slice }
}

export const groupName = (id?: string) => id ?? 'Other scenes'
export const isAccepted = (status: string) => /^(Checklist finalized|Approved for implementation|Legacy approval)/.test(status)

const chips = {
  good: Check, draft: Pencil, wait: Clock, bad: MessageCircle, warn: TriangleAlert, fail: X,
}

export function Chip({ children, tone }: { children: ReactNode; tone: keyof typeof chips }) {
  const Icon = chips[tone]
  return <span className={'chip ' + (tone === 'fail' ? 'bad' : tone)}><Icon aria-hidden="true"/>{children}</span>
}

export function StatusChip({ status }: { status: string }) {
  return <Chip tone={isAccepted(status) || status === 'Blockout approved' ? 'good' : status.endsWith('draft') ? 'draft' : 'wait'}>{status}</Chip>
}

export function skipShortcut(event: KeyboardEvent) {
  return event.defaultPrevented || event.isComposing ||
    (event.target instanceof Element && Boolean(event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"]'))) ||
    Boolean(document.querySelector('[role="dialog"][data-state="open"]'))
}

type Service = { port: number; pid: number; dataDir: string; revision: string; version: string; startedAt: string }

const ServiceContext = createContext<{ service?: Service; poll: number }>({ poll: 0 })

function useServiceStatus() {
  const [service, setService] = useState<Service>()
  const [poll, setPoll] = useState(0)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const status = await api<Service>('status', undefined, AbortSignal.timeout(3500))
        if (!active) return
        setService(status)
        setPoll(current => current + 1)
      } catch {
        if (active) setService(undefined)
      }
      if (active) timer = setTimeout(refresh, 5000)
    }
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [])
  return { service, poll }
}

export function ServiceIndicator() {
  const { service, poll } = useContext(ServiceContext)
  return <Popover>
    <PopoverTrigger asChild><button className="live" aria-label={'Service status: ' + (service ? 'live' : 'not live')}>
      <span key={poll} className={'dot ' + (service ? 'pulse' : 'offline')}/>{service ? 'Live' : 'Not live'}
    </button></PopoverTrigger>
    <PopoverContent align="end" aria-label="Service status">
      <h2>Rehearsal service</h2>
      <dl className="service-details">
        <dt>State</dt><dd><Chip tone={service ? 'good' : 'wait'}>{service ? 'Live' : 'Not live'}</Chip></dd>
        {service && <>
          <dt>Address</dt><dd><code>127.0.0.1:{service.port}</code></dd>
          <dt>PID</dt><dd><code>{service.pid}</code></dd>
          <dt>Code revision</dt><dd><code>{service.revision}</code></dd>
          <dt>Version</dt><dd><code>{service.version}</code></dd>
          <dt>Data directory</dt><dd><code>{service.dataDir}</code></dd>
          <dt>Started</dt><dd><code>{new Date(service.startedAt).toLocaleString()}</code></dd>
        </>}
      </dl>
    </PopoverContent>
  </Popover>
}

const phone = () => window.matchMedia('(max-width: 760px)')
const railKey = 'rehearsal.railHidden'

const SceneContext = createContext<(path: string) => void>(() => {})
export const useOpenedScene = () => useContext(SceneContext)

export function StudioChrome({ children }: { children: ReactNode }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [mobile, setMobile] = useState(() => phone().matches)
  const [desktopHidden, setDesktopHidden] = useState(() => localStorage.getItem(railKey) === 'true')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [lastScene, setLastScene] = useState('')
  const service = useServiceStatus()
  const [ready, setReady] = useState(false)
  const hidden = mobile ? !mobileOpen : desktopHidden
  const library = location.pathname === '/'
  useEffect(() => {
    const media = phone()
    const change = () => { setMobile(media.matches); setMobileOpen(false) }
    media.addEventListener('change', change)
    const frame = requestAnimationFrame(() => setReady(true))
    return () => { cancelAnimationFrame(frame); media.removeEventListener('change', change) }
  }, [])
  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])
  const toggleRail = () => {
    if (mobile) setMobileOpen(value => !value)
    else {
      localStorage.setItem(railKey, String(!desktopHidden))
      setDesktopHidden(!desktopHidden)
    }
  }
  const toggleLabel = hidden ? 'Show navigation' : 'Hide navigation'
  return <TooltipProvider delayDuration={300}>
    <div data-rail-hidden={hidden} className={ready ? 'shell' : 'shell preload'}>
      <div className="photo" aria-hidden="true"/>
      <Tooltip label={toggleLabel}><button className="mark" aria-label={toggleLabel} aria-controls="rail" aria-expanded={!hidden} onClick={toggleRail}>
        <img src="/favicon.svg" alt="" width="28" height="28"/>
      </button></Tooltip>
      <nav className="rail" id="rail" aria-label="Primary" inert={hidden}>
        <Tooltip label="Rehearsal library"><button aria-label="Rehearsal library" aria-current={library ? 'page' : undefined}
          onClick={() => { setMobileOpen(false); navigate('/', { viewTransition: true }) }}><LayoutGrid/></button></Tooltip>
        <Tooltip label="Open scene"><button aria-label="Open scene" aria-current={!library && location.pathname === lastScene ? 'page' : undefined}
          disabled={!lastScene} onClick={() => { setMobileOpen(false); navigate(lastScene, { viewTransition: true }) }}><Box/></button></Tooltip>
        <Dialog>
          <Tooltip label="How to review a rehearsal"><DialogTrigger className="end" aria-label="How to review a rehearsal"><CircleHelp/></DialogTrigger></Tooltip>
          <DialogContent className="help" aria-describedby={undefined}>
            <header className="dialog-head"><DialogTitle>Reviewing a rehearsal</DialogTitle><GlassClose/></header>
            <ol>
              <li><b>Play it through.</b> Space plays and pauses, → jumps to the next event. Drag the scene to orbit.</li>
              <li><b>Pin feedback.</b> Press P, click where it happens, and write the adjustment. The pin keeps the time and the object.</li>
              <li><b>Review the checklist.</b> Select what the scene needs. Strict scenes need a waiver reason for each selected behavior with a failed or unchecked result.</li>
              <li><b>Accept the draft.</b> For a placeholder draft, record what you checked after inspecting placement and playback, then accept it for implementation.</li>
            </ol>
          </DialogContent>
        </Dialog>
      </nav>
      <main className="canvas"><ServiceContext.Provider value={service}><SceneContext.Provider value={setLastScene}>{children}</SceneContext.Provider></ServiceContext.Provider></main>
    </div>
    <Toaster/>
  </TooltipProvider>
}
