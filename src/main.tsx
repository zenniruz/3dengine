import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LoaderCircle, UploadCloud } from 'lucide-react'
import '@fontsource-variable/inter/index.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import { useStudio } from './useStudio'
import { Header, Footer } from './ui/Header'
import { Hierarchy } from './ui/Hierarchy'
import { Inspector } from './ui/Inspector'
import { Canvas } from './ui/Canvas'
import { Timeline } from './ui/Timeline'
import { Dialogs } from './ui/Dialogs'
import './style.css'

function App() {
  const s = useStudio()
  const [dropping, setDropping] = useState(false)
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (s.busy || e.defaultPrevented || (e.target as HTMLElement).matches('input,select,textarea')) return
      const k = e.key.toLowerCase()
      if (s.dialog) { if (k === 'escape') s.open(null); return }
      if (e.ctrlKey || e.metaKey) {
        if (k === 'z' || k === 'y') { e.preventDefault(); s.undo(k === 'y' || e.shiftKey) }
        if (k === 's') { e.preventDefault(); s.save('glb','all') }
        return
      }
      if (e.altKey) return
      if (k === 'escape') s.setDrawer(null)
      if (k === '?') s.open('help')
      if (k === '/' && document.querySelector('#bone-search')) { e.preventDefault(); document.getElementById('bone-search')?.focus() }
      if (k === '1') s.switchMode('Rig')
      if (k === '2') s.switchMode('Weights')
      if (k === '3') s.switchMode('Animate')
      if (k === ' ' && !e.repeat) { e.preventDefault(); s.togglePlay() }
      if (k === 'arrowleft') { e.preventDefault();s.scrub(s.frame-1) }
      if (k === 'arrowright') { e.preventDefault();s.scrub(s.frame+1) }
      if (k === 'k') s.key()
      if (k === 'g') s.toggleDisplay('grid')
      if (k === 'h' && !e.repeat && s.project.prop && s.mode !== 'Weights') s.toggleDisplay('highlight')
      if (k === 'b') s.toggleDisplay('skeleton')
      if (k === 'delete' || k === 'backspace') {
        if (s.mode === 'Animate') s.key(true)
        if (s.mode === 'Rig' && s.bone) s.open('remove')
      }
      if (s.mode !== 'Weights' && s.bone) {
        if (k === 'q') s.selectTool('select')
        if (k === 'w') s.selectTool('translate')
        if (k === 'e' && !e.repeat) {
          if (e.shiftKey && s.mode === 'Rig') s.extend()
          else s.selectTool('rotate')
        }
        if (k === '.') {
          if (s.editingProp) s.focusPropView()
          else s.focusJoint()
        }
        if (k === 'r') s.selectTool('scale')
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  })
  return <div className={`app ${s.compactTimeline ? 'compact' : ''}`}
    onDragOver={e => { e.preventDefault(); if (!s.dialog && !s.busy) setDropping(true) }}
    onDragLeave={e => { if (!e.relatedTarget) setDropping(false) }} onDrop={e => {
      e.preventDefault(); setDropping(false)
      if (!s.busy && !s.dialog && e.dataTransfer.files.length) s.read(Array.from(e.dataTransfer.files))
    }}>
    <Header s={s} />
    <div className="workspace">
      <Hierarchy key={s.resetCamera} s={s} />
      <Canvas s={s} />
      <Inspector s={s} />
      {s.drawer && <button aria-label="Close panel" className="drawer-shade" onClick={() => s.setDrawer(null)} />}
    </div>
    <Timeline s={s} />
    <Footer s={s} />
    <Dialogs key={s.dialog} s={s} />
    {s.notice && !s.busy && (!s.dialog || s.previewBones || s.connecting) && <div role="status" className="toast">{s.notice}</div>}
    {s.busy && (!s.dialog || s.previewBones) && <div className="busy"><LoaderCircle size={22}/>{s.busy}</div>}
    {dropping && <div className="dropping"><UploadCloud size={28}/> Drop a character to import</div>}
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
