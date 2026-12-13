import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronRight, Layers, MessageCircle, Search } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { groupName, isAccepted, ServiceIndicator, splitTitle, StatusChip } from './StudioChrome'
import type { LibraryRevision, PreviewObject } from './library-data'

const filters = [
  { label: 'All', match: () => true },
  { label: 'Needs review', match: (rev: LibraryRevision) => !isAccepted(rev.status) },
  { label: 'Feedback open', match: (rev: LibraryRevision) => rev.openNotes > 0 },
  { label: 'Accepted', match: (rev: LibraryRevision) => isAccepted(rev.status) },
]

function Preview({ objects: source }: { objects: PreviewObject[] }) {
  // The frame is wide, so lay the scene's long axis across it.
  const spanX = Math.max(0, ...source.map(o => Math.abs(o.x))), spanZ = Math.max(0, ...source.map(o => Math.abs(o.z)))
  const objects = spanZ > spanX ? source.map(o => ({ ...o, x: o.z, z: -o.x, width: o.depth, depth: o.width })) : source
  const left = Math.min(-1, ...objects.map(o => o.x - o.width / 2))
  const top = Math.min(-1, ...objects.map(o => o.z - o.depth / 2))
  const width = Math.max(1, ...objects.map(o => o.x + o.width / 2)) - left
  const height = Math.max(1, ...objects.map(o => o.z + o.depth / 2)) - top
  const pad = Math.max(width, height) * .24
  // Keep small props readable when they sit far apart in a large space.
  const least = Math.max(width, height) * .07
  return <svg aria-hidden="true" viewBox={[left - pad, top - pad, width + pad * 2, height + pad * 2].join(' ')}>
    {objects.map(({ id, kind, x, z, width, depth }) => {
      const w = Math.max(width, least), d = Math.max(depth, least)
      return <rect key={id} className={'preview-object ' + kind}
        x={x - w / 2} y={z - d / 2} width={w} height={d} rx={Math.min(w, d) * .14}
        vectorEffect="non-scaling-stroke"/>
    })}
  </svg>
}

function Card({ rev }: { rev: LibraryRevision }) {
  const title = splitTitle(rev.title)
  return <Link viewTransition className="card glass" to={'/revision/' + rev.digest}>
    <div className="thumb">
      <Preview objects={rev.objects}/>
      {title.number && <span className="no">{title.number}</span>}
      <StatusChip status={rev.status}/>
    </div>
    <div className="body">
      <h3>{title.title}</h3>
      {title.slice && <p className="slice">{title.slice}</p>}
      <p className="meta"><code>{rev.digest.slice(0, 10)}</code>
        {rev.openNotes > 0 && <span className="nopen"><MessageCircle aria-hidden="true"/>{rev.openNotes} open</span>}
        <ArrowRight className="go" aria-hidden="true"/>
      </p>
    </div>
  </Link>
}

export function Library({ revisions, error }: { revisions?: LibraryRevision[]; error: string }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const { state } = useLocation()
  useEffect(() => { if (state?.focusSearch) input.current?.focus() }, [state])
  const all = revisions ?? []
  const matches = all.filter(rev => rev.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const shown = matches.filter(filters[filter].match)
  const groups = Map.groupBy(shown.filter(rev => rev.current), rev => rev.loomProjectId)
  const earlier = shown.filter(rev => !rev.current)
  return <>
    <div className="status"><span className="library-status"><Layers aria-hidden="true"/> Rehearsal library</span><span className="grow"/><ServiceIndicator/></div>
    <section className="view lib" aria-label="Rehearsal library">
      <div className="lib-inner">
        <header className="lib-head">
          <div><h1>Rehearsals</h1><p>Play a scene through, pin feedback where it happens, then finalize its checklist and accept the draft.</p></div>
          <span className="grow"/>
          <label className="search glass"><Search aria-hidden="true"/><input ref={input} type="search" id="library-search" aria-label="Search scenes or slices"
            placeholder="Search scenes or slices" value={query} onChange={event => setQuery(event.target.value)}/><kbd>{/Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd></label>
        </header>
        <div className="filters" role="group" aria-label="Filter by state">
          {filters.map(({ label, match }, index) => <button key={label} aria-pressed={filter === index} onClick={() => setFilter(index)}>
            {label} <span className="n">{matches.filter(match).length}</span>
          </button>)}
        </div>
        {error && <p className="empty glass" role="alert">{error}</p>}
        {!revisions && !error && <p className="empty glass" role="status">Loading rehearsals…</p>}
        {revisions && !all.length && <p className="empty glass">Publish a revision with the author CLI to open it here.</p>}
        {all.length > 0 && !shown.length && <p className="empty glass">{query.trim() ? <>No scenes match “{query.trim()}”.</> : 'No scenes match this filter.'}</p>}
        {Array.from(groups, ([id, entries]) => <section className="group" key={id ?? ''}>
          <header className="group-head"><h2>{groupName(id)}</h2><small>{entries.length} {entries.length === 1 ? 'scene' : 'scenes'}</small><span className="bar"/></header>
          <div className="grid">{entries.map(rev => <Card key={rev.digest} rev={rev}/>)}</div>
        </section>)}
        {earlier.length > 0 && <details className="earlier">
          <summary><ChevronRight aria-hidden="true"/>Earlier revisions <code>{earlier.length}</code></summary>
          <div className="grid">{earlier.map(rev => <Card key={rev.digest} rev={rev}/>)}</div>
        </details>}
      </div>
    </section>
  </>
}
