import { useMemo, useState } from 'react'
import { Bone, Box, Check, Crosshair, DiamondPlus, Eye, EyeOff, FileUp, Hand, Link2, Link2Off, Minus, PackagePlus, Pencil, Plus, RotateCcw, SlidersHorizontal, Trash2, WandSparkles, X } from 'lucide-react'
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
function Transforms({ s }: { s: Studio }) {
  const [linked, set] = useState(true)
  const prop = s.editingProp, animate = s.mode === 'Animate' && !prop
  const local = prop ? s.project.prop!.grip : s.pose[s.selected]
  const editing = !s.playing && (!animate || !!s.clip)
  const target = s.locked && s.bone.parent >= 0 ? unpack(worldMatrices(s.project.bones, s.pose)[s.selected]).position : null
  const chain = target && limb(s.project.bones, s.selected)
  return <Section title={prop ? 'Grip transform' : animate ? 'Pose transform' : 'Transform'} action={
    <IconButton icon={RotateCcw} size={14} disabled={!editing} label={prop ? 'Reset grip' : animate ? 'Key rest pose' : 'Reset rotation and scale'}
      onClick={() => animate ? s.resetPose() : s.transform(prop ? origin() : { ...origin(), position: local.position })} />
  }>
    {animate && <Toggle label="Lock bone lengths" value={s.locked} change={s.toggleLock} />}
    {(['position', 'rotation', 'scale'] as const).map(type => {
      if (s.locked && type === 'scale') return null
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
      <p className="muted">{!s.locked ? 'Free transforms can stretch the mesh.' : chain ? 'Drag to bend the limb and key all three joints.'
        : target ? `Move rotates ${s.project.bones[s.bone.parent].name}. Rotate turns the selected joint.`
        : 'Move the root freely. Drag a hand or foot to bend the limb.'}</p>
      {s.clip && <>
        <Toggle label="Pose over motion" value={!!s.clip.poseMode} disabled={!editing} change={() => s.updateClip({ ...s.clip, poseMode: !s.clip.poseMode })} />
        <p className="muted">{s.clip.poseMode ? 'Your first key holds the pose. Add another to blend between poses.' : 'Edit the visible keys directly.'}</p>
      </>}
      <button className="button wide accent-outline" disabled={!editing} onClick={() => s.key()}><DiamondPlus size={15}/> Add keyframe</button>
      {s.canRestore && <button className="button wide" disabled={!editing} onClick={s.restoreMotion}>
        <RotateCcw size={14}/> Restore {chain ? 'limb' : 'bone'} motion</button>}
    </>}
  </Section>
}
function PropInspector({ s }: { s: Studio }) {
  const prop = s.project.prop!
  const aim = s.project.clips.findIndex(c => c.name === 'Aim')
  return <>
    <div className="joint-title">
      <div className="joint-icon"><Box size={17} /></div>
      <strong className="bone-name" title={prop.name}>{prop.name}</strong><span className="grow" />
      <IconButton label={s.display.prop ? 'Hide prop' : 'Show prop'} icon={s.display.prop ? Eye : EyeOff} onClick={() => s.toggleDisplay('prop')} />
      <IconButton label="Replace prop" icon={FileUp} onClick={() => s.open('prop')} />
      <IconButton className="destructive" label="Remove prop" icon={Trash2} size={15} onClick={s.removeProp} />
    </div>
    <div className="inline-field attachment">Attach to<Select label="Attach prop to" value={prop.bone} onChange={v => s.changeHand(+v)}>
      {s.project.bones.map((b,i) => <option key={i} value={i}>{b.name}</option>)}
    </Select></div>
    <Transforms s={s} />
    <div className="grip-actions">
      <p className="muted">Move, rotate or scale the prop here or in the viewport. The grip applies to every clip.</p>
      <div className="grip-buttons">
        {s.clip && isHoldClip(s.clip.name) ? <button className="button" title="Fit both hands to this grip throughout the current clip" onClick={() => s.open('hold')}>Fit clip</button>
          : aim >= 0 && <button className="button" onClick={() => s.selectClip(aim)}>View Aim</button>}
        <button className="button accent-outline" title="Key both arms in a two-handed pose at this frame" disabled={!s.clip || s.playing} onClick={() => s.keyHold()}>
          <DiamondPlus size={15}/>Key hold pose</button>
      </div>
    </div>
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
export function Inspector({ s }: { s: Studio }) {
  const pair = mirrorIndex(s.project.bones, s.selected)
  return <aside inert={!!s.fitBones} className={`right-panel panel ${s.drawer === 'right' ? 'open' : ''}`} aria-label="Inspector">
    <div className="panel-head"><SlidersHorizontal size={16}/> Inspector<span className="grow" />
      <IconButton className="drawer-only" icon={X} label="Close inspector" onClick={() => s.setDrawer(null)} />
    </div>
    {s.mode === 'Animate' && <div className="panel-tabs edit-tabs">
      <button className={!s.editingProp ? 'chosen' : ''} onClick={() => s.select(s.selected)}><Bone size={14}/>Pose</button>
      <button className={s.editingProp ? 'chosen' : ''} onClick={s.selectProp}>
        {s.project.prop ? <><Box size={14}/>Held prop</> : <><PackagePlus size={15}/>Add prop</>}
      </button>
    </div>}
    <div className="scroll inspector" key={s.editingProp ? 'grip' : s.mode}>
      {s.editingProp ? <PropInspector s={s} /> : s.bone ? <>
        <Name key={s.selected} s={s}/>
        {s.mode === 'Rig' && <RigTools s={s}/>}
        {s.mode === 'Weights' ? <Weights s={s} /> : <Transforms s={s}/>}
        {s.mode !== 'Weights' && <Section title="Bone settings">
          {s.mode === 'Rig' && <div className="inline-field">Parent<Select label="Parent bone" value={s.bone.parent} onChange={v => s.parent(Number(v))}>
            <option value={-1}>None</option>
            {s.project.bones.map((b, i) => canParent(s.project.bones, s.selected, i) ? <option key={i} value={i}>{b.name}</option> : null)}
          </Select></div>}
          <Toggle label="Mirror editing" value={s.mirror} change={() => s.setMirror(!s.mirror)} />
          {s.mirror && <p className="muted">{pair >= 0 ? `Paired with ${s.project.bones[pair].name}` : 'No opposite bone. Use _L and _R suffixes.'}</p>}
          {s.mode === 'Rig' && <Toggle label="Keep children fixed" value={s.keepChildren} change={() => s.setKeepChildren(!s.keepChildren)} />}
        </Section>}
      </> : <div className="no-bone"><Bone size={26}/><strong>No skeleton</strong><p className="muted">Auto-rig a humanoid or create the first bone of a custom skeleton.</p>
        <button className="button" onClick={() => s.open('add')}>Add root bone</button></div>}
      <Section title="Viewport">
        <Toggle label="Show skeleton" value={s.display.skeleton} change={() => s.toggleDisplay('skeleton')} />
        <Toggle label="Bone names" value={s.display.labels} change={() => s.toggleDisplay('labels')} disabled={!s.display.skeleton} />
        <Toggle label="Floor grid" value={s.display.grid} change={() => s.toggleDisplay('grid')} />
      </Section>
    </div>
  </aside>
}
