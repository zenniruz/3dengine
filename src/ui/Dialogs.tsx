import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Vector3 } from 'three'
import { AlertTriangle, Box, Download, Film, LoaderCircle, Plus, Trash2, UploadCloud, WandSparkles, X } from 'lucide-react'
import type { Studio } from '../useStudio'
import { bounds, counts, FPS, uniqueName } from '../studio/rig'
import { emptyMotion } from '../studio/motion'
import type { Format, Include } from '../studio/export'
import { IconButton, Range, Select, Toggle } from './Controls'

function Modal({ s, title, children }: { s: Studio; title: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  return <dialog className="modal" ref={dialog} aria-label={title}
    onCancel={e => { e.preventDefault(); if (!s.busy) s.open(null) }}
    onClick={e => { if (e.target === dialog.current && !s.busy) s.open(null) }}>
    <div className="modal-inner"><div className="modal-title"><h2>{title}</h2><IconButton icon={X} label="Close" onClick={() => s.open(null)} disabled={!!s.busy} /></div>
      {children}
      {s.busy && <div className="busy"><LoaderCircle size={21}/>{s.busy}</div>}
      {s.notice && !s.busy && <div className="modal-error" role="status">{s.notice}</div>}
    </div>
  </dialog>
}
function Actions({ s, text, action, danger = false, children }: { s: Studio; text: ReactNode; action: () => void; danger?: boolean; children?: ReactNode }) {
  return <div className="actions">{children}<span className="grow" />
    <button className="button" onClick={() => s.open(null)}>Cancel</button>
    <button className={`button ${danger ? 'danger' : 'primary'}`} disabled={!!s.busy} onClick={action}>{text}</button>
  </div>
}
function ImportDialog({ s, motion = false }: { s: Studio; motion?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [hover, setHover] = useState(false)
  return <Modal s={s} title={motion ? 'Add motions' : 'Import character'}>
    <p>{motion ? 'Import skeletal clips by matching bone names and rest orientations. Check the result before exporting.' : 'Choose a model and its supporting files together. All processing stays in this browser.'}</p>
    <input hidden type="file" ref={input} aria-label="Model files" multiple accept=".glb,.gltf,.bin,.fbx,.obj,.mtl,.png,.jpg,.jpeg,.webp,.bmp" onChange={e => {
      if (e.target.files?.length) s.read(Array.from(e.target.files), motion)
      e.target.value = ''
    }}/>
    <button className={`drop-zone ${hover ? 'hover' : ''}`} onClick={() => input.current?.click()}
      onDragOver={e => { e.preventDefault();setHover(true) }} onDragLeave={() => setHover(false)} onDrop={e => {
        e.preventDefault(); e.stopPropagation();setHover(false);s.read(Array.from(e.dataTransfer.files), motion)
      }}>
      <UploadCloud size={30} /><strong>Drop files here or <b>browse</b></strong><span>GLB, glTF, FBX{motion ? '' : ', OBJ'} · 100 MiB total</span>
    </button>
    {motion ? <button className="button wide" onClick={s.loadLibrary}><Film size={16}/> Add 9 studio motions</button>
      : <p className="muted">Include glTF buffers and textures, or OBJ materials and images. Rigged characters keep their bone hierarchy. Save the current character before replacing it.</p>}
  </Modal>
}
function Review({ s }: { s: Studio }) {
  const { project, topology, notes } = s.review!
  const { triangles, vertices } = counts(project.parts)
  const size = bounds(project.parts).getSize(new Vector3())
  const [up, setUp] = useState<'Z' | 'Y'>('Y'), [yaw, setYaw] = useState(0), [height, setHeight] = useState('')
  const tall = up === 'Y' ? size.y : size.z
  return <Modal s={s} title="Review import">
    <div className="file-name"><Box size={18}/>{project.name}</div>
    <div className="review-grid">{[
      ['Vertices',vertices],['Triangles',triangles],['Bones',project.bones.length],['Clips',project.clips.length],
      ['Surface islands',topology?.islands],['Irregular edges',topology?.openEdges],
    ].map(([label,value]) => <div key={label}>{label}<strong>{value?.toLocaleString('en-US')}</strong></div>)}</div>
    {topology && (topology.islands > 1 || topology.openEdges > 0) && <p className="warning"><AlertTriangle size={16}/>Separate surfaces or open boundaries detected. Check weights near seams and accessories.</p>}
    {notes.map(note => <p className="muted" key={note}>{note}</p>)}
    {project.bones.length ? <p>Bind coordinates and scale will be kept. Animation is sampled at {FPS} fps.</p> : <>
      <label className="inline-field">Source up axis<Select label="Source up axis" value={up} onChange={v => setUp(v as 'Y' | 'Z')}><option>Y</option><option>Z</option></Select></label>
      <label className="inline-field">Rotate facing<Select label="Rotate facing" value={yaw} onChange={v => setYaw(+v)}>{[0,90,180,270].map(n => <option value={n} key={n}>{n}°</option>)}</Select></label>
      <label className="inline-field">Height (m)<input type="number" min={.01} max={1000} value={height} placeholder={tall.toFixed(3)} step={.01} onChange={e => setHeight(e.target.value)} /></label>
      <p className="muted">The working copy is centered and grounded, +Z forward. Leave height blank for original units.</p>
    </>}
    {s.unsaved && <p className="warning"><AlertTriangle size={16}/>Replacing the character discards your unsaved changes and undo history.</p>}
    <Actions s={s} text="Replace character" action={() => {
      if (height && !(+height >= .01 && +height <= 1000)) { s.notify('Use a height between 0.01 and 1,000 m.'); return }
      s.acceptImport(up, yaw, height ? +height : undefined)
    }} />
  </Modal>
}
function ExportDialog({ s }: { s: Studio }) {
  const [format, choose] = useState<Format>('glb'), [include, set] = useState<Include>('all')
  const { triangles } = counts(s.project.parts)
  return <Modal s={s} title="Export character">
    <div className="file-name"><Box size={19}/><strong>{s.project.name}.{format}</strong></div>
    <p>{triangles.toLocaleString('en-US')} triangles · {s.project.bones.length} bones · {s.project.clips.length} clips</p>
    <label className="form-label">Format</label><div className="segments formats">{(['glb','gltf','fbx'] as const).map(f =>
      <button key={f} aria-pressed={format === f} onClick={() => choose(f)}>{f === 'glb' ? 'GLB' : f === 'gltf' ? 'glTF' : 'FBX · Beta'}</button>)}</div>
    {format !== 'fbx' ? <p className="muted">{format === 'glb' ? 'Recommended. Single binary with embedded textures.' : 'JSON glTF with embedded images and buffers.'}</p> :
      <p className="warning"><AlertTriangle size={17} />Experimental Blender preset. Check facing, scale and materials in your target engine. Use GLB for the master copy.</p>}
    <label className="form-label">Animation</label>
    <Select label="Animation export" value={s.clip ? include : 'none'} onChange={v => set(v as Include)} disabled={!s.clip}>
      <option value="all">All clips ({s.project.clips.length})</option><option value="current">Current clip · {s.clip?.name}</option>
      <option value="none">No animation · rest pose</option>
    </Select>
    <p className="muted">Only the character is exported. Viewport helpers, brush history and empty animation tracks are excluded.</p>
    <Actions s={s} text={<><Download size={16} />Download {format === 'gltf' ? 'glTF' : format.toUpperCase()}</>} action={() => s.save(format, include)} />
  </Modal>
}
function NameDialog({ s }: { s: Studio }) {
  const add = s.dialog === 'add', create = s.dialog === 'newClip'
  const clip = create ? emptyMotion(s.project.clips) : s.dialog === 'clip' ? s.clip : null
  const [name, rename] = useState(add ? 'Bone' : clip ? clip.name : s.project.name)
  const [frames, duration] = useState(String(clip?.frames ?? 72))
  const [parent, set] = useState(s.selected)
  function submit() {
    if (!name.trim()) return s.notify('Enter a name.')
    if (add) return s.add(name,parent)
    if (clip) {
      const n = Math.round(+frames)
      if (!(n >= 1 && n <= 2400)) return s.notify('Duration must be between 1 and 2,400 frames.')
      const title = uniqueName(name, s.project.clips.filter(c => c !== clip).map(c => c.name))
      if (create) return s.createClip(title, n)
      const tracks = Object.fromEntries(Object.entries(clip.tracks).map(([id,keys]) => {
        const mapped = new Map(keys.map(k => {
          const frame = Math.round(k.frame*n/clip.frames)
          return [frame,{...k,frame}]
        }))
        return [id, Array.from(mapped.values())]
      }))
      s.updateClip({ name: title, frames: n, tracks })
      s.scrub(0)
    } else s.update({ ...s.project, name: name.trim() })
    s.open(null)
  }
  return <Modal s={s} title={add ? 'Add bone' : create ? 'New animation clip' : clip ? 'Clip settings' : 'Rename project'}>
    <label className="form-label">Name<input maxLength={55} autoFocus value={name} onFocus={e => e.target.select()} onChange={e => rename(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') submit() }}/></label>
    {add && <><label className="form-label">Parent</label><Select label="New bone parent" value={parent} onChange={n => set(+n)}>
      <option value={-1}>None · Root</option>{s.project.bones.map((b,i) => <option key={i} value={i}>{b.name}</option>)}
    </Select><p className="muted">Use _L and _R suffixes for mirror pairs. Paint or recalculate weights after placement.</p></>}
    {clip && <><label className="form-label">Duration (frames)<input type="number" value={frames} onChange={e => duration(e.target.value)} /></label>
      <p className="muted">{create ? '24 frames = 1 second. Pose a bone at any frame to add a key.' : 'Changing duration retimes keys at 24 fps. Keys that move to the same frame are combined.'}</p></>}
    <Actions s={s} text={add ? <><Plus size={16}/> Add bone</> : 'Save'} action={submit}>
      {clip && !create && <button className="danger-link" onClick={() => s.open('discard')}><Trash2 size={15} />Delete</button>}
    </Actions>
  </Modal>
}
export function Dialogs({ s }: { s: Studio }) {
  const [preserve, setPreserve] = useState(true)
  switch(s.dialog) {
    case 'motion': return <ImportDialog s={s} motion />
    case 'import': return <ImportDialog s={s} />
    case 'review': return <Review s={s} />
    case 'export': return <ExportDialog s={s} />
    case 'add': case 'newClip': case 'clip': case 'rename': return <NameDialog s={s} />
    case 'bind': return <Modal s={s} title="Recalculate weights">
      <p>Assign up to four nearby bones to each vertex using the current rest pose. Automatic weights replace the previous binding.</p>
      <label className="check-row"><input type="checkbox" checked={preserve} onChange={e => setPreserve(e.target.checked)} /> Preserve painted vertices</label>
      <Actions s={s} text="Calculate" action={() => s.bindRig(preserve)} /></Modal>
    case 'fit': return <>
      <section className="fit-dialog panel" role="dialog" aria-label="Auto-rig">
        <div className="panel-head"><WandSparkles size={17} /> Auto-rig <span className="grow"/><IconButton icon={X} label="Cancel auto-rig" onClick={() => s.open(null)} /></div>
        <div className="scroll fit-content">
          <h3>Humanoid template</h3>
          <p>Adjust the 21-joint template, then drag joints to pin them. Orbit to check depth. Pinned joints ignore sliders.</p>
          <div className="segments">{[45,90].map(x => <button key={x} aria-pressed={x === s.fit.spread} onClick={() => s.setFit({ ...s.fit, spread:x })}>{x === 90 ? 'T-pose' : 'A-pose'}</button>)}</div>
          <Range label="Arm spread" min={8} max={90} value={s.fit.spread} change={spread => s.setFit({ ...s.fit, spread })} suffix="°" />
          <Range label="Shoulder height" min={63} max={82} value={s.fit.shoulders} change={shoulders => s.setFit({ ...s.fit, shoulders })} suffix="%" />
          <Range label="Hip height" min={32} max={57} value={s.fit.hips} change={hips => s.setFit({ ...s.fit, hips })} suffix="%" />
          <Range label="Leg spread" min={3} max={19} value={s.fit.stance} change={stance => s.setFit({ ...s.fit, stance })} suffix="%" />
          <Toggle label="Mirror joint pins" value={s.pairPins} change={() => s.setPairPins(!s.pairPins)} />
          {s.pins.size > 0 && <button className="button wide reset-pins" onClick={s.clearPins}>Clear pins ({s.pins.size})</button>}
          {s.project.bones.length > 0 && <p className="warning"><AlertTriangle size={15} />This replaces the current rig, weights and clips. Undo restores them.</p>}
        </div>
        <div className="panel-bottom"><button className="button primary wide" onClick={() => s.bindRig(false)}><WandSparkles size={16} /> Generate rig</button></div>
      </section>
    </>
    case 'help': return <Modal s={s} title="Studio shortcuts">
      <p>Orbit by dragging empty space. Right-drag to pan, scroll to zoom, or click an axis to snap the view.</p>
      <div className="shortcuts">{[
        ['Rig / Weights / Animate','1 / 2 / 3'],['Select / Move / Rotate / Scale','Q / W / E / R'],['Frame / Grid / Skeleton','F / G / B'],
        ['Undo / Redo','Ctrl Z / Ctrl Shift Z'],['Preview / Step','Space / ← →'],['Insert key / Remove key','K / Delete'],
        ['Subtract / Sample weight','Shift / Alt + drag'],['Save all as GLB','Ctrl S'],
      ].map(([name,shortcut]) => <div key={name}>{name}<kbd>{shortcut}</kbd></div>)}</div>
      <p className="muted">Edit rest joints in Rig mode. Animate mode keys transforms automatically. Drag diamonds to retime. Work is held in this tab until you export.</p>
    </Modal>
    case 'reset': return <Modal s={s} title="Restore the demo?">
      <p>Replace this project and undo history with the original Atlas-01 character. Export first to keep your work.</p>
      <Actions s={s} text="Restore demo" danger action={s.reset} /></Modal>
    case 'discard': return <Modal s={s} title="Delete clip?">
      <p>Remove {s.clip.name} and all of its keys?</p><Actions s={s} text="Delete clip" danger action={s.deleteClip} /></Modal>
    case 'remove': return <Modal s={s} title={`Delete ${s.bone.name}?`}>
      <p>Children will move to the parent. Weights will be reassigned and this bone’s keys removed. Check your poses after deleting.</p>
      <Actions s={s} text="Delete bone" danger action={s.remove} /></Modal>
    default: return null
  }
}
