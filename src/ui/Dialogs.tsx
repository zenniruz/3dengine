import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Vector3 } from 'three'
import { AlertTriangle, Box, Camera, Download, Film, Hand, LoaderCircle, PackagePlus, Plus, Spline, Trash2, UploadCloud, WandSparkles, Wind, X } from 'lucide-react'
import type { ImportKind, Studio } from '../useStudio'
import { bounds, counts, FPS, MAX_BONES, mirrorIndex, uniqueName } from '../studio/rig'
import { demoCamera } from '../studio/camera'
import { defaultHand } from '../studio/grip'
import { digits, fingerPlan } from '../studio/fingers'
import type { FingerOptions } from '../studio/fingers'
import { emptyMotion, retimeMotion } from '../studio/motion'
import { AiBodyDialog } from './AiBodyDialog'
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
function Actions({ s, text, action, danger, disabled, children }: {
  s: Studio; text: ReactNode; action: () => void; danger?: boolean; disabled?: boolean; children?: ReactNode
}) {
  return <div className="actions">{children}<span className="grow" />
    <button className="button" onClick={() => s.open(null)}>Cancel</button>
    <button className={`button ${danger ? 'danger' : 'primary'}`} disabled={disabled || !!s.busy} onClick={action}>{text}</button>
  </div>
}
function ImportDialog({ s, kind }: { s: Studio; kind: ImportKind }) {
  const input = useRef<HTMLInputElement>(null)
  const [hover, setHover] = useState(false)
  const [near, setNear] = useState(-1)
  const prop = kind === 'prop', motion = kind === 'motion'
  return <Modal s={s} title={motion ? 'Add motions' : prop ? 'Import prop' : 'Import character'}>
    {!motion && s.bone && <div className="segments import-types">
      <button aria-pressed={!prop} onClick={() => s.open('import')}>Character</button>
      <button aria-pressed={prop} onClick={() => s.open('prop')}>Held prop</button>
    </div>}
    <p>{motion ? 'Import skeletal clips by matching bone names and rest orientations. Check the result before exporting.'
      : prop ? 'Props start free. Position the object and pose the hand separately, then use Connect. Starting near a bone only sets the initial placement.'
      : 'Choose a model and its supporting files together. All processing stays in this browser.'}</p>
    {prop && <div className="inline-field">Start near<Select label="Start near" value={near} onChange={v => setNear(+v)}>
      <option value={-1}>In front of character</option>
      {s.project.bones.map((b,i) => <option key={i} value={i}>{b.name}</option>)}
    </Select></div>}
    <input hidden type="file" ref={input} aria-label={prop ? 'Prop files' : 'Model files'} multiple accept=".glb,.gltf,.bin,.fbx,.obj,.mtl,.png,.jpg,.jpeg,.webp,.bmp" onChange={e => {
      if (e.target.files?.length) s.read(Array.from(e.target.files), kind, near)
      e.target.value = ''
    }}/>
    <button className={`drop-zone ${hover ? 'hover' : ''}`} onClick={() => input.current?.click()}
      onDragOver={e => { e.preventDefault();setHover(true) }} onDragLeave={() => setHover(false)} onDrop={e => {
        e.preventDefault(); e.stopPropagation();setHover(false);s.read(Array.from(e.dataTransfer.files), kind, near)
      }}>
      <UploadCloud size={30} /><strong>Drop files here or <b>browse</b></strong><span>GLB, glTF, FBX{motion ? '' : ', OBJ'} · 100 MiB total</span>
    </button>
    {motion ? <button className="button wide" onClick={s.loadLibrary}><Film size={16}/> Add 9 studio motions</button>
      : prop ? <>
        <button className="button wide" onClick={() => s.addProp('Field camera', demoCamera(), near)}><Camera size={16}/> Try demo camera</button>
        <p className="muted">Include materials, buffers and images. The prop’s own rig and clips are ignored.{s.project.prop && ' This replaces the current prop and its keys.'}</p>
      </> : <p className="muted">Include glTF buffers and textures, or OBJ materials and images. Rigged characters keep their bone hierarchy. Save the current character before replacing it.</p>}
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
    {s.bone && !project.prop && <button className="button wide use-prop" onClick={() => s.addProp(project.name, project.parts)}>
      <PackagePlus size={16}/> {s.project.prop ? 'Replace prop instead' : 'Add as free prop instead'}</button>}
  </Modal>
}
function ExportDialog({ s }: { s: Studio }) {
  const [format, choose] = useState<Format>('glb'), [include, set] = useState<Include>('all')
  const [withProp, setWithProp] = useState(true)
  const { prop, parts } = s.project
  const { triangles } = counts(prop && withProp ? [...parts, ...prop.parts] : parts)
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
    {prop && <label className="check-row"><input type="checkbox" checked={withProp} onChange={e => setWithProp(e.target.checked)} />
      Include held prop · {prop.name}</label>}
    <p className="muted">Viewport helpers, brush history and empty animation tracks are excluded.</p>
    <Actions s={s} text={<><Download size={16} />Download {format === 'gltf' ? 'glTF' : format.toUpperCase()}</>} action={() => s.save(format, include, withProp)} />
  </Modal>
}
function NameDialog({ s }: { s: Studio }) {
  const add = s.dialog === 'add', create = s.dialog === 'newClip'
  const [useAi, setUseAi] = useState(create)
  const clip = create ? emptyMotion(s.project.clips) : s.dialog === 'clip' ? s.clip : null
  const [name, rename] = useState(add ? 'Bone' : clip ? clip.name : s.project.name)
  const [frames, duration] = useState(String(clip?.frames ?? 72))
  const [parent, set] = useState(s.selected)
  const [length, resize] = useState('')
  function submit() {
    if (!name.trim()) return s.notify('Enter a name.')
    if (add) {
      if (parent >= 0 && length && !(+length >= .0001 && +length <= 1e6)) return s.notify('Enter a length between 0.0001 and 1,000,000.')
      return s.add(name, parent, length && parent >= 0 ? +length : undefined)
    }
    if (clip) {
      const n = Math.round(+frames)
      if (!(n >= 1 && n <= 2400)) return s.notify('Duration must be between 1 and 2,400 frames.')
      const title = uniqueName(name, s.project.clips.filter(c => c !== clip).map(c => c.name))
      if (create) return s.createClip(title, n)
      s.updateClip(retimeMotion(clip, title, n))
      s.scrub(0)
    } else s.update({ ...s.project, name: name.trim() })
    s.open(null)
  }
  if (create && useAi) return <AiBodyDialog s={s} onManual={() => setUseAi(false)} />
  return <Modal s={s} title={add ? 'Add bone' : create ? 'New animation clip' : clip ? 'Clip settings' : 'Rename project'}>
    {create && <div className="segments"><button onClick={() => setUseAi(true)}>AI body</button><button aria-pressed>Manual keyframes</button></div>}
    <label className="form-label">Name<input maxLength={55} autoFocus value={name} onFocus={e => e.target.select()} onChange={e => rename(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') submit() }}/></label>
    {add && <><label className="form-label">Parent</label><Select label="New bone parent" value={parent} onChange={n => set(+n)}>
      <option value={-1}>None · Root</option>{s.project.bones.map((b,i) => <option key={i} value={i}>{b.name}</option>)}
    </Select>
      {parent >= 0 && <label className="inline-field">Length (m)<input aria-label="New bone length" type="number" min={.0001} step={.001} placeholder="Automatic" value={length} onChange={e => resize(e.target.value)} /></label>}
      <p className="muted">Use _L and _R suffixes for mirror pairs. Paint or recalculate weights after placement.</p></>}
    {clip && <><label className="form-label">Duration (frames)<input type="number" value={frames} onChange={e => duration(e.target.value)} /></label>
      <p className="muted">{create ? '24 frames = 1 second. Pose a bone at any frame to add a key.' : 'Changing duration retimes keys at 24 fps. Keys that move to the same frame are combined.'}</p></>}
    <Actions s={s} text={add ? <><Plus size={16}/> Add bone</> : 'Save'} action={submit}>
      {clip && !create && <button className="danger-link" onClick={() => s.open('discard')}><Trash2 size={15} />Delete</button>}
    </Actions>
  </Modal>
}
function FingersDialog({ s }: { s: Studio }) {
  const { bones } = s.project
  const [options, set] = useState<FingerOptions>(() => ({
    hand: defaultHand(bones, s.selected), digit: 'All', size: 100, spread: 100, paired: true, bind: true,
  }))
  const pair = mirrorIndex(bones, options.hand)
  const count = fingerPlan(bones, options).reduce((n,row) => n + row.add.length * 3, 0)
  const full = bones.length + count > MAX_BONES
  return <Modal s={s} title="Add finger chains">
    <p>Each finger adds three editable joints. Existing fingers are skipped.</p>
    <div className="finger-options">
      <div className="inline-field">Wrist<Select label="Finger parent" value={options.hand} onChange={n => set({ ...options, hand: +n })}>
        {bones.map((b,i) => <option key={i} value={i}>{b.name}</option>)}
      </Select></div>
      <div className="inline-field">Fingers<Select label="Fingers to add" value={options.digit} onChange={d => set({ ...options, digit: d as FingerOptions['digit'] })}>
        <option value="All">All five fingers</option>{digits.map(d => <option key={d}>{d}</option>)}
      </Select></div>
      <Range label="Hand size" min={40} max={180} suffix="%" value={options.size} change={size => set({ ...options, size })} />
      <Range label="Finger spread" min={40} max={180} suffix="%" value={options.spread} change={spread => set({ ...options, spread })} />
      {pair >= 0 && <Toggle label={`Also add to ${bones[pair].name}`} value={options.paired} change={() => set({ ...options, paired: !options.paired })}/>}
      <Toggle label="Bind finger weights" value={options.bind} change={() => set({ ...options, bind: !options.bind })} />
    </div>
    <p className="muted">{options.bind ? 'Transfers nearby wrist weights to the new joints. Painted vertices are preserved.' : 'Move the joints into place, then paint or recalculate weights.'}</p>
    {!count || full ? <p className="warning">{full ? `Limit: ${MAX_BONES} joints. Select fewer fingers.` : 'The selected fingers already exist.'}</p> : null}
    <Actions s={s} disabled={!count || full} action={() => s.fingers(options)}
      text={<><Hand size={15}/> {count ? `Add ${count} joints` : 'Add fingers'}</>} />
  </Modal>
}
function ChainsDialog({ s }: { s: Studio }) {
  const { chainOptions: o, setChainOptions: set, project, chainPlan } = s
  const cape = o.kind === 'Cape', full = chainPlan!.bones.length > MAX_BONES
  const count = chainPlan!.bones.length - project.bones.length
  return <section className="fit-dialog panel" role="dialog" aria-label={`${o.kind} rig`}>
    <div className="panel-head">{cape ? <Wind size={17}/> : <Spline size={17}/>} {o.kind} rig <span className="grow"/>
      <IconButton icon={X} label="Cancel rig addition" onClick={() => s.open(null)} /></div>
    <div className="scroll fit-content chain-options">
      <p>Orbit to check the orange joints. Distances are relative to character height.</p>
      <div className="inline-field">Parent<Select label="Chain parent" value={o.parent} onChange={v => set({ ...o, parent: +v })}>
        {project.bones.map((b,i) => <option key={i} value={i}>{b.name}</option>)}
      </Select></div>
      <div className="inline-field">Skin<Select label="Chain skin" value={o.skin} onChange={v => set({ ...o, skin: v as typeof o.skin })}>
        <option value="none">Bones only</option><option value="nearby">Bind nearby</option><option value="surface">Add fitted mesh</option>
      </Select></div>
      {o.skin === 'nearby' && <>
        <div className="inline-field">Mesh<Select label="Bind to mesh" value={o.part} onChange={v => set({ ...o, part: +v })}>
          <option value={-1}>All meshes</option>{project.parts.map((part,i) => <option key={i} value={i}>{part.name}</option>)}
        </Select></div>
        <Range label="Bind radius" min={1} max={16} value={o.radius} change={radius => set({ ...o, radius })} suffix="%"/>
        <p className="muted">Reweights nearby vertices except painted ones. Keep the radius clear of the body.</p>
      </>}
      {o.skin === 'surface' && <p className="muted">Adds a new weighted {o.kind.toLowerCase()} mesh. Existing weights stay intact.</p>}
      <Range label={cape ? 'Joints per strand' : 'Joints'} min={3} max={16} value={o.joints} change={joints => set({ ...o, joints })} />
      {cape && <Range label="Strands" min={2} max={7} value={o.strands} change={strands => set({ ...o, strands })}/>}
      <Range label="Length" min={8} max={140} value={o.length} change={length => set({ ...o, length })} suffix="%"/>
      {cape && <Range label="Hem width" min={8} max={120} value={o.width} change={width => set({ ...o, width })} suffix="%"/>}
      <Range label="Back offset" min={-35} max={50} value={o.back} change={back => set({ ...o, back })} suffix="%"/>
      <Range label="Height offset" min={-40} max={40} value={o.rise} change={rise => set({ ...o, rise })} suffix="%"/>
      <Range label={cape ? 'Tilt back' : 'Tilt down'} min={-90} max={90} value={o.angle} change={angle => set({ ...o, angle })} suffix="°"/>
      {!cape && <Range label="Curve" min={-180} max={180} value={o.curve} change={curve => set({ ...o, curve })} suffix="°"/>}
      {o.skin === 'none' && <p className="muted">Place joints now, paint or bind weights later.</p>}
    </div>
    <div className="panel-bottom">
      {full && <p className="warning">Limit: {MAX_BONES} joints. Reduce the count.</p>}
      <button className="button primary wide" disabled={full} onClick={s.createChains}><Plus size={16}/> Add {count} joints</button>
    </div>
  </section>
}
export function Dialogs({ s }: { s: Studio }) {
  const [preserve, setPreserve] = useState(true)
  switch(s.dialog) {
    case 'motion': case 'import': case 'prop': return <ImportDialog s={s} kind={s.dialog} />
    case 'review': return <Review s={s} />
    case 'fingers': return <FingersDialog s={s} />
    case 'chains': return <ChainsDialog s={s} />
    case 'export': return <ExportDialog s={s} />
    case 'add': case 'newClip': case 'clip': case 'rename': return <NameDialog key={s.dialog} s={s} />
    case 'hold': return <Modal s={s} title={`Fit hands throughout ${s.clip.name}?`}>
      <p>Replace arm, wrist and supported finger rotations in this clip with a two-handed hold using the current grip. Other tracks and clips stay unchanged. You can undo this edit.</p>
      <Actions s={s} text="Fit hands" action={() => s.keyHold(true)} /></Modal>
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
          {s.project.bones.length > 0 && <p className="warning"><AlertTriangle size={15} />This replaces the current rig, weights and clips.{s.project.prop && ' A prop without a matching bone will be removed.'} Undo restores them.</p>}
        </div>
        <div className="panel-bottom"><button className="button primary wide" onClick={() => s.bindRig(false)}><WandSparkles size={16} /> Generate rig</button></div>
      </section>
    </>
    case 'help': return <Modal s={s} title="Studio shortcuts">
      <p>Orbit by dragging empty space. Right-drag to pan, scroll to zoom, or click an axis to snap the view.</p>
      <div className="shortcuts">{[
        ['Rig / Weights / Animate','1 / 2 / 3'],['Select / Move / Rotate / Scale','Q / W / E / R'],['Frame / Grid / Skeleton','F / G / B'],
        ['Highlight prop / Pick joint through prop','H / Shift + click'],
        ['Extend bone / Focus selection','Shift E / .'],['Undo / Redo','Ctrl Z / Ctrl Shift Z'],['Preview / Step','Space / ← →'],['Insert key / Remove key','K / Delete'],
        ['Subtract / Sample weight','Shift / Alt + drag'],['Save all as GLB','Ctrl S'],
      ].map(([name,shortcut]) => <div key={name}>{name}<kbd>{shortcut}</kbd></div>)}</div>
      <p className="muted">In Rig, extend bones or add fingers, a tail or a cape. In Animate, drag a hand, foot or chain tip. To connect a prop, place it first. Choose Connect, tap its dot or surface, then tap a bone. Esc cancels. Select the prop and press K to animate it.</p>
    </Modal>
    case 'reset': return <Modal s={s} title="Restore the demo?">
      <p>Replace this project and undo history with the original Atlas-01 character. Export first to keep your work.</p>
      <Actions s={s} text="Restore demo" danger action={s.reset} /></Modal>
    case 'discard': return <Modal s={s} title="Delete clip?">
      <p>Remove {s.clip.name} and all of its keys?</p><Actions s={s} text="Delete clip" danger action={s.deleteClip} /></Modal>
    case 'remove': return <Modal s={s} title={`Delete ${s.bone.name}?`}>
      <p>Children will move to the parent. Weights will be reassigned and this bone’s keys removed. {s.project.prop?.bone === s.selected ? 'The attached prop will also be removed.' : 'Check your poses after deleting.'}</p>
      <Actions s={s} text="Delete bone" danger action={s.remove} /></Modal>
    default: return null
  }
}
