import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { StudioChrome, ServiceIndicator, skipShortcut } from './StudioChrome'
import { Library } from './Library'
import { Workbench } from './Workbench'
import { api, message } from './api'
import type { LibraryRevision } from './library-data'
import '@fontsource/space-grotesk/400.css'
import '@fontsource/space-grotesk/500.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import './style.css'

function App() {
  const location = useLocation()
  const navigate = useNavigate()
  const [revisions, setRevisions] = useState<LibraryRevision[]>()
  const [error, setError] = useState('')
  const latest = useRef(0)
  const refreshLibrary = useCallback(() => {
    const request = ++latest.current
    void api<{ revisions: LibraryRevision[] }>('library').then(data => {
      if (latest.current !== request) return
      setRevisions(data.revisions)
      setError('')
    }).catch(err => { if (latest.current === request) setError(message(err)) })
  }, [])
  useEffect(refreshLibrary, [location.pathname, refreshLibrary])
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (skipShortcut(event) || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      if (location.pathname === '/') document.getElementById('library-search')?.focus()
      else navigate('/', { state: { focusSearch: true }, viewTransition: true })
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [location.pathname, navigate])
  return <StudioChrome>
    <Routes location={location} key={location.pathname.split('/').slice(0, 3).join('/')}>
      <Route path="/" element={<Library revisions={revisions} error={error}/>}/>
      <Route path="/revision/:digest/:scenario?" element={<Workbench revisions={revisions ?? []} refreshLibrary={refreshLibrary}/>}/>
      <Route path="*" element={<>
        <div className="status"><span className="grow"/><ServiceIndicator/></div>
        <section className="route-state"><h1>Page not found</h1><Link viewTransition to="/">Return to library</Link></section>
      </>}/>
    </Routes>
  </StudioChrome>
}

createRoot(document.getElementById('root')!).render(<BrowserRouter><App/></BrowserRouter>)
