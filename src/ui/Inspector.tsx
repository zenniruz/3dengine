import { useState } from 'react'
import { Bone, Check, DiamondPlus, Link2, Link2Off, Pencil, RotateCcw, SlidersHorizontal, Trash2, WandSparkles, X } from 'lucide-react'
import type { Studio } from '../useStudio'
import { canParent, degrees, mirrorIndex, rotation } from '../studio/rig'
import type { Point } from '../studio/rig'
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
function Transforms({ s }: { s: Studio }) {
  const [linked, set] = useState(true)
  const local = s.pose[s.selected]
  const editing = !s.playing && (s.mode !== 'Animate' || !!s.clip)
  return <Section title={s.mode === 'Rig' ? 'Transform' : 'Pose transform'} action={
    <IconButton icon={RotateCcw} size={14} disabled={!editing} label={s.mode === 'Rig' ? 'Reset rotation and scale' : 'Key rest pose'}
      onClick={() => s.transform(s.mode === 'Rig' ? { ...local, rotation: [0,0,0,1], scale: [1,1,1] } : s.bone)} />
  }>
    {(['position', 'rotation', 'scale'] as const).map(type => {
      const value = type === 'rotation' ? degrees(local.rotation) : local[type]
      const name = type[0].toUpperCase() + type.slice(1)
      const commit = (i: number, n: number) => {
        const next: Point = [...value]
        next[i] = n
        if (type === 'scale' && linked) for (let j=0; j<3; j++) next[j] = n * value[j] / value[i]
        s.transform({ ...local, [type]: type === 'rotation' ? rotation(next) : next })
      }
      return <div key={type} className="transform-row"><div className="label-row">{name}
        {type === 'scale' ? <IconButton size={14} icon={linked ? Link2 : Link2Off} label={linked ? 'Unlink scale axes' : 'Link scale axes'} onClick={() => set(!linked)} />
          : <small>{type === 'position' ? 'm' : '°'}</small>}
        </div><div className="xyz">{['X','Y','Z'].map((axis,i) => <label key={axis} className={`axis ${axis}`}>
          <span>{axis}</span><Field disabled={!editing} label={`${name} ${axis}`} value={value[i]} onCommit={n => commit(i, n)}
            step={type === 'rotation' ? 1 : .01} decimals={type === 'position' ? 3 : type === 'rotation' ? 1 : 2} min={type === 'scale' ? .01 : -1e6} />
        </label>)}</div></div>
    })}
    {s.mode === 'Animate' && <button className="button wide accent-outline" disabled={!editing} onClick={() => s.key()}><DiamondPlus size={15}/> Add keyframe</button>}
  </Section>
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
    <div className="scroll inspector">
      {s.bone ? <>
        <Name key={s.selected} s={s}/>
        {s.mode === 'Weights' ? <Weights s={s} /> : <Transforms s={s}/>}
        {s.mode !== 'Weights' && <Section title="Bone settings">
          {s.mode === 'Rig' && <div className="inline-field">Parent<Select label="Parent bone" value={s.bone.parent} onChange={v => s.parent(Number(v))}>
            <option value={-1}>None</option>
            {s.project.bones.map((b, i) => canParent(s.project.bones, s.selected, i) ? <option key={i} value={i}>{b.name}</option> : null)}
          </Select></div>}
          <Toggle label="Mirror editing" value={s.mirror} change={() => s.setMirror(!s.mirror)} />
          {s.mirror && <p className="muted">{pair >= 0 ? `Paired with ${s.project.bones[pair].name}` : 'No opposite bone. Use _L and _R suffixes.'}</p>}
          {s.mode === 'Rig' && <Toggle label="Keep children fixed" value={s.keepChildren} change={() => s.setKeepChildren(!s.keepChildren)} />}
          {s.mode === 'Animate' && <p className="muted">Transform edits insert keys at the current frame. The rest pose is unchanged.</p>}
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
