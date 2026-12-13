import { useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { Bone, Box, Check, Crosshair, DiamondPlus, Download, Eye, EyeOff, FileUp, ImagePlus, Hand, Link2, Link2Off, Minus, PackagePlus, Pencil, Plus, RotateCcw, SlidersHorizontal, Trash2, WandSparkles, X } from 'lucide-react'
import type { Studio } from '../useStudio'
import { canParent, degrees, mirrorIndex, origin, role, rotation, unpack, worldMatrices } from '../studio/rig'
import type { Point } from '../studio/rig'
import { isHoldClip } from '../studio/motion'
import { limb } from '../studio/pose'
import { boneLength } from '../studio/edit'
import { influence } from '../studio/skin'
import { Field, IconButton, Range, Section, Select, Toggle } from './Controls'

function Name({ s }: { s: Studio }) {
  const [rename, set] = useState(false)
  return <div className="joint-title">
    <div className="joint-icon"><Bone size={17} /></div>
    {rename ? <input aria-label="Bone name" autoFocus defaultValue={s.bone.name} onFocus={e => e.target.select()}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') set(false) }}
      onBlur={e => { s.renameBone(e.target.value); set(false) }} /> :
      <button title="Rename bone" className="bone-name" onClick={() => set(true)}>{s.bone.name}</button>}
    <IconButton size={14} label={rename ? 'Apply bone name' : 'Edit bone name'} icon={rename ? Check : Pencil} onMouseDown={e => e.preventDefault()} onClick={() => {
      if (rename) (document.activeElement as HTMLElement)?.blur()
      else set(true)
    }} />
    <span className="grow" />
    {s.mode === 'Rig' && <IconButton className="destructive" label="Delete bone" icon={Trash2} size={15} onClick={() => s.open('remove')} />}
  </div>
}
function RigTools({ s }: { s: Studio }) {
  const { selected, project: { bones, skins } } = s
  const length = boneLength(bones, selected)
  const hand = /^hand(_[lr])?$/.test(role(s.bone.name))
  const weighted = useMemo(() => skins.some(skin => {
    for (let i = 0; i < skin.joints.length; i++) if (skin.joints[i] === selected && skin.weights[i] > 0) return true
    return false
  }), [skins, selected])
  return <div className="rig-tools">
    <div className="rig-buttons">
      <button className="button accent-outline" onClick={s.extend} title="Add a child in this direction (Shift + E)"><Plus size={15}/> Extend bone</button>
      {hand && <button className="button" onClick={() => s.open('fingers')} title="Add finger chains" aria-label="Add fingers"><Hand size={14}/> Fingers</button>}
      <IconButton icon={Crosshair} label="Focus joint (.)" onClick={s.focusJoint} />
    </div>
    {s.bone.parent >= 0 && <div className="inline-field bone-length" title="Length of the link from the parent to this joint, in meters">
      Length <small>m</small><span className="grow" />
      <IconButton icon={Minus} size={14} label="Shorten bone" onClick={() => s.resizeBone(length * .8)} disabled={!length} />
      <Field label="Bone length" value={length} onCommit={s.resizeBone} min={.0001} step={.001} decimals={4} />
      <IconButton icon={Plus} size={14} label="Lengthen bone" onClick={() => s.resizeBone(length ? length * 1.25 : .01)} />
    </div>}
    {!weighted && <div className="unbound">No weights yet. <button onClick={() => s.switchMode('Weights')}>Paint</button> or <button onClick={() => s.open('bind')}>Auto-weights</button></div>}
  </div>
}
function ChainControls({ s }: { s: Studio }) {
  const { arc, bone } = s, cape = bone.chain!.kind === 'Cape'
  const disabled = s.playing || !s.clip || !arc?.enabled
  return <Section title={`${bone.chain!.kind} pose`}>
    <Toggle label={cape ? 'Link cape strands' : 'Link tail joints'} value={s.linkChains} change={() => s.setLinkChains(!s.linkChains)} />
    {arc && <>
      {(['bend', 'sway'] as const).map(control => {
        const label = control === 'bend' ? 'Bend' : 'Sway'
        const commit = (v: number) => s.commitPose(arc.adjust(control, v), 'rotation')
        return <div className="inline-field arc-edit" key={control}>{label} <small>°</small><span className="grow" />
          <IconButton icon={Minus} label={`Decrease ${control}`} size={14} disabled={disabled} onClick={() => commit(arc[control] - 15)} />
          <Field label={label} value={arc[control]} onCommit={commit} step={5} decimals={1} min={-360} max={360} disabled={disabled} />
          <IconButton icon={Plus} label={`Increase ${control}`} size={14} disabled={disabled} onClick={() => commit(arc[control] + 15)} />
        </div>
      })}
      <p className="muted">Drag a tip to bend {cape ? 'all strands' : 'the tail'}. Press K to key the whole {cape ? 'cape' : 'chain'}.</p>
    </>}
  </Section>
}
function Transforms({ s }: { s: Studio }) {
  const [linked, set] = useState(true)
  const prop = s.editingProp, animate = s.mode === 'Animate' && !prop
  const local = prop ? s.grip! : s.pose[s.selected]
  const keyed = prop && s.mode === 'Animate' && !!s.clip?.propKeys?.length
  const editing = !s.playing && (!animate || !!s.clip)
  const target = s.locked && s.bone.parent >= 0 ? unpack(worldMatrices(s.project.bones, s.pose)[s.selected]).position : null
  const chain = target && limb(s.project.bones, s.selected)
  function poseHint() {
    if (!s.locked) return s.bone.chain ? 'Lock bone lengths to use Bend and Sway.' : 'Free transforms can stretch the mesh.'
    if (chain) return 'Drag to bend the limb and key all three joints.'
    if (s.pinned) return 'This base stays anchored. Rotate it or drag a lower joint.'
    if (s.arc) return 'Rotate a joint for a local correction. Turn linking off for individual keys.'
    if (target) return `Move rotates ${s.project.bones[s.bone.parent].name}. Rotate turns the selected joint.`
    return 'Move the root freely. Drag a hand or foot to bend the limb.'
  }
  function reset() {
    if (animate) s.resetPose()
    else if (prop) s.transform(keyed ? s.project.prop!.grip : origin())
    else s.transform({ ...origin(), position: local.position })
  }
  return <Section title={prop ? 'Grip transform' : animate ? 'Pose transform' : 'Transform'} action={
    <IconButton icon={RotateCcw} size={14} disabled={!editing} label={keyed ? 'Key shared grip' : prop ? 'Reset grip' : animate ? 'Key rest pose' : 'Reset rotation and scale'}
      onClick={reset} />
  }>
    {prop && <div className="segments prop-tools">
      {([['translate', 'Move', 'W'], ['rotate', 'Rotate', 'E'], ['scale', 'Scale', 'R']] as const).map(([tool, label, shortcut]) =>
        <button key={tool} title={`${label} prop (${shortcut})`} aria-pressed={s.tool === tool} onClick={() => s.selectTool(tool)}>{label}</button>)}
    </div>}
    {animate && <Toggle label="Lock bone lengths" value={s.locked} change={s.toggleLock} />}
    {(['position', 'rotation', 'scale'] as const).map(type => {
      if ((s.locked && type === 'scale') || (s.pinned && type === 'position')) return null
      const moving = type === 'position' && target
      const value = moving || (type === 'rotation' ? degrees(local.rotation) : local[type])
      const name = moving ? 'Target' : type === 'position' && prop ? 'Offset' : type[0].toUpperCase() + type.slice(1)
      const commit = (i: number, n: number) => {
        const next: Point = [...value]
        next[i] = n
        if (moving) { s.commitPose(s.targetPose(s.selected, next)); return }
        if (type === 'scale' && linked) for (let j = 0; j < 3; j++) next[j] = n * value[j] / value[i]
        s.transform({ ...local, [type]: type === 'rotation' ? rotation(next) : next }, type)
      }
      return <div key={type} className="transform-row"><div className="label-row">{name}
        {type === 'scale' ? <IconButton size={14} icon={linked ? Link2 : Link2Off} label={linked ? 'Unlink scale axes' : 'Link scale axes'} onClick={() => set(!linked)} />
          : <small>{moving ? 'world · m' : type === 'position' ? 'm' : '°'}</small>}
        </div><div className="xyz">{['X','Y','Z'].map((axis,i) => <label key={axis} className={`axis ${axis}`}>
          <span>{axis}</span><Field disabled={!editing} label={`${prop ? 'Grip ' + name.toLowerCase() : name} ${axis}`} value={value[i]} onCommit={n => commit(i, n)}
            step={type === 'rotation' ? 1 : .01} decimals={type === 'position' ? 3 : type === 'rotation' ? 1 : 2} min={type === 'scale' ? .01 : -1e6} />
        </label>)}</div></div>
    })}
    {animate && <>
      <p className="muted">{poseHint()}</p>
      {s.clip && <>
        <Toggle label="Pose over motion" value={!!s.clip.poseMode} disabled={!editing} change={() => s.updateClip({ ...s.clip, poseMode: !s.clip.poseMode })} />
        <p className="muted">{s.clip.poseMode ? 'Your first key holds the pose. Add another to blend between poses.' : 'Edit the visible keys directly.'}</p>
      </>}
      <button className="button wide accent-outline" disabled={!editing} onClick={() => s.key()}><DiamondPlus size={15}/> Add keyframe</button>
      {s.canRestore && <button className="button wide" disabled={!editing} onClick={s.restoreMotion}>
        <RotateCcw size={14}/> Restore {chain ? 'limb' : s.arc ? 'chain' : 'bone'} motion</button>}
    </>}
  </Section>
}
function PropInspector({ s }: { s: Studio }) {
  const prop = s.project.prop!, parent = s.project.bones[prop.bone]
  const keyed = s.mode === 'Animate' && !!s.clip?.propKeys?.length
  const aim = s.project.clips.findIndex(c => c.name === 'Aim')
  return <>
    <div className="joint-title">
      <div className="joint-icon"><Box size={17} /></div>
      <strong className="bone-name" title={prop.name}>{prop.name}</strong><span className="grow" />
      <IconButton label={s.display.prop ? 'Hide prop' : 'Show prop'} icon={s.display.prop ? Eye : EyeOff} onClick={() => s.toggleDisplay('prop')} />
      <IconButton label="Replace prop" icon={FileUp} onClick={() => s.open('prop')} />
      <IconButton className="destructive" label="Remove prop" icon={Trash2} size={15} onClick={s.removeProp} />
    </div>
    <div className="attachment">
      <div className="inline-field mount">
        <span title={parent ? `Connected to ${parent.name}` : 'Not connected to a bone'}>{parent?.name ?? 'Free in scene'}</span>
        {parent ? <button className="button" onClick={() => s.connectProp(-1)} title="Disconnect at the current placement">
          <Link2Off size={15}/>Disconnect</button> :
          <button className="button accent-outline" aria-label="Connect prop" onClick={() => s.open('connect')}>
            <Link2 size={15}/>Connect</button>}
      </div>
      {s.clip && <Toggle label="Show prop in this animation" value={s.clip.propEnabled !== false} disabled={s.playing}
        change={() => s.updateClip({ ...s.clip, propEnabled: s.clip.propEnabled === false ? undefined : false })} />}
      <div className="grip-buttons">
        {s.clip ? <button className="button accent-outline" disabled={s.playing} onClick={() => s.key()} title="Insert prop key at the current frame (K)">
          <DiamondPlus size={15}/>Key prop</button> : <button className="button accent-outline" onClick={s.addClip}><Plus size={15}/>Create clip</button>}
        {keyed && <button className="button" disabled={s.playing} title="Use the shared grip again in this clip" onClick={() => s.updateClip({ ...s.clip, propKeys: undefined })}>Clear keys</button>}
      </div>
      <p className="muted">{keyed ? `Auto-key on · ${s.clip.name}. Move to another frame and adjust the prop.`
        : s.clip ? 'Shared grip. Key it once to animate this prop in the current clip.' : 'Shared grip. Add a clip to animate this prop.'}</p>
    </div>
    <Transforms s={s} />
    {prop.bone >= 0 && <div className="grip-actions">
      <div className="grip-buttons">
        {s.clip && isHoldClip(s.clip.name) ? <button className="button" title="Fit both hands to this grip throughout the current clip" onClick={() => s.open('hold')}>Fit clip</button>
          : aim >= 0 && <button className="button" onClick={() => s.selectClip(aim)}>View Aim</button>}
        <button className="button accent-outline" title="Key both arms in a two-handed pose at this frame" disabled={!s.clip || s.playing} onClick={() => s.keyHold()}>
          <DiamondPlus size={15}/>Key hold pose</button>
      </div>
    </div>}
  </>
}
function Weights({ s }: { s: Studio }) {
  const { picked, brush } = s
  const target = picked ? s.project.skins[picked.part] : undefined
  return <>
    <Section title="Weight brush">
      <div className="segments">{(['Add', 'Subtract', 'Smooth'] as const).map(m =>
        <button key={m} aria-pressed={brush.mode === m} onClick={() => s.setBrush({ ...brush, mode: m })}>{m}</button>)}</div>
      <Range label="Radius" min={6} max={120} value={brush.radius} suffix=" px" change={radius => s.setBrush({ ...brush, radius })} />
      <Range label="Strength" min={1} max={100} value={Math.round(brush.strength * 100)} suffix="%" change={v => s.setBrush({ ...brush, strength: v / 100 })} />
      <Toggle label="Mirror brush" value={brush.mirror} change={() => s.setBrush({ ...brush, mirror: !brush.mirror })} />
      <div className="spectrum"/><div className="label-row"><small>0% influence</small><small>100%</small></div>
    </Section>
    <Section title="Vertex weights">
      {picked && target ? <>
        <label className="inline-field">Vertex {picked.vertex}<span className="grow" /><Field min={0} max={100} decimals={1} value={influence(target, picked.vertex, s.selected)*100}
          onCommit={n => s.changeWeight(n / 100)} label="Selected bone weight" step={1} disabled={s.project.bones.length === 1} />%</label>
        {Array.from({length:4},(_,i) => {
          const k = picked.vertex*4+i, n = target.weights[k]
          if (!n) return null
          const id = target.joints[k]
          return <button key={i} className="influence-row" onClick={() => s.select(id)}>
            <Bone size={13} /> {s.project.bones[id].name} <span className="grow" />{(100*n).toFixed(1)}%</button>
        })}
      </> : <p className="muted">Paint on the mesh, or Alt-click to sample a vertex. Weights normalize automatically.</p>}
      <button className="button wide" onClick={() => s.open('bind')}><WandSparkles size={15} /> Auto-weights</button>
    </Section>
  </>
}
function ImageProjection({ s }: { s: Studio }) {
  type View = 'front' | 'back'
  const [sources, setSources] = useState<Partial<Record<View, string>>>({})
  const [target, setTarget] = useState('')
  const [scale, setScale] = useState(1)
  const [x, setX] = useState(0)
  const [y, setY] = useState(0)
  const [resolution, setResolution] = useState(1024)
  const [sharpness, setSharpness] = useState(.7)
  const [frontFlip, setFrontFlip] = useState(false)
  const [frontAlign, setFrontAlign] = useState<[number, number, number, number]>([0, 1, 0, 1])
  const [backAlign, setBackAlign] = useState<[number, number, number, number]>([0, 1, 0, 1])
  const [brushMode, setBrushMode] = useState<'highlight' | 'shine'>('highlight')
  const [brushRadius, setBrushRadius] = useState(24)
  const [painting, setPainting] = useState(false)
  const alignStart = useRef<[number, number] | null>(null)
  function configureTextureBrush(active = painting, action?: 'undo') {
    window.dispatchEvent(new CustomEvent('rigflow-texture-paint', { detail: { target, mode: brushMode, radius: brushRadius, active, action } }))
  }
  const alignBox = useRef<HTMLDivElement>(null)
  const views: [View, string][] = [['front','Front image'], ['back','Back image (optional)']]
  async function fitBox(source: string): Promise<[number, number, number, number]> {
    const image = new Image(); image.src = source; await image.decode()
    const width = 200, height = Math.max(1, Math.round(width * image.height / image.width))
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height
    const context = canvas.getContext('2d',{willReadFrequently:true})!; context.drawImage(image,0,0,width,height)
    const data = context.getImageData(0,0,width,height).data
    let r=0,g=0,b=0,n=0
    for(let i=0;i<width;i++) for(const row of [0,1,height-2,height-1]) {
      const k=(Math.max(0,row)*width+i)*4; r+=data[k];g+=data[k+1];b+=data[k+2];n++
    }
    r/=n;g/=n;b/=n
    const columns=new Uint16Array(width), rows=new Uint16Array(height)
    for(let row=1;row<height-1;row++) for(let col=1;col<width-1;col++) {
      const k=(row*width+col)*4
      const diff=Math.abs(data[k]-r)+Math.abs(data[k+1]-g)+Math.abs(data[k+2]-b)
      const gx=Math.abs(data[k+4]-data[k-4])+Math.abs(data[k+5]-data[k-3])
      const gy=Math.abs(data[k+width*4]-data[k-width*4])+Math.abs(data[k+width*4+1]-data[k-width*4+1])
      if(diff>45||gx+gy>40){columns[col]++;rows[row]++}
    }
    const extent=(counts:Uint16Array):[number,number]=>{
      let lo=0,hi=counts.length-1;while(lo<hi&&counts[lo]<3)lo++;while(hi>lo&&counts[hi]<3)hi--
      return [lo/counts.length,(hi+1)/counts.length]
    }
    const [left,right]=extent(columns),[top,bottom]=extent(rows)
    if(right-left<.3||bottom-top<.3)return [0,1,0,1]
    const pad=.004
    return [Math.max(0,left-pad),Math.min(1,right+pad),Math.max(0,top-pad),Math.min(1,bottom+pad)]
  }
  function upload(view: View, file?: File) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = async () => {
      const data = String(reader.result ?? ''), fit = await fitBox(data)
      const next = { ...sources, [view]: data }
      setSources(next)
      const bounds = { front: view === 'front' ? fit : frontAlign, back: view === 'back' ? fit : backAlign }
      if (view === 'front') setFrontAlign(fit); else setBackAlign(fit)
      if (target) void applyTo(target, next, bounds)
    }
    reader.readAsDataURL(file)
  }
  const hasImage = Object.values(sources).some(Boolean)
  async function applyTo(destination = target, sourceSet = sources, bounds = {front:frontAlign,back:backAlign}) {
    if (destination) await s.projectImage(destination, sourceSet, scale, x, y, resolution, sharpness, frontFlip, bounds.front, bounds.back)
  }
  function alignPoint(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    return [Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height))] as [number, number]
  }
  return <Section title="Image texturing">
    <p className="muted">Upload a front image; Auto-fit detects the subject bounds and maps the photo to the model. A back image is optional and fitted the same way. Auto-fit aligns the subject without modifying the photo; drag the alignment box if needed.</p>
    <div className="projection-uploads">{views.map(([view, label]) => <label key={view} className="button" style={{ cursor: 'pointer' }}>
      <FileUp size={14}/>{label}{sources[view] ? ' ✓' : ''}
      <input aria-label={`Upload ${label} image`} type="file" accept="image/*" hidden onChange={event => upload(view, event.currentTarget.files?.[0])}/>
    </label>)}</div>
    {hasImage && <>
      {sources.front && <>
        <div className="texture-align-hint">Auto-fit maps the photo’s detected subject bounds onto the model without cropping or changing the uploaded file. Drag this box to adjust alignment.</div>
        <div ref={alignBox} className="texture-align-box" onPointerDown={event => {
          const point = alignPoint(event); alignStart.current = point
          event.currentTarget.setPointerCapture(event.pointerId); setFrontAlign([point[0], point[0], point[1], point[1]])
        }} onPointerMove={event => {
          if (!alignStart.current) return
          const point = alignPoint(event), start = alignStart.current
          setFrontAlign([Math.min(start[0], point[0]), Math.max(start[0], point[0]), Math.min(start[1], point[1]), Math.max(start[1], point[1])])
        }} onPointerUp={() => { alignStart.current = null }} onPointerCancel={() => { alignStart.current = null }}>
          <img src={sources.front} alt="Front photo alignment preview" draggable={false}/>
          <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"><rect x={frontAlign[0]*1000} y={frontAlign[2]*1000} width={(frontAlign[1]-frontAlign[0])*1000} height={(frontAlign[3]-frontAlign[2])*1000}/></svg>
        </div>
        <button className="button" onClick={async () => {
          if (!sources.front) return
          const fitted = await fitBox(sources.front); setFrontAlign(fitted)
          await applyTo(target,sources,{front:fitted,back:backAlign})
        }}>Auto-align photo</button>
      </>}
      <div className="texture-image-status">
        <span>{Object.keys(sources).filter(key => sources[key as View]).length} image{Object.keys(sources).filter(key => sources[key as View]).length === 1 ? '' : 's'} loaded · one front image is enough</span>
      </div>
      <div className="inline-field">Target mesh<Select label="Target mesh" value={target} onChange={value => {
        const chosen = String(value); setTarget(chosen)
        if (chosen && hasImage) void applyTo(chosen)
      }}>
        <option value="">Choose a specific mesh…</option>
        <optgroup label="Character">{s.project.parts.map((item, index) => <option key={`mesh:${index}`} value={`mesh:${index}`}>{item.name}</option>)}</optgroup>
        {s.project.prop && <optgroup label="Held prop">{s.project.prop.parts.map((item, index) => <option key={`prop:${index}`} value={`prop:${index}`}>{item.name}</option>)}</optgroup>}
      </Select></div>
      <div className="inline-field">Scale <Field label="Projection scale" value={scale} min={.1} max={10} step={.1} decimals={1} onCommit={setScale}/></div>
      <div className="inline-field">Horizontal offset <Field label="Horizontal projection offset" value={x} min={-1} max={1} step={.02} decimals={2} onCommit={setX}/></div>
      <div className="inline-field">Vertical offset <Field label="Vertical projection offset" value={y} min={-1} max={1} step={.02} decimals={2} onCommit={setY}/></div>
      <Toggle label="Model front faces −Z" value={frontFlip} change={() => setFrontFlip(!frontFlip)} />
      <div className="inline-field">Atlas size<Select label="Atlas resolution" value={resolution} onChange={value => setResolution(Number(value))}>
        <option value={1024}>3072 × 2048 · Standard</option><option value={2048}>6144 × 4096 · High detail</option>
      </Select></div>
      <Range label="Detail sharpening" value={sharpness} min={0} max={2} change={setSharpness}/>
      <Section title="3D touch-up brush">
        <p className="muted">Paint directly on the chosen mesh in the viewport. Highlight marks areas pink; Shine brightens the mapped pixels. Painting is limited to the selected target mesh.</p>
        <div className="segments">
          {(['highlight', 'shine'] as const).map(mode => <button key={mode} aria-pressed={brushMode === mode} onClick={() => {
            setBrushMode(mode); window.dispatchEvent(new CustomEvent('rigflow-texture-paint', { detail: { target, mode, radius: brushRadius, active: painting } }))
          }}>{mode === 'highlight' ? 'Highlight' : 'Shine'}</button>)}
        </div>
        <Range label="Brush size" min={4} max={96} value={brushRadius} suffix=" px" change={radius => {
          setBrushRadius(radius); window.dispatchEvent(new CustomEvent('rigflow-texture-paint', { detail: { target, mode: brushMode, radius, active: painting } }))
        }} />
        <div className="rig-buttons">
          <button className={`button ${painting ? 'accent-outline' : ''}`} disabled={!target} onClick={() => {
            const next = !painting; setPainting(next)
            window.dispatchEvent(new CustomEvent('rigflow-texture-paint', { detail: { target, mode: brushMode, radius: brushRadius, active: next } }))
          }}>{painting ? 'Stop painting' : 'Start painting'}</button>
          <button className="button" disabled={!target} onClick={() => configureTextureBrush(false, 'undo')}>Undo stroke</button>
        </div>
      </Section>
      <button className="button wide accent-outline" disabled={!target || (!s.project.parts.length && !s.project.prop?.parts.length)}
        onClick={() => void applyTo(target, sources)}><ImagePlus size={15}/> Bake front/back texture</button>
      <button className="button wide" disabled={!target} onClick={() => s.downloadTexture(target)}><Download size={15}/> Download texture PNG</button>
      <p className="muted">The front image maps onto the model from the front; side and top surfaces are filled from the front/back projection. An optional back image improves rear coverage. A single photo cannot invent details absent from it. T-pose images fit best; the baked texture exports with GLB/glTF.</p>
    </>}
  </Section>
}
export function Inspector({ s }: { s: Studio }) {
  const pair = mirrorIndex(s.project.bones, s.selected)
  return <aside inert={!!s.previewBones || s.connecting} className={`right-panel panel ${s.drawer === 'right' ? 'open' : ''}`} aria-label="Inspector">
    <div className="panel-head"><SlidersHorizontal size={16}/> Inspector<span className="grow" />
      <IconButton className="drawer-only" icon={X} label="Close inspector" onClick={() => s.setDrawer(null)} />
    </div>
    {s.mode === 'Animate' && <div className="panel-tabs edit-tabs">
      <button className={!s.editingProp ? 'chosen' : ''} onClick={() => s.select(s.selected)}><Bone size={14}/>Pose</button>
      <button className={s.editingProp ? 'chosen' : ''} onClick={s.selectProp}>
        {s.project.prop ? <><Box size={14}/>Held prop</> : <><PackagePlus size={15}/>Add prop</>}
      </button>
    </div>}
    <div className="scroll inspector" key={s.editingProp ? 'grip' : s.mode + (s.bone?.chain?.kind ?? '')}>
      {s.editingProp ? <PropInspector s={s} /> : s.bone ? <>
        <Name key={s.selected} s={s}/>
        {s.mode === 'Rig' && <RigTools s={s}/>}
        {s.bone.chain && s.locked && <ChainControls s={s}/>}
        {s.mode === 'Weights' ? <Weights s={s} /> : <Transforms s={s}/>}
        {s.mode !== 'Weights' && <Section title="Bone settings">
          {s.mode === 'Rig' && <div className="inline-field">Parent<Select label="Parent bone" value={s.bone.parent} onChange={v => s.parent(Number(v))}>
            <option value={-1}>None</option>
            {s.project.bones.map((b, i) => canParent(s.project.bones, s.selected, i) ? <option key={i} value={i}>{b.name}</option> : null)}
          </Select></div>}
          <Toggle label="Mirror editing" disabled={!!s.arc} value={!s.arc && s.mirror} change={() => s.setMirror(!s.mirror)} />
          {s.mirror && !s.arc && <p className="muted">{pair >= 0 ? `Paired with ${s.project.bones[pair].name}` : 'No opposite bone. Use _L and _R suffixes.'}</p>}
          {s.mode === 'Rig' && <Toggle label="Keep children fixed" value={s.keepChildren} change={() => s.setKeepChildren(!s.keepChildren)} />}
        </Section>}
      </> : <div className="no-bone"><Bone size={26}/><strong>No skeleton</strong><p className="muted">Auto-rig a humanoid or create the first bone of a custom skeleton.</p>
        <button className="button" onClick={() => s.open('add')}>Add root bone</button></div>}
      <ImageProjection s={s}/>
      <Section title="Viewport">
        {s.project.prop && s.mode !== 'Weights' && <Toggle label="Highlight prop" value={s.display.highlight}
          disabled={!s.display.prop} change={() => s.toggleDisplay('highlight')} />}
        <Toggle label="Show skeleton" value={s.display.skeleton} change={() => s.toggleDisplay('skeleton')} />
        <Toggle label="Bone names" value={s.display.labels} change={() => s.toggleDisplay('labels')} disabled={!s.display.skeleton} />
        <Toggle label="Floor grid" value={s.display.grid} change={() => s.toggleDisplay('grid')} />
      </Section>
    </div>
  </aside>
}
