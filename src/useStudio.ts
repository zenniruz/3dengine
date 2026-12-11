import { useEffect, useRef, useState } from 'react'
import { Vector3 } from 'three'
import { atlas } from './studio/atlas'
import { editRest, insertBone, reflectPose, removeBone } from './studio/edit'
import { FPS, MAX_BONES, bounds, canParent, defaultFit, delta, humanoid, initialFit, jointName, limit, mirrorIndex, reparent, uniqueName } from './studio/rig'
import type { Brush, Display, Fit, Landmarks, Mode, Motion, Point, Project, Skin, Tool, Transform } from './studio/rig'
import { emptyMotion, motionLibrary, poseAt, retarget, sample, setKey, shiftKey } from './studio/motion'
import { autoWeights, analyze } from './studio/worker'
import type { Topology } from './studio/skin'
import { copySkin, fallbackBone, setInfluence } from './studio/skin'
import { disposeParts } from './studio/scene'
import type { Input } from './studio/import'
import type { Format, Include } from './studio/export'

export type Dialog = 'import' | 'review' | 'export' | 'add' | 'rename' | 'remove' | 'fit' | 'bind' | 'help' | 'reset' | 'clip' | 'newClip' | 'discard' | 'motion' | null
export type Pick = { part: number; vertex: number }
// History shares unchanged geometry, motion tracks and skin arrays. Full-mesh
// paint snapshots are the expensive part, especially on large imported models.
function remember(past: Project[], project: Project) {
  past.push(project)
  if (past.length > 35) past.shift()
  const skins = new Set<Skin>()
  let bytes = 0
  for (let i = past.length - 1; i >= 0; i--) {
    for (const skin of past[i].skins) if (!skins.has(skin)) {
      skins.add(skin)
      bytes += skin.weights.byteLength + skin.joints.byteLength + skin.painted.byteLength
    }
    if (bytes > 96 * 1024 ** 2) { past.splice(0, i + 1); break }
  }
}
const initialDisplay: Display = { mesh: true, skeleton: true, grid: true, labels: false, wireframe: false }

