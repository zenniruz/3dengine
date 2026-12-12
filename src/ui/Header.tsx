import { Bone, Brush, Clapperboard, Download, FileDown, FilePenLine, Redo2, Undo2, Upload, RotateCcw, Keyboard, Mouse, Move, ZoomIn, Orbit } from 'lucide-react'
import type { Studio } from '../useStudio'
import { counts, FPS } from '../studio/rig'
import { IconButton, Menu } from './Controls'

const modes = [['Rig', Bone], ['Weights', Brush], ['Animate', Clapperboard]] as const
export function Header({ s }: { s: Studio }) {
  return <header className="topbar" inert={!!s.previewBones || s.connecting}>
    <div className="identity">
      <div className="brand"><img src="./rigflow.svg" alt="" /><span>Rigflow</span></div>
      <span className="divider" />
      <Menu label="Project menu" className="project-name" options={[
        { name: 'Rename project', icon: FilePenLine, action: () => s.open('rename') },
        { name: 'Save as GLB', icon: FileDown, action: () => s.save('glb', 'all') },
        { name: 'Restore demo', icon: RotateCcw, action: () => s.open('reset') },
        { name: 'Keyboard shortcuts', icon: Keyboard, action: () => s.open('help') },
      ]}><span>{s.project.name}</span></Menu>
    </div>
    <nav className="modes" aria-label="Editor mode">
      {modes.map(([name, Icon], index) => <button title={`${name} (${index + 1})`} key={name} aria-pressed={s.mode === name}
        className={s.mode === name ? 'current' : ''} onClick={() => s.switchMode(name)}><Icon size={16} />{name}</button>)}
    </nav>
    <div className="file-actions">
      <div className="history">
        <IconButton icon={Undo2} size={17} disabled={!s.canUndo} label="Undo (Ctrl Z)" onClick={() => s.undo()} />
        <IconButton icon={Redo2} size={17} disabled={!s.canRedo} label="Redo (Ctrl Shift Z)" onClick={() => s.undo(true)} />
      </div>
      <span className="divider" />
      <button className="button" aria-label="Import" title="Import model" onClick={() => s.open('import')}><Upload size={16} /><span>Import</span></button>
      <button className="button primary" aria-label="Export" title="Export model" onClick={() => s.open('export')}><Download size={16} /><span>Export</span></button>
    </div>
  </header>
}
export function Footer({ s }: { s: Studio }) {
  const { parts, prop } = s.project
  const { vertices, triangles } = counts(prop ? [...parts, ...prop.parts] : parts)
  return <footer inert={!!s.previewBones || s.connecting}>
    <div className="metrics"><span className="ready"><i />{s.playing ? `Playing · ${FPS * s.speed} fps` : 'Ready'}</span>
      <span className="divider" />{s.project.bones.length} bones<span>·</span>{vertices.toLocaleString('en-US')} vertices<span>·</span>{triangles.toLocaleString('en-US')} tris</div>
    <div className="mouse-tips">{s.mode === 'Weights' ? <><Mouse /> Paint <span>Shift</span> Subtract <span>Alt</span> Sample</> : <><Orbit /> Orbit <Move /> Pan <ZoomIn /> Zoom</>}</div>
    <button onClick={() => s.open('help')}><Keyboard size={15} /> Shortcuts</button>
  </footer>
}
