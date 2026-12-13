import { memo, useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { Bone, Box, ChevronDown, ChevronUp, Clapperboard, Diamond, DiamondPlus, Film, Layers,
  Pause, Play, Plus, Repeat2, Settings2, SkipBack, SkipForward, StepBack, StepForward, Copy, Trash2, MoveRight } from 'lucide-react'
import type { Channel, Studio } from '../useStudio'
import { FPS, limit } from '../studio/rig'
import type { Key } from '../studio/rig'
import { Field, IconButton, Menu, Select } from './Controls'

// A baked clip can have hundreds of thousands of keys. Paint dense rows as
// one cached SVG path, not thousands of buttons reconciled on each frame.
const BakedRow = memo(function BakedRow({ keys, space, length }: { keys: Key[]; space: number; length: number }) {
  const positions = new Set(keys.map(k => Math.round(k.frame * space / length)))
  const diamonds = Array.from(positions, x => `M${x} 2l5 5 -5 5 -5 -5Z`).join('')
  return <svg className="baked-row" aria-hidden viewBox={`0 0 ${space} 14`} preserveAspectRatio="none"><path d={diamonds} /></svg>
})

export function Timeline({ s }: { s: Studio }) {
  const { clip, frame } = s
  const ruler = useRef<HTMLDivElement>(null)
  const tracks = useRef<HTMLDivElement>(null)
  const [space, setSpace] = useState(900)
  const [selectedKey, setSelectedKey] = useState<{id: Channel; frame: number} | null>(null)
  const drag = useRef<{id: Channel; from: number; x: number} | null>(null)
  const length = clip?.frames ?? 72
  const at = (f: number) => `${100 * f / length}%`
  const step = [1,2,3,4,6,8,10,12,16,24,30,48,60,96,120,240,480,960].find(x => x / length * space > 63) ?? length
  const marks = Array.from({ length: Math.floor(length / step) + 1 }, (_,i) => i * step)
  const ids: Channel[] = s.project.bones.map((_,i) => i).filter(i => clip?.tracks[i] || i === s.selected)
  if (clip && s.selected >= 0) { const selectedIndex = ids.indexOf(s.selected); if (selectedIndex > 0) ids.splice(selectedIndex, 1); if (selectedIndex >= 0) ids.unshift(s.selected) }
  const active = s.editingProp ? 'prop' : s.selected
  // Prop keys stay out of the default animation view until the user opens the prop channel.
  if (s.project.prop && s.editingProp) ids.unshift('prop')
  const keysFor = (id: Channel) => id === 'prop' ? clip?.propKeys : clip?.tracks[id]
  function duplicateSelectedKey() {
    if (!selectedKey || !clip) return
    const keys = keysFor(selectedKey.id) ?? []
    const occupied = new Set(keys.map(key => key.frame))
    let destination = -1
    for (let distance = 1; distance <= length; distance++) {
      const after = selectedKey.frame + distance, before = selectedKey.frame - distance
      if (after <= length && !occupied.has(after)) { destination = after; break }
      if (before >= 0 && !occupied.has(before)) { destination = before; break }
    }
    if (destination >= 0) {
      s.duplicateKey(selectedKey.id, selectedKey.frame, destination)
      setSelectedKey({ id: selectedKey.id, frame: destination })
    }
  }
  const dense = (id: Channel) => (id !== 'prop' && ids.length > 60 && !clip?.layers?.[id]) || (keysFor(id)?.length ?? 0) > 60
  function locate(e: PointerEvent) {
    const r = ruler.current!.getBoundingClientRect()
    return limit(Math.round((e.clientX - r.left) / r.width * length), 0, length)
  }
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (!ruler.current || !clip || e.button !== 0) return
    const { id, from } = (e.target as HTMLElement).dataset
    let next = locate(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    if (id !== undefined) {
      const channel = id === 'prop' ? id : Number(id)
      s.selectChannel(channel)
      if (from !== undefined) setSelectedKey({ id: channel, frame: Number(from) })
      if (from !== undefined || (dense(channel) && keysFor(channel)?.some(k => k.frame === next))) {
        if (from !== undefined) next = Number(from)
        drag.current = { id: channel, from: next, x: e.clientX }
      }
    }
    s.scrub(next)
    e.preventDefault()
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (drag.current && Math.abs(drag.current.x - e.clientX) < 2) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) s.scrub(locate(e))
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    const key = drag.current; drag.current = null
    if (key && e.type === 'pointerup' && ruler.current && Math.abs(key.x - e.clientX) >= 2) s.moveKey(key.id, key.from, locate(e))
  }
  useEffect(() => {
    tracks.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
  }, [active, s.compactTimeline, s.clipIndex, ids.indexOf(active)])
  useEffect(() => {
    if (!ruler.current) return
    const observer = new ResizeObserver(([entry]) => setSpace(entry.contentRect.width))
    observer.observe(ruler.current); return () => observer.disconnect()
  }, [s.compactTimeline, !!clip])
  return <section inert={!!s.previewBones || s.connecting} className={`timeline ${s.compactTimeline ? 'folded' : ''}`} aria-label="Timeline">
    <div className="transport">
      <div className="clip-controls">
        <Film size={16} />
        <Menu label="Choose animation" className="clip-select" options={[
          ...s.project.clips.map((c, i) => ({ name: c.name, active: s.clipIndex === i, action: () => s.selectClip(i) })),
          { name: 'Add motions', icon: Clapperboard, action: () => s.bone ? s.open('motion') : s.open('fit') },
        ]}><span>{clip?.name ?? 'No motion'}</span></Menu>
        <IconButton icon={Plus} label="Create clip" disabled={!s.bone} onClick={s.addClip} />
        <IconButton icon={Settings2} label="Edit clip" disabled={!clip} onClick={() => s.open('clip')} />
      </div>
      <div className="playback">
        <IconButton icon={Repeat2} label="Loop" active={s.loop} onClick={() => s.setLoop(!s.loop)} />
        <IconButton icon={SkipBack} className="skip" label="First frame" disabled={!clip} onClick={() => s.scrub(0)} />
        <IconButton icon={StepBack} label="Previous frame" disabled={!clip} onClick={() => s.scrub(frame-1)} />
        <IconButton icon={s.playing ? Pause : Play} className="play" label={s.playing ? 'Pause (Space)' : 'Play (Space)'} size={17} disabled={!clip} onClick={s.togglePlay} />
        <IconButton icon={StepForward} label="Next frame" disabled={!clip} onClick={() => s.scrub(frame+1)} />
        <IconButton icon={SkipForward} className="skip" label="Last frame" disabled={!clip} onClick={() => s.scrub(length)} />
        <div className="frames"><Field label="Current frame" decimals={0} value={frame} min={0} max={length} step={1} onCommit={s.scrub} disabled={!clip} /> / {clip ? length : 0}</div>
      </div>
      <div className="time-tools">
        <Select label="Playback speed" value={s.speed} onChange={n => s.setSpeed(Number(n))}>
          {[.25,.5,1,1.5,2].map(n => <option key={n} value={n}>{n * FPS} fps</option>)}
        </Select>
        <button className="button key-button" title="Add keyframe (K)" aria-label="Add keyframe" disabled={!s.bone || !clip} onClick={() => s.key()}>
          <DiamondPlus size={16}/><span>Keyframe</span></button>
        {selectedKey && (selectedKey.id === 'prop' ? clip?.propKeys : clip?.tracks[selectedKey.id])?.some(k => k.frame === selectedKey.frame) && <>
          <IconButton icon={Trash2} label="Remove selected keyframe" onClick={() => { s.removeKeyAt(selectedKey.id, selectedKey.frame); setSelectedKey(null) }} />
          <IconButton icon={Copy} label="Duplicate selected keyframe to adjacent frame" disabled={(keysFor(selectedKey.id)?.length ?? 0) >= length + 1} onClick={duplicateSelectedKey} />
          <IconButton icon={MoveRight} label="Move selected keyframe to current frame" disabled={frame === selectedKey.frame} onClick={() => { s.moveKey(selectedKey.id, selectedKey.frame, frame); setSelectedKey({ id: selectedKey.id, frame }) }} />
        </>}
        <IconButton icon={s.compactTimeline ? ChevronUp : ChevronDown} label={s.compactTimeline ? 'Expand timeline' : 'Collapse timeline'} onClick={() => s.setCompactTimeline(!s.compactTimeline)} />
      </div>
    </div>
    {!s.compactTimeline && (clip ? <div className="time-body">
      <div className="ruler-row">
        <div className="channel-label">Channels<span>{ids.length}</span></div>
        <div className="ruler-area" onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
          <div className="ruler" ref={ruler}>
            {marks.map(f => <span key={f} className="mark" style={{left: at(f)}}>{f}</span>)}
            <span className="playhead" style={{ left: at(frame) }}><b>{frame}</b></span>
          </div>
        </div>
      </div>
      <div ref={tracks} className="track-scroll scroll">
        {ids.map(id => {
          const keys = keysFor(id), here = keys?.some(k => k.frame === frame) ?? false
          const name = id === 'prop' ? s.project.prop!.name : s.project.bones[id].name
          const layer = id !== 'prop' && clip.layers?.[id]
          return <div className={`track ${id === active ? 'selected' : ''}`} key={id}>
            <div className="track-label"><button onClick={() => s.selectChannel(id)} title={id === 'prop' ? 'Select prop' : layer ? 'Pose keys override the original motion' : undefined}>
              {id === 'prop' ? <Box size={14} className="prop-icon"/> : layer ? <Layers size={14} className="pose-layer"/> : <Bone size={14} />}<span>{name}</span></button>
              <button className="track-add" title={`${here ? 'Remove' : 'Insert'} key on ${name}`} onClick={() => {
                s.selectChannel(id); s.key(here, id)
              }}><Diamond size={11} fill={here ? 'currentColor' : 'none'} /></button></div>
            <div className="key-area" data-id={id} onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
              <div className="keys" data-id={id}>
                {dense(id) && keys ? <BakedRow keys={keys} space={space} length={length} /> :
                  keys?.map(k => <button key={k.frame} data-id={id} data-from={k.frame} className={`key ${k.frame === frame ? 'here' : ''} ${id === active ? 'key-active-track' : ''}`}
                  onClick={e => { if (e.detail === 0) { s.selectChannel(id); s.scrub(k.frame) } }}
                  title={`${name} · Frame ${k.frame}`} style={{left: at(k.frame)}} />)}
              </div>
            </div>
          </div>
        })}
      </div>
      <div className="time-lines"><div style={{backgroundSize: `${step / length * 100}% 100%`}}><i style={{left: at(frame)}} /></div></div>
    </div> : <div className="timeline-empty"><Clapperboard size={18}/>{s.bone ? 'Create a clip to add keyframes.' : 'Fit or create a skeleton to start animating.'}
      <button onClick={() => s.bone ? s.addClip() : s.open('fit')}>{s.bone ? 'New clip' : 'Auto-rig'}</button></div>)}
  </section>
}