export function useStudio() {
  const [project, setProject] = useState(atlas)
  const [mode, setMode] = useState<Mode>('Rig')
  const [tool, setTool] = useState<Tool>('select')
  const [selected, select] = useState(0)
  const [clipIndex, changeClip] = useState(0)
  const [frame, moveFrame] = useState(0)
  const [playing, play] = useState(false)
  const [loop, setLoop] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [display, setDisplay] = useState(initialDisplay)
  const [brush, setBrush] = useState<Brush>({ mode: 'Add', radius: 35, strength: .4, mirror: false })
  const [picked, setPicked] = useState<Pick | null>(null)
  const [mirror, setMirror] = useState(false)
  const [keepChildren, setKeepChildren] = useState(false)
  const [fit, setFit] = useState<Fit>(defaultFit)
  const [pins, setPins] = useState<Landmarks>(new Map())
  const [pairPins, setPairPins] = useState(true)
  const [dialog, showDialog] = useState<Dialog>(null)
  const [review, setReview] = useState<(Input & { topology?: Topology }) | null>(null)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [resetCamera, setResetCamera] = useState(0)
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null)
  const [compactTimeline, setCompactTimeline] = useState(false)
  const past = useRef<Project[]>([]), future = useRef<Project[]>([])
  const timer = useRef<number>(0)
  const changed = useRef(false)
  const clip = project.clips[clipIndex]
  const bone = project.bones[selected]
  const pose = mode === 'Animate' && clip ? poseAt(project.bones, clip, frame) : project.bones
  const reflected = mirror && bone ? mirrorIndex(project.bones, selected) : -1
  const fitBones = dialog === 'fit' ? humanoid(bounds(project.parts), fit, pins) : null

  function notify(text: string) {
    setNotice(text); window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNotice(''), 3800)
  }
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (changed.current) { e.preventDefault(); e.returnValue = true } }
    window.addEventListener('beforeunload', warn)
    return () => { window.removeEventListener('beforeunload', warn); window.clearTimeout(timer.current) }
  }, [])
  function update(next: Project) {
    if (next === project) return
    remember(past.current, project)
    future.current = []; changed.current = true
    setProject(next); play(false)
  }
  function undo(redo = false) {
    const from = redo ? future : past, to = redo ? past : future
    const next = from.current.pop()
    if (!next) return
    to.current.push(project); play(false); setProject(next); setPicked(null); changed.current = true
    select(Math.min(Math.max(0, selected), next.bones.length - 1))
    const c = Math.max(0, Math.min(clipIndex, next.clips.length - 1))
    changeClip(c); moveFrame(Math.min(frame, next.clips[c]?.frames ?? 0))
    if (!next.bones.length) setMode('Rig')
  }
  function replace(next: Project) {
    disposeParts(project.parts)
    past.current = []; future.current = []; changed.current = false
    setProject(next); select(next.bones.length ? 0 : -1); changeClip(0); moveFrame(0); play(false)
    setMode('Rig'); setTool('select'); setPicked(null); setDisplay(initialDisplay)
    setMirror(false); setKeepChildren(false)
    showDialog(null); setReview(null); setDrawer(null); setResetCamera(n => n + 1)
  }
  function open(value: Dialog) {
    if (value === 'add' && project.bones.length >= MAX_BONES) { notify(`Limit: ${MAX_BONES} bones.`); return }
    if (value === 'fit') {
      try { setFit(initialFit(project.parts)) }
      catch (e) { notify((e as Error).message); return }
      setPins(new Map()); setMode('Rig'); setTool('select'); setDisplay(d => ({ ...d, mesh: true, wireframe: false }))
    }
    play(false); setDrawer(null); setNotice(''); showDialog(value)
    if (value === null && review) { disposeParts(review.project.parts); setReview(null) }
  }
  function switchMode(next: Mode) {
    if (next !== 'Rig' && !bone) { notify('Add a bone or use Auto-rig first.'); return }
    play(false); setMode(next); setTool('select'); setDrawer(null)
    if (next === 'Weights') setDisplay(d => ({ ...d, mesh: true, wireframe: false }))
  }
  function toggleDisplay(name: keyof Display) {
    setDisplay(d => ({ ...d, [name]: !d[name] }))
  }
  function selectTool(value: Tool) {
    play(false); setTool(value)
    if (mode === 'Rig') setDisplay(d => ({ ...d, skeleton: true }))
  }
  function updateClip(next: Motion) {
    update({ ...project, clips: project.clips.map((c, i) => i === clipIndex ? next : c) })
  }
  function selectClip(index: number) {
    if (!project.clips[index]) return
    play(false); setMode('Animate'); setTool('select'); changeClip(index); moveFrame(0)
  }
  function addClip() {
    if (!bone) { notify('A skeleton is needed for animation.'); return }
    open('newClip')
  }
  function createClip(name: string, frames: number) {
    const next = { ...emptyMotion(project.clips), name, frames }
    update({ ...project, clips: [...project.clips, next] })
    changeClip(project.clips.length); moveFrame(0); switchMode('Animate'); open(null)
  }
  function deleteClip() {
    const clips = project.clips.filter((_, i) => i !== clipIndex)
    update({ ...project, clips }); changeClip(0); moveFrame(0); open(null)
  }
  function scrub(f: number) {
    if (!clip) return
    play(false); setMode('Animate'); moveFrame(limit(Math.round(f), 0, clip.frames))
  }
  function togglePlay() {
    if (!clip) { notify('Create a clip or add motions from the library first.'); return }
    if (!playing && frame >= clip.frames) moveFrame(0)
    setMode('Animate'); setTool('select'); play(!playing)
  }
  useEffect(() => {
    if (!playing || !clip) return
    let time = performance.now(), id = 0, f = frame
    function tick(now: number) {
      f += (now - time) * speed * FPS / 1000; time = now
      if (f >= clip.frames && !loop) { play(false); moveFrame(clip.frames); return }
      if (f > clip.frames) f %= clip.frames
      moveFrame(Math.round(f)); id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [playing, clip, loop, speed])
  function key(remove = false, id = selected) {
    if (!clip || !project.bones[id]) { notify('Choose a bone and a clip first.'); return }
    setMode('Animate'); play(false)
    if (remove && !clip.tracks[id]?.some(k => k.frame === frame)) return
    updateClip(setKey(clip, id, frame, remove ? undefined : sample(clip.tracks[id], frame)))
  }
  function moveKey(id: number, from: number, to: number) {
    if (!clip || from === to) return
    updateClip(shiftKey(clip, id, from, to)); select(id); scrub(to)
  }
  function transform(local: Transform) {
    if (!bone) return
    if (local.scale.some(n => n < .001 || !Number.isFinite(n))) { notify('Bone scales must be positive.'); return }
    if (mode === 'Animate') {
      if (!clip) { notify('Create a clip first.'); return }
      const t = delta(bone, local)
      let next = setKey(clip, selected, frame, t)
      if (reflected >= 0) next = setKey(next, reflected, frame, reflectPose(project.bones, pose, selected, t, reflected))
      updateClip(next)
    } else {
      update({ ...project, bones: editRest(project.bones, selected, local, reflected, keepChildren) })
    }
  }
  function parent(id: number) {
    if (!canParent(project.bones, selected, id)) return
    update({ ...project, bones: reparent(project.bones, selected, id) })
  }
  function renameBone(name: string) {
    if (!name.trim() || name === bone.name) return
    const next = jointName(name, [...project.bones, ...project.parts].filter(b => b !== bone).map(b => b.name))
    update({ ...project, bones: project.bones.map((b, i) => i === selected ? { ...b, name: next } : b) })
  }
  function add(name: string, parent: number) {
    update(insertBone(project, name, parent)); select(project.bones.length); setMode('Rig')
    selectTool('translate'); open(null); notify('Bone added. Bind weights when placement is complete.')
  }
  function remove() {
    const next = removeBone(project, selected)
    update(next); select(next.bones.length ? Math.max(0, bone.parent - (bone.parent > selected ? 1 : 0)) : -1)
    setPicked(null); setMode('Rig'); setTool('select'); open(null)
    if (!next.bones.length) { changeClip(0); moveFrame(0) }
  }
  function paint(skins: Skin[]) { update({ ...project, skins }) }
  function changeWeight(value: number) {
    if (!picked || !bone) return
    const skins = project.skins.slice()
    const skin = skins[picked.part] = copySkin(skins[picked.part])
    setInfluence(skin, picked.vertex, selected, value, fallbackBone(project.bones, selected))
    paint(skins)
  }
  async function job(label: string, task: () => Promise<void>) {
    if (busy) return
    play(false); setNotice(''); setBusy(label)
    try { await task() } catch (e) { notify(e instanceof Error ? e.message : 'Operation failed. Check your file.') }
    finally { setBusy('') }
  }
  function pinJoint(id: number, point: Point) {
    if (!fitBones) return
    const opposite = pairPins ? mirrorIndex(fitBones, id) : -1
    const center = bounds(project.parts).getCenter(new Vector3()).x
    setPins(old => {
      const next = new Map(old); next.set(id, point)
      if (opposite >= 0) next.set(opposite, [2 * center - point[0], point[1], point[2]])
      return next
    })
  }
  function bindRig(preserve = true) {
    const bones = fitBones ?? project.bones
    return job('Calculating skin weights…', async () => {
      const skins = await autoWeights(project.parts, bones, !fitBones && preserve ? project.skins : undefined)
      const clips = fitBones ? motionLibrary(bones, bounds(project.parts).getSize(new Vector3()).y) : project.clips
      update({ ...project, bones, skins, clips })
      if (fitBones) { select(0); changeClip(0); moveFrame(0); setMode('Rig'); setTool('select'); setDisplay(initialDisplay) }
      setPicked(null); open(null); notify('Weights bound. Preview a clip to check deformation.')
    })
  }
  function loadLibrary() {
    try {
      const box = bounds(project.parts), size = box.getSize(new Vector3())
      const source = humanoid(box, initialFit(project.parts))
      const library = motionLibrary(source, size.y).map(c => retarget(source, project.bones, c))
      const clips = project.clips.slice()
      for (const c of library) clips.push({ ...c, name: uniqueName(c.name, clips.map(k => k.name)) })
      update({ ...project, clips }); changeClip(project.clips.length); moveFrame(0); switchMode('Animate'); open(null)
      notify('Nine motions mapped by bone name. Check joint alignment and contacts.')
    } catch (e) { notify((e as Error).message) }
  }
  function read(files: File[], motions = false) {
    return job(motions ? 'Mapping motion…' : 'Inspecting geometry…', async () => {
      const { readFiles } = await import('./studio/import')
      const input = await readFiles(files, motions ? project : undefined)
      if (motions) {
        update(input.project); changeClip(project.clips.length); moveFrame(0); switchMode('Animate'); open(null)
        notify('Motion mapped. Inspect contacts before exporting.'); return
      }
      const topology = await analyze(input.project.parts)
      setReview({ ...input, topology }); open('review')
    })
  }
  function acceptImport(up: 'Z' | 'Y', yaw: number, height?: number) {
    if (!review) return
    return job('Preparing model…', async () => {
      const p = review.project
      const { orient } = await import('./studio/import')
      replace(p.bones.length ? p : { ...p, parts: orient(p.parts, up, yaw, height) })
      notify(p.bones.length ? 'Model and rig imported' : 'Model ready. Use Auto-rig or add bones manually.')
    })
  }
  function save(format: Format, include: Include) {
    return job(`Exporting ${format.toUpperCase()}…`, async () => {
      const { exportFile, download } = await import('./studio/export')
      const data = await exportFile(project, format, include, clipIndex)
      download(data, `${project.name}.${format}`)
      if (include === 'all' && format === 'glb') changed.current = false
      open(null); notify(`${format.toUpperCase()} exported · ${(data.size / 1024 ** 2).toFixed(2)} MiB`)
    })
  }
  return { project, update, mode, switchMode, tool, selectTool, selected, select, bone, pose, clip, clipIndex, selectClip,
    frame, playing, loop, setLoop, speed, setSpeed, togglePlay, scrub, key, moveKey, updateClip, addClip, createClip, deleteClip,
    display, toggleDisplay, brush, setBrush, picked, setPicked, mirror, setMirror, keepChildren, setKeepChildren,
    fit, setFit, fitBones, pins, pairPins, setPairPins, pinJoint, clearPins: () => setPins(new Map()),
    dialog, open, review, busy, notice, notify, resetCamera, drawer, setDrawer,
    compactTimeline, setCompactTimeline, undo, canUndo: !!past.current.length, canRedo: !!future.current.length,
    transform, parent, renameBone, add, remove, paint, changeWeight, bindRig, loadLibrary, read, acceptImport, save,
    unsaved: changed.current, reset: () => replace(atlas()),
  }
}
export type Studio = ReturnType<typeof useStudio>
