import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Box, ChevronUp, CircleHelp, Crosshair, Cuboid, Expand, Eye, EyeOff, Grid2X2, Highlighter, Link2, ListTree, Maximize, Minimize, Minus, MousePointer2,
  Move, Plus, Rotate3D, Scan, Scaling, SlidersHorizontal, Triangle, Redo2, Undo2, X } from 'lucide-react'
import type { Studio } from '../useStudio'
import { Viewport } from '../view/Viewport'
import type { ViewName } from '../view/overlay'
import { IconButton, Menu, Select } from './Controls'

const tools = [ ['select', MousePointer2, 'Select (Q)'], ['translate', Move, 'Move (W)'], ['rotate', Rotate3D, 'Rotate (E)'], ['scale', Scaling, 'Scale (R)'] ] as const
const views: ViewName[] = ['Perspective','Front','Back','Left','Right','Top','Bottom']
function PropBar({ s }: { s: Studio }) {
  const prop = s.project.prop!
  if (s.connecting) return <div className="link-prompt float-panel" role="group" aria-label="Connect prop">
    <span className="link-step">{s.linkPoint ? '2/2' : '1/2'}</span>
    <span aria-live="polite">{s.linkPoint ? 'Tap a bone' : 'Tap the dot or prop surface'}</span>
    {s.linkPoint ? <>
      <Select label="Connect to bone" value="" onChange={id => s.connectProp(+id)}>
        <option value="" disabled>By name…</option>
        {s.project.bones.map((b,i) => <option key={i} value={i}>{b.name}</option>)}
      </Select>
      <IconButton icon={Undo2} label="Pick another prop point" onClick={() => s.setLinkPoint(null)}/>
    </> : <button className="use-center" onClick={() => s.setLinkPoint(s.propCenter)}>Use center</button>}
    <IconButton icon={X} label="Cancel connection" title="Cancel connection (Esc)" onClick={() => s.open(null)}/>
  </div>
  return <div className="prop-chip float-panel">
    <button className="select-prop" title={`Select prop · ${prop.name}`} aria-label="Select prop" aria-pressed={s.editingProp}
      onClick={s.selectProp}><Box size={15}/><span>{prop.name}</span></button>
    <IconButton icon={Crosshair} size={15} label="Focus prop (.)" onClick={s.focusPropView} />
    <button className="highlight-prop" aria-label="Highlight prop" title="Highlight prop (H)" aria-pressed={s.display.highlight}
      disabled={!s.display.prop} onClick={() => s.toggleDisplay('highlight')}><Highlighter size={14}/><span>Highlight</span></button>
    <button className="solo-prop" aria-label="Solo prop" aria-pressed={s.soloProp} title="Isolate prop for editing" onClick={s.toggleSolo}>Solo</button>
    {prop.bone < 0 && <button className="connect-prop" title="Connect this prop to a bone" onClick={() => s.open('connect')}>
      <Link2 size={15}/>Connect</button>}
  </div>
}
export function Canvas({ s }: { s: Studio }) {
  const canvas = useRef<HTMLCanvasElement>(null), overlay = useRef<HTMLCanvasElement>(null)
  const viewport = useRef<Viewport | null>(null)
  const [view, setView] = useState<ViewName>('Perspective')
  const [failed, setFailed] = useState(false)
  const [large, setLarge] = useState(false)
  useLayoutEffect(() => {
    try { viewport.current = new Viewport(canvas.current!, overlay.current!, setView) }
    catch (e) { console.error(e); setFailed(true) }
    return () => { viewport.current?.dispose() }
  }, [])
  useLayoutEffect(() => { viewport.current?.sync(s) })
  useEffect(() => { if (s.drawer || (s.dialog && !s.connecting)) setLarge(false) }, [s.drawer, s.dialog])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input,select,textarea') || (s.dialog && !s.connecting) || e.ctrlKey || e.metaKey) return
      if (e.key.toLowerCase() === 'f') {
        if (s.soloProp) s.toggleSolo()
        viewport.current?.frame('Perspective')
      }
      if (e.key === 'Escape' && !s.connecting && !viewport.current?.cancelTransform()) setLarge(false)
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [s.dialog, s.soloProp])
  return <main className={`viewport ${large ? 'large' : ''}`} aria-label="3D character viewport">
    <canvas ref={canvas} className="render-canvas" aria-label="Interactive character" />
    <canvas ref={overlay} className="overlay-canvas" aria-hidden />
    {failed && <div className="gl-error">WebGL 2 is unavailable. Enable hardware acceleration or try another browser.</div>}
    <Menu label="Camera view" className="view-menu" options={views.map(name => ({ name, active: name === view, action: () => viewport.current?.frame(name) }))}>
      <Box size={15} />{view}</Menu>
    {s.project.prop && s.mode !== 'Weights' && !s.previewBones && <PropBar s={s} />}
    <div className="tool-strip float-panel">
      {s.mode !== 'Weights' && !s.connecting && tools.map(([name,Icon,label]) => <IconButton key={name} size={18} icon={Icon} label={label}
        disabled={!s.bone || (name === 'scale' && s.locked) || (name === 'translate' && s.pinned) || (name !== 'select' && s.mode === 'Animate' && !s.editingProp && !s.clip)}
        title={name === 'scale' && s.locked ? 'Scale is disabled while bone lengths are locked' : name === 'translate' && s.pinned ? 'Rotate this base or drag a lower joint' : label} active={s.tool === name} onClick={() => s.selectTool(name)}/>)}
      {s.mode !== 'Weights' && !s.connecting && <hr />}
      <IconButton icon={s.display.skeleton ? Eye : EyeOff} size={18} active={s.display.skeleton} label={s.display.skeleton ? 'Hide bones' : 'Show bones'} onClick={() => s.toggleDisplay('skeleton')} />
      <IconButton icon={Scan} size={18} label="Frame character (F)" onClick={() => { if (s.soloProp) s.toggleSolo(); viewport.current?.frame('Perspective') }} />
      <IconButton icon={large ? Minimize : Maximize} size={16} label={large ? 'Exit full view' : 'Maximize viewport'} onClick={() => setLarge(!large)} />
    </div>
    <div className="float-panel shading">
      <IconButton icon={Cuboid} size={16} active={!s.display.wireframe} label="Solid shading" onClick={() => { if (s.display.wireframe) s.toggleDisplay('wireframe') }} />
      <IconButton icon={Triangle} size={16} active={s.display.wireframe} disabled={s.mode === 'Weights'} label="Wireframe shading" onClick={() => { if (!s.display.wireframe) s.toggleDisplay('wireframe') }} />
      <span className="divider" />
      <IconButton icon={Grid2X2} size={16} active={s.display.grid} label="Toggle floor grid (G)" onClick={() => s.toggleDisplay('grid')} />
    </div>
    <div className="zoom float-panel"><IconButton label="Zoom out" icon={Minus} onClick={() => viewport.current?.zoom(false)} />
      <IconButton label="Zoom in" icon={Plus} onClick={() => viewport.current?.zoom(true)} /></div>
    <div className="drawer-tools float-panel" inert={s.connecting}>
      <IconButton icon={ListTree} label="Open hierarchy" onClick={() => s.setDrawer('left')} />
      <IconButton icon={SlidersHorizontal} label="Open inspector" onClick={() => s.setDrawer('right')} />
      <IconButton icon={Undo2} label="Undo" disabled={!s.canUndo} onClick={() => s.undo()} />
      <IconButton icon={Redo2} label="Redo" disabled={!s.canRedo} onClick={() => s.undo(true)} />
      <IconButton icon={CircleHelp} label="Help" onClick={() => s.open('help')} />
    </div>
    {large && <button className="exit-large button" onClick={() => setLarge(false)}><Expand size={15}/> Exit full view <ChevronUp size={14}/></button>}
  </main>
}
