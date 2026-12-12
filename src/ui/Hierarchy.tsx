import { useEffect, useRef, useState } from 'react'
import { Bone, Box, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Eye, EyeOff, FilePlus2, Hand, ListTree,
  Plus, Search, Spline, Triangle, WandSparkles, Waypoints, Wind, X, Play, Pause, Music2, Clapperboard, Pencil, FileUp } from 'lucide-react'
import type { Studio } from '../useStudio'
import { FPS } from '../studio/rig'
import { IconButton } from './Controls'

export function Hierarchy({ s }: { s: Studio }) {
  const [query, search] = useState('')
  const [fold, setFold] = useState(new Set<number>())
  const [clips, setClips] = useState(true)
  const { project: p } = s
  const flip = (id: number) => {
    const next = new Set(fold)
    if (!next.delete(id)) next.add(id)
    setFold(next)
  }
  const children = new Map<number, number[]>()
  p.bones.forEach((b,i) => {
    const list = children.get(b.parent) ?? []
    list.push(i); children.set(b.parent,list)
  })
  const rows: { id: number; depth: number }[] = []
  function walk(parent: number, depth: number) {
    for (const id of children.get(parent) ?? []) {
      if (!query || p.bones[id].name.toLowerCase().includes(query.toLowerCase())) rows.push({ id, depth: query ? 0 : depth })
      if (query || !fold.has(id)) walk(id, depth + 1)
    }
  }
  walk(-1,0)
  const arrow = (id: number) => <IconButton icon={fold.has(id) ? ChevronRight : ChevronDown} label={`${fold.has(id) ? 'Expand' : 'Collapse'} ${p.bones[id]?.name ?? (id === -1 ? 'armature' : 'model')}`} size={14} onClick={() => flip(id)} />
  const eye = (what: 'mesh' | 'skeleton' | 'prop') => <IconButton icon={s.display[what] ? Eye : EyeOff} size={15} label={`${s.display[what] ? 'Hide' : 'Show'} ${what}`} onClick={() => s.toggleDisplay(what)} />
  const showMotions = s.mode === 'Animate' && clips && !s.connecting
  const panel = useRef<HTMLElement>(null)
  const count = useRef(p.bones.length)
  useEffect(() => {
    // A child created under a filtered/collapsed parent should be visible.
    if (p.bones.length > count.current) {
      search('')
      setFold(old => {
        const next = new Set(old); next.delete(-1); next.delete(-2)
        for (let i = s.selected; i >= 0; i = p.bones[i].parent) next.delete(i)
        return next
      })
    }
    count.current = p.bones.length
  }, [p.bones, s.selected])
  useEffect(() => {
    panel.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
  }, [s.selected, s.editingProp, s.clipIndex, showMotions, s.drawer, fold])
  return <aside ref={panel} inert={!!s.previewBones} className={`left-panel panel ${s.drawer === 'left' ? 'open' : ''}`} aria-label="Scene panel">
    {s.mode === 'Animate' && !s.connecting && <div className="panel-tabs"><button className={clips ? 'chosen' : ''} onClick={() => setClips(true)}>Clips</button>
      <button className={!clips ? 'chosen' : ''} onClick={() => setClips(false)}>Hierarchy</button></div>}
    <div className="panel-head">
      {showMotions ? <><Clapperboard size={16} /> Motion library <span className="grow" />
        <IconButton icon={Plus} label="New animation clip" onClick={s.addClip} /></> : <>
        <ListTree size={17} /> {s.connecting ? 'Choose a bone' : 'Hierarchy'} <span className="grow" />
        <IconButton icon={fold.size ? ChevronsUpDown : ChevronsDownUp} label={fold.size ? 'Expand all' : 'Collapse all'}
          onClick={() => setFold(fold.size ? new Set() : new Set(children.keys()))} />
        {s.mode !== 'Rig' && !s.connecting && <IconButton icon={Plus} size={17} label="Add bone" onClick={() => s.open('add')} />}
      </>}
      <IconButton className="drawer-only" icon={X} label="Close hierarchy" onClick={() => s.setDrawer(null)} />
    </div>
    {showMotions ? <>
      <div className="clip-list scroll">
        {p.clips.map((c,i) => <div key={i} className={`clip-item ${i === s.clipIndex ? 'selected' : ''}`}>
          <button title={c.name} onClick={() => s.selectClip(i)}><Music2 size={15} /><span>{c.name}</span><small>{(c.frames / FPS).toFixed(2)} s</small></button>
          {i === s.clipIndex && <><IconButton icon={Pencil} size={13} label="Clip settings" onClick={() => s.open('clip')} />
            <IconButton icon={s.playing ? Pause : Play} size={14} label={s.playing ? 'Pause motion' : 'Play motion'} onClick={s.togglePlay} /></>}
        </div>)}
        {!p.clips.length && <div className="empty">Choose a motion set, import an animated file, or create your own clip.</div>}
      </div>
      <div className="panel-bottom"><button className="button wide" onClick={s.addClip}><FilePlus2 size={16}/> New clip</button>
        <button className="button accent-outline wide" onClick={() => s.open('motion')}><FileUp size={16}/> Add motions</button></div>
    </> : <>
      <label className="search"><Search size={15} /><input id="bone-search" type="text" placeholder="Search bones..." value={query}
        onChange={e => search(e.target.value)} aria-label="Search bones" />
        {query ? <IconButton icon={X} label="Clear search" size={13} onClick={() => search('')} /> : <kbd>/</kbd>}
      </label>
      <div className="tree scroll">
        {!query && !s.connecting && <div className="tree-row root-row">{arrow(-2)}<Box size={16} /><button className="tree-name" onClick={() => flip(-2)}>{p.name}</button></div>}
        {(s.connecting || !fold.has(-2) || query) && <>
          {!query && !s.connecting && <>
            <div className="tree-row group-row mesh-row"><span className="arrow-space" /><Triangle size={14} />
              <button className="tree-name" onClick={() => s.toggleDisplay('mesh')}>Mesh</button>{eye('mesh')}</div>
            {p.prop && <div className={`tree-row group-row prop-row ${s.editingProp ? 'selected' : ''}`}>
              <span className="arrow-space" /><Box size={14} />
              <button className="tree-name" title={`Edit prop on ${p.bones[p.prop.bone]?.name ?? 'the scene'}`} aria-pressed={s.editingProp} onClick={s.selectProp}>{p.prop.name}</button>{eye('prop')}</div>}
            <div className="tree-row group-row rig-row">{arrow(-1)}<Waypoints size={16} />
              <button className="tree-name" onClick={() => flip(-1)}>Armature</button><span className="count">{p.bones.length}</span>{eye('skeleton')}</div>
          </>}
          {(s.connecting || !fold.has(-1) || query) && rows.map(({id,depth}) => <div key={id} className={`tree-row bone-row ${id === s.selected && !s.editingProp ? 'selected' : ''}`}>
            <span className="tree-guides" style={{ width: query ? 0 : Math.min(6,depth + 1) * 11 }} />
            {children.has(id) && !query ? arrow(id) : <span className="arrow-space" />}
            <button title={p.bones[id].name} className="tree-name" aria-pressed={!s.editingProp && s.selected === id} onClick={() => s.connecting ? s.connectProp(id) : s.select(id)}>
              <Bone size={14} /><span>{p.bones[id].name}</span></button>
            {!s.editingProp && s.selected === id && <i className="selected-dot" />}
          </div>)}
        </>}
        {query && !rows.length && <div className="empty">No matching bones.</div>}
        {!p.bones.length && !query && <div className="empty">No bones yet. Fit a humanoid template or use Add bone to start a custom rig.</div>}
      </div>
      {!s.connecting && <div className="panel-bottom">
        {s.mode === 'Rig' && <div className="rig-buttons">
          <button className="button" onClick={() => s.open('add')}><Plus size={15}/> Add bone</button>
          <button className="button" disabled={!s.bone} onClick={() => s.open('fingers')} title="Create finger chains on a hand"><Hand size={15}/> Fingers</button>
        </div>}
        {s.mode === 'Rig' && <div className="rig-buttons">
          <button className="button" disabled={!s.bone} onClick={() => s.startChains('Tail')} title="Add a flexible tail chain"><Spline size={15}/> Tail</button>
          <button className="button" disabled={!s.bone} onClick={() => s.startChains('Cape')} title="Add a cape with linked strands"><Wind size={15}/> Cape</button>
        </div>}
        <button className="button wide accent-outline" onClick={() => s.open('fit')}><WandSparkles size={16}/> Auto-rig</button>
      </div>}
    </>}
  </aside>
}
