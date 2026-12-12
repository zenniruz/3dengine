import { useEffect, useRef, useState } from 'react'
import { BufferAttribute, CanvasTexture, Color, Texture, TextureLoader, Vector3, SRGBColorSpace } from 'three'
import { matrix, unpack, worldMatrices } from './studio/rig'
import { atlas } from './studio/atlas'
import { editRest, extendBone, insertBone, removeBone, replaceProp, resizedBone } from './studio/edit'
import { addFingerChains } from './studio/fingers'
import type { FingerOptions } from './studio/fingers'
import { addChains, chainDefaults, planChains } from './studio/chains'
import type { ChainKind } from './studio/chains'
import { arcControls, chainGroup, chainRoot, reachChain, spreadPose } from './studio/chainPose'
import { FPS, MAX_BONES, bounds, canParent, defaultFit, humanoid, initialFit, jointName, limit, mirrorIndex, reparent, role, uniqueName } from './studio/rig'
import type { Brush, Display, Fit, Landmarks, Mode, Motion, Part, Point, Project, Skin, Tool, Transform } from './studio/rig'
import { emptyMotion, fitStudioHold, gripAt, holdCurve, keyPose, motionLibrary, poseAt, restoreTracks, retarget, setKey, setPropKey, shiftKey, shiftPropKey } from './studio/motion'
import { editPose, limb, movePose } from './studio/pose'
import type { PoseEdits } from './studio/pose'
import { characterHeight, gripBounds, holdPose, placeProp, remount } from './studio/grip'
import { autoWeights, analyze } from './studio/worker'
import type { Topology } from './studio/skin'
import { copySkin, expandSkinForIndex, fallbackBone, protectTorsoWeights, setInfluence } from './studio/skin'
import { disposeParts } from './studio/scene'
import type { Input } from './studio/import'
import type { Format, Include } from './studio/export'

export type ImportKind = 'import' | 'motion' | 'prop'
export type Dialog = ImportKind | 'review' | 'export' | 'add' | 'fingers' | 'chains' | 'rename' | 'remove' | 'fit' | 'bind' | 'help' | 'reset' | 'clip' | 'newClip' | 'discard' | 'hold' | 'connect' | null
export type Channel = number | 'prop'
export type Pick = { part: number; vertex: number }
// History shares unchanged geometry, motion tracks and skin arrays. Full-mesh
// paint snapshots are the expensive part, especially on large imported models.
function remember(past: Project[], project: Project) {
  past.push(project)
  if (past.length > 35) past.shift()
  const skins = new Set<Skin>(), props = new Set<Part[]>()
  let bytes = 0
  for (let i = past.length - 1; i >= 0; i--) {
    for (const skin of past[i].skins) if (!skins.has(skin)) {
      skins.add(skin)
      bytes += skin.weights.byteLength + skin.joints.byteLength + skin.painted.byteLength
    }
    const prop = past[i].prop
    if (prop && !props.has(prop.parts)) {
      props.add(prop.parts)
      for (const { geometry } of prop.parts) {
        for (const attr of Object.values(geometry.attributes)) bytes += attr.array.byteLength
        bytes += geometry.index?.array.byteLength ?? 0
      }
    }
    if (bytes > 96 * 1024 ** 2) { past.splice(0, i + 1); break }
  }
}
function assets(p: Project) { return p.prop ? [p.parts, p.prop.parts] : [p.parts] }
const initialDisplay: Display = { prop: true, highlight: true, mesh: true, skeleton: true, grid: true, labels: false, wireframe: false }

export function useStudio() {
  const [project, setProject] = useState(atlas)
  const [mode, setMode] = useState<Mode>('Rig')
  const [activeTool, setTool] = useState<Tool>('select')
  const [lockLengths, setLockLengths] = useState(true)
  const [focusProp, setFocusProp] = useState(false)
  const [isolated, setIsolated] = useState(false)
  const [linkPoint, setLinkPoint] = useState<Point | null>(null)
  const [selected, setSelected] = useState(0)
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
  const [chainOptions, setChainOptions] = useState(() => chainDefaults(project, 0, 'Tail'))
  const [linkChains, setLinkChains] = useState(true)
  const [pins, setPins] = useState<Landmarks>(new Map())
  const [pairPins, setPairPins] = useState(true)
  const [dialog, showDialog] = useState<Dialog>(null)
  const [review, setReview] = useState<(Input & { topology?: Topology }) | null>(null)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [resetCamera, setResetCamera] = useState(0)
  const [focus, setFocus] = useState<{ id: Channel; top?: boolean } | null>(null)
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null)
  const [compactTimeline, setCompactTimeline] = useState(false)
  const past = useRef<Project[]>([]), future = useRef<Project[]>([])
  const timer = useRef<number>(0)
  const changed = useRef(false)
  const connecting = dialog === 'connect'
  const editingProp = mode === 'Animate' && !!project.prop && focusProp
  const soloProp = editingProp && isolated && display.prop && !playing
  const locked = mode === 'Animate' && !editingProp && lockLengths
  const pinned = locked && chainRoot(project.bones, selected)
  const tool = (locked && activeTool === 'scale') || (pinned && activeTool === 'translate') ? 'select' : activeTool
  const clip = project.clips[clipIndex]
  const bone = project.bones[selected]
  const pose = mode === 'Animate' && clip ? poseAt(project.bones, clip, frame) : project.bones
  const grip = project.prop && gripAt(project.prop, mode === 'Animate' ? clip : undefined, frame)
  const reflected = mirror && bone ? mirrorIndex(project.bones, selected) : -1
  const fitBones = dialog === 'fit' ? humanoid(bounds(project.parts), fit, pins) : null
  const chainPlan = dialog === 'chains' ? planChains(project, chainOptions) : null
  const previewBones = fitBones ?? chainPlan?.bones
  const group = locked && linkChains ? chainGroup(project.bones, selected) : []
  const arc = group.length ? arcControls(project.bones, pose, group, selected) : null

  function notify(text: string) {
    setNotice(text); window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNotice(''), 3800)
  }
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (changed.current) { e.preventDefault(); e.returnValue = true } }
    window.addEventListener('beforeunload', warn)
    return () => { window.removeEventListener('beforeunload', warn); window.clearTimeout(timer.current) }
  }, [])
  const liveAssets = useRef(new Set<Part[]>())
  useEffect(() => {
    const retained = new Set([project, ...past.current, ...future.current].flatMap(assets))
    const released = [...liveAssets.current].filter(parts => !retained.has(parts))
    if (released.length) disposeParts(released.flat(), [...retained].flat())
    liveAssets.current = retained
  }, [project])
  function select(id: number) {
    setSelected(id)
    if (focusProp) { setFocusProp(false); setIsolated(false); setTool('select') }
  }
  function editProp() {
    play(false); setMode('Animate'); setFocusProp(true)
    if (!editingProp || tool === 'select') setTool('translate')
    setDisplay(d => d.prop ? d : { ...d, prop: true })
    if (drawer === 'left') setDrawer(null)
  }
  function selectProp() {
    if (project.prop) editProp()
    else open('prop')
  }
  function focusPropView() {
    selectProp(); setFocus({ id: 'prop' }); setDrawer(null)
  }
  function toggleSolo() {
    if (!soloProp) focusPropView()
    setIsolated(!soloProp)
  }
  function selectChannel(id: Channel) {
    if (id === 'prop') selectProp()
    else select(id)
  }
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
    setSelected(Math.min(Math.max(0, selected), next.bones.length - 1))
    if (!!project.prop !== !!next.prop) {
      setIsolated(false)
      setFocusProp(mode === 'Animate' && !!next.prop); setTool(next.prop && mode === 'Animate' ? 'translate' : 'select')
      if (next.prop) setDisplay(d => ({ ...d, prop: true }))
    }
    const c = Math.max(0, Math.min(clipIndex, next.clips.length - 1))
    changeClip(c); moveFrame(Math.min(frame, next.clips[c]?.frames ?? 0))
    if (!next.bones.length) setMode('Rig')
  }
  function replace(next: Project) {
    past.current = []; future.current = []; changed.current = false
    setProject(next); select(next.bones.length ? 0 : -1); changeClip(0); moveFrame(0); play(false)
    setMode('Rig'); setTool('select'); setPicked(null); setDisplay(initialDisplay)
    setMirror(false); setKeepChildren(false); setLockLengths(true); setLinkChains(true)
    showDialog(null); setReview(null); setDrawer(null); setResetCamera(n => n + 1)
  }
  function open(value: Dialog) {
    if (value === 'prop' && !bone) { notify('Add a bone before adding a prop.'); return }
    if (value === 'connect') {
      if (!project.prop || project.prop.bone >= 0 || mode === 'Weights') return
      setLinkPoint(null); setIsolated(false)
      setDisplay(d => ({ ...d, prop: true }))
    }
    if ((value === 'add' || value === 'fingers' || value === 'chains') && project.bones.length >= MAX_BONES) { notify(`Limit: ${MAX_BONES} bones.`); return }
    if (value === 'fit') {
      try { setFit(initialFit(project.parts)) }
      catch (e) { notify((e as Error).message); return }
      setPins(new Map()); setMode('Rig'); setTool('select'); setDisplay(d => ({ ...d, mesh: true, wireframe: false }))
    }
    play(false); setDrawer(null); setNotice(''); showDialog(value)
    if (value === null && review) { disposeParts(assets(review.project).flat()); setReview(null) }
  }
  function switchMode(next: Mode) {
    if (next !== 'Rig' && !bone) { notify('Add a bone or use Auto-rig first.'); return }
    play(false); setMode(next); setTool('select'); setFocusProp(false); setIsolated(false); setDrawer(null)
    if (next === 'Weights') setDisplay(d => ({ ...d, mesh: true, wireframe: false }))
  }
  function toggleDisplay(name: keyof Display) {
    if (name === 'mesh' || name === 'skeleton' || name === 'prop') setIsolated(false)
    setDisplay(d => ({ ...d, [name]: !d[name] }))
  }
  function selectTool(value: Tool) {
    if (pinned && value === 'translate') { notify('The chain base stays fixed. Rotate it or drag a lower joint.'); return }
    if (locked && value === 'scale') { notify('Bone lengths are locked in Animate.'); return }
    play(false); setTool(value)
    if (editingProp) setDisplay(d => ({ ...d, prop: true }))
    if (mode === 'Rig') setDisplay(d => ({ ...d, skeleton: true }))
  }
  function updateClip(next: Motion) {
    update({ ...project, clips: project.clips.map((c, i) => i === clipIndex ? next : c) })
  }
  async function projectImage(target: string, sources: Partial<Record<'front' | 'back' | 'left' | 'right' | 'top' | 'bottom', string>>, scale: number, offsetX: number, offsetY: number) {
    const isProp = target.startsWith('prop:')
    const partIndex = Number(target.split(':')[1] ?? 0)
    const sourceParts = isProp ? project.prop?.parts : project.parts
    const part = sourceParts?.[partIndex]
    const names = ['front', 'back', 'left', 'right', 'top', 'bottom'] as const
    const uploaded = names.filter(name => !!sources[name])
    if (!part || !uploaded.length) return
    try {
      const images = await Promise.all(names.map(async name => {
        const image = new Image()
        image.src = sources[name] || sources[uploaded[0]]!
        await image.decode()
        return image
      }))
      const isSingleView = uploaded.length === 1
      let texture: Texture
      if (isSingleView) texture = await new TextureLoader().loadAsync(sources[uploaded[0]]!)
      else {
        const tile = 1024, canvas = document.createElement('canvas')
        canvas.width = tile * 3; canvas.height = tile * 2
        const context = canvas.getContext('2d')!
        images.forEach((image, index) => context.drawImage(image, index % 3 * tile, Math.floor(index / 3) * tile, tile, tile))
        texture = new CanvasTexture(canvas)
      }
      texture.colorSpace = SRGBColorSpace
      texture.flipY = true
      const originalIndex = part.geometry.index
      const geometry = originalIndex ? part.geometry.toNonIndexed() : part.geometry.clone()
      const position = geometry.getAttribute('position')
      if (!position) return
      geometry.computeBoundingBox()
      const box = geometry.boundingBox!
      const min = [box.min.x, box.min.y, box.min.z], span = [box.max.x - box.min.x || 1, box.max.y - box.min.y || 1, box.max.z - box.min.z || 1]
      const uv = new Float32Array(position.count * 2)
      const atlasTile = { front: 0, back: 1, left: 2, right: 3, top: 4, bottom: 5 } as const
      for (let start = 0; start < position.count; start += 3) {
        const a = new Vector3(position.getX(start), position.getY(start), position.getZ(start))
        const b = new Vector3(position.getX(start + 1), position.getY(start + 1), position.getZ(start + 1))
        const c = new Vector3(position.getX(start + 2), position.getY(start + 2), position.getZ(start + 2))
        const normal = b.sub(a).cross(c.sub(a)).normalize()
        const axis = normal.x * normal.x > normal.y * normal.y && normal.x * normal.x > normal.z * normal.z ? 0
          : normal.y * normal.y > normal.z * normal.z ? 1 : 2
        const view = axis === 2 ? (normal.z >= 0 ? 'front' : 'back')
          : axis === 0 ? (normal.x >= 0 ? 'right' : 'left') : (normal.y >= 0 ? 'top' : 'bottom')
        const tileIndex = atlasTile[view], col = tileIndex % 3, row = Math.floor(tileIndex / 3)
        for (let j = 0; j < 3; j++) {
          const i = start + j
          const xNorm = (position.getX(i) - min[0]) / span[0]
          const zNorm = (position.getZ(i) - min[2]) / span[2]
          const normX = view === 'back' || view === 'right' ? 1 - (view === 'back' ? xNorm : zNorm)
            : view === 'left' ? zNorm : xNorm
          const normY = view === 'top' ? 1 - zNorm : view === 'bottom' ? zNorm
            : (position.getY(i) - min[1]) / span[1]
          const px = limit(normX / scale + .5 - .5 / scale + offsetX, .001, .999)
          const py = limit(1 - (normY / scale + .5 - .5 / scale + offsetY), .001, .999)
          uv[i * 2] = isSingleView ? px : (col + px) / 3
          uv[i * 2 + 1] = isSingleView ? py : 1 - (row + py) / 2
        }
      }
      geometry.setAttribute('uv', new BufferAttribute(uv, 2))
      const materials = (Array.isArray(part.material) ? part.material : [part.material]).map(material => {
        const copy = material.clone() as typeof material & { map?: import('three').Texture | null }
        copy.map = texture
        const lit = copy as unknown as { color?: Color; emissive?: Color; emissiveMap?: Texture | null; emissiveIntensity?: number; vertexColors?: boolean; toneMapped?: boolean }
        if (lit.color instanceof Color) lit.color.set(0xffffff)
        if (lit.emissive instanceof Color) {
          lit.emissive.set(0xffffff)
          lit.emissiveMap = texture
          lit.emissiveIntensity = Math.max(lit.emissiveIntensity ?? 0, .35)
        }
        lit.vertexColors = false
        lit.toneMapped = false
        copy.needsUpdate = true
        return copy
      })
      const nextParts = [...sourceParts]
      nextParts[partIndex] = { ...part, geometry, material: Array.isArray(part.material) ? materials : materials[0] }
      if (isProp && project.prop) update({ ...project, prop: { ...project.prop, parts: nextParts } })
      else {
        let skins = project.skins
        const skin = project.skins[partIndex]
        if (originalIndex && skin) {
          skins = [...project.skins]
          skins[partIndex] = expandSkinForIndex(skin, originalIndex)
        }
        update({ ...project, parts: nextParts, skins })
      }
      notify(`Texture applied to ${part.name}.`)
    } catch (error) {
      notify(`Could not load projection image: ${error instanceof Error ? error.message : 'invalid image'}`)
    }
  }
  function selectClip(index: number) {
    if (!project.clips[index]) return
    play(false); setMode('Animate'); changeClip(index); moveFrame(0)
    if (!editingProp) setTool('select')
  }
  function addClip() {
    if (!bone) { notify('A skeleton is needed for animation.'); return }
    open('newClip')
  }
  function createClip(name: string, frames: number) {
    const next = { ...emptyMotion(project.clips), name, frames }
    update({ ...project, clips: [...project.clips, next] })
    changeClip(project.clips.length); moveFrame(0); open(null)
    if (!editingProp) switchMode('Animate')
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
    setMode('Animate'); play(!playing); setIsolated(false)
    if (!editingProp) setTool('select')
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
  function poseGroup(id: number) {
    if (locked && linkChains && project.bones[id].chain) return chainGroup(project.bones, id)
    const chain = locked ? limb(project.bones, id) : null
    const ids = chain ? [chain.upper, chain.bend, chain.end] : [id]
    if (mirror) for (const i of [...ids]) {
      const other = mirrorIndex(project.bones, i)
      if (other >= 0 && !ids.includes(other)) ids.push(other)
    }
    return ids
  }
  const restoreIds = clip && bone && mode === 'Animate' && !editingProp ? poseGroup(selected).filter(i => clip.layers?.[i]) : []
  function restoreMotion() {
    if (restoreIds.length) updateClip(restoreTracks(clip, restoreIds))
  }
  // Moving or deleting a hand/foot pose from its endpoint also acts on its
  // keyed IK parents, never on unrelated source keys sharing the same frame.
  function keyedGroup(id: number, at: number) {
    if (!clip.layers?.[id]) {
      if (locked && linkChains && project.bones[id].chain && !clip.poseMode) {
        return poseGroup(id).filter(i => clip.tracks[i]?.some(k => k.frame === at))
      }
      return [id]
    }
    return poseGroup(id).filter(i => clip.layers?.[i] && clip.tracks[i].some(k => k.frame === at))
  }
  function key(remove = false, track?: Channel) {
    const id = track ?? (editingProp ? 'prop' : selected)
    if (!clip) { notify('Choose a clip first.'); return }
    if (id === 'prop') {
      if (!project.prop || (remove && !clip.propKeys?.some(k => k.frame === frame))) return
      editProp()
      updateClip(setPropKey(clip, frame, remove ? undefined : gripAt(project.prop, clip, frame)))
      return
    }
    if (!project.bones[id]) return
    setMode('Animate'); play(false)
    if (remove) {
      if (!clip.tracks[id]?.some(k => k.frame === frame)) return
      const ids = keyedGroup(id, frame)
      updateClip(ids.reduce((c,i) => setKey(c, i, frame), clip))
    } else {
      const ids = track === undefined || clip.poseMode ? poseGroup(id) : [id]
      const current = mode === 'Animate' ? pose : poseAt(project.bones, clip, frame)
      updateClip(keyPose(clip, project.bones, frame, new Map(ids.map(i => [i, current[i]]))))
    }
  }
  function moveKey(id: Channel, from: number, to: number) {
    if (!clip || from === to) return
    updateClip(id === 'prop' ? shiftPropKey(clip, from, to)
      : keyedGroup(id, from).reduce((c,i) => shiftKey(c, i, from, to), clip))
    selectChannel(id); scrub(to)
  }
  function removeKeyAt(id: Channel, at: number) {
    if (!clip) return
    if (id === 'prop') updateClip(setPropKey(clip, at))
    else {
      const ids = keyedGroup(id, at).filter(i => clip.tracks[i]?.some(k => k.frame === at))
      if (ids.length) updateClip(ids.reduce((c, i) => setKey(c, i, at), clip))
    }
  }
  function duplicateKey(id: Channel, from: number, to: number) {
    if (!clip || from === to) return
    const destination = limit(Math.round(to), 0, clip.frames)
    if (id === 'prop') {
      const source = clip.propKeys?.find(k => k.frame === from)
      if (source) updateClip(setPropKey(clip, destination, source))
    } else {
      const ids = keyedGroup(id, from)
      const next = ids.reduce((c, i) => {
        const source = c.tracks[i]?.find(k => k.frame === from)
        return source ? setKey(c, i, destination, source) : c
      }, clip)
      updateClip(next)
    }
    selectChannel(id); scrub(destination)
  }
  function targetPose(id: number, target: Point) {
    // Dragging a chain must not pivot the hips or chest at its attachment.
    if (chainRoot(project.bones, id)) return new Map<number, Transform>()
    if (linkChains && project.bones[id].chain) return reachChain(project.bones, pose, chainGroup(project.bones, id), id, target)
    return movePose(project.bones, pose, id, target, mirror, project.prop?.bone === id)
  }
  function localPose(local: Transform) {
    const edits = editPose(project.bones, pose, selected, local, mirror && !group.length, locked)
    return group.length ? spreadPose(project.bones, pose, group, edits) : edits
  }
  function commitPose(edits: PoseEdits, channel?: keyof Transform | 'all') {
    if (!clip) { notify('Create a clip first.'); return }
    if (!edits.size) return
    updateClip(keyPose(clip, project.bones, frame, edits, channel))
  }
  function resetPose() {
    const edits: PoseEdits = new Map([[selected, bone]])
    if (group.length) for (const i of group) edits.set(i, project.bones[i])
    else if (reflected >= 0) edits.set(reflected, project.bones[reflected])
    commitPose(edits, 'all')
  }
  function restPose(id: number, local: Transform) {
    return editRest(project.bones, id, local, mirror ? mirrorIndex(project.bones, id) : -1, keepChildren)
  }
  function transform(local: Transform, channel?: keyof Transform) {
    if (!bone) return
    if (!locked && local.scale.some(n => n < .001 || !Number.isFinite(n))) { notify('Scale must be positive.'); return }
    if (editingProp && project.prop) {
      // Start with a reusable fit. After the first prop key, editing in this
      // clip auto-keys the object, not its parent or the shared grip.
      if (clip) updateClip(setPropKey(clip, frame, local))
      else update({ ...project, prop: { ...project.prop, grip: local } })
      if (!display.prop) setDisplay(d => ({ ...d, prop: true }))
    } else if (mode === 'Animate') {
      commitPose(localPose(local), channel)
    } else {
      update({ ...project, bones: restPose(selected, local) })
    }
  }
  function addProp(name: string, parts: Part[], near = -1) {
    // Adding a prop opens Animate, even from the rest-pose workspace.
    const current = clip ? poseAt(project.bones, clip, frame) : project.bones
    const prop = placeProp(project, current, name, parts, near)
    update(replaceProp(project, prop)); editProp(); setTool('translate'); setIsolated(false)
    // A model dropped on the main canvas can also be kept from Review.
    // Its parts now belong to the prop; closing must not dispose them.
    setReview(null); showDialog(null); setDrawer(null)
    notify(`${name} is free. Position the prop and hand, then choose Connect.`)
  }
  const propCenter = connecting && project.prop ? gripBounds(project.prop).getCenter(new Vector3()).toArray() : null
  function connectProp(id: number) {
    if (!project.prop || id === project.prop.bone || (id >= 0 && (!connecting || !linkPoint || !project.bones[id]))) return
    try {
      const held = project.prop!
      const staged = held.pickedPoint && held.pickedBone !== undefined && held.pickedBone >= 0
        ? { ...project, prop: { ...held, bone: held.pickedBone, socket: unpack(worldMatrices(project.bones, pose)[held.pickedBone].clone().invert().multiply(matrix(held.socket))) } }
        : project
      const prop = remount(staged, pose, id, id < 0 ? undefined : linkPoint!, grip)
      update({ ...project, prop })
      if (id >= 0) {
        setSelected(id); setTool('select'); setFocusProp(mode === 'Animate')
        setDisplay(d => ({ ...d, skeleton: true }))
      }
      setLinkPoint(null); open(null)
      notify(id < 0 ? `${prop.name} disconnected · Free in scene` : `${prop.name} connected to ${project.bones[id].name}`)
    } catch (e) { notify((e as Error).message) }
  }
  function removeProp() {
    update(replaceProp(project)); select(selected); setDisplay(d => ({ ...d, prop: true }))
  }
  function keyHold(wholeClip = false) {
    if (!clip || !project.prop || !grip) return
    const { bones, parts, prop } = project, height = characterHeight(parts)
    const message = 'Attach to a hand on a rig with two arm chains ending in Hand_L and Hand_R or equivalent names.'
    if (wholeClip) return job('Fitting hands…', async () => {
      const next = fitStudioHold(bones, height, clip, prop)
      if (next === clip) throw new Error(message)
      updateClip(next); open(null); notify(`Hands fitted to ${prop.name} throughout ${clip.name}.`)
    })
    const edits = holdPose(bones, pose, height, { ...holdCurve(clip.name, frame / clip.frames), prop: { ...prop, grip } })
    if (!edits.size) { notify(message); return }
    commitPose(edits); notify(`Hold pose keyed at frame ${frame}.`)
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
  function focusJoint() {
    if (!bone) return
    setFocus({ id: selected }); setDrawer(null)
  }
  function resizeBone(length: number) {
    if (mode !== 'Rig' || !bone || bone.parent < 0 || length <= 0) return
    transform(resizedBone(project.bones, selected, limit(length, .0001, 1e6)))
  }
  function finishAdd(next: Project, tool: Tool, id = project.bones.length) {
    update(next); select(id); setMode('Rig'); setTool(tool)
    setPicked(null); setDisplay(d => ({ ...d, skeleton: true })); open(null)
  }
  function add(name: string, parent: number, length?: number) {
    finishAdd(insertBone(project, name, parent, length), 'translate')
    notify('Bone added. Paint or calculate weights after placement.')
  }
  function extend() {
    if (!bone || mode !== 'Rig') return
    try {
      const next = extendBone(project, selected, mirror)
      finishAdd(next, 'select')
      notify(`${next.bones.length - project.bones.length === 2 ? 'Paired bones' : 'Bone'} added. Drag the tip or edit Length.`)
    } catch (e) { notify((e as Error).message) }
  }
  function fingers(options: FingerOptions) {
    try {
      const result = addFingerChains(project, options)
      finishAdd(result.project, 'select')
      setFocus({ id: project.bones.length, top: result.top })
      notify(`${result.total} joints added. ${result.weighted ? 'Check Weights, then press F for the full rig.' : 'Paint or calculate weights to connect them to the mesh.'}`)
    } catch (e) { notify((e as Error).message) }
  }
  function startChains(kind: ChainKind) {
    if (!bone) return
    setChainOptions(chainDefaults(project, selected, kind)); open('chains')
  }
  function createChains() {
    try {
      const result = addChains(project, chainOptions)
      finishAdd(result.project, 'select', result.selected)
      setLinkChains(true)
      notify(`${chainOptions.kind} added. ${result.weighted ? 'In Animate, drag the tip or adjust Bend and Sway.' : 'Paint or bind weights to deform a mesh.'}`)
    } catch (e) { notify((e as Error).message) }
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
      protectTorsoWeights(bones, project.parts, skins)
      const clips = fitBones ? motionLibrary(bones, bounds(project.parts).getSize(new Vector3()).y) : project.clips
      let prop = project.prop
      if (fitBones && prop && prop.bone >= 0) {
        const hand = role(project.bones[prop.bone].name)
        const bone = bones.findIndex(b => role(b.name) === hand)
        // Preserve a hand-placed mount rather than auto-fitting it again.
        prop = bone < 0 ? undefined : remount({ ...project, bones, prop: { ...prop, bone: prop.pickedBone ?? prop.bone } }, bones, bone)
      }
      update({ ...project, bones, skins, clips, prop })
      if (fitBones) { select(0); changeClip(0); moveFrame(0); setMode('Rig'); setTool('select'); setDisplay(initialDisplay) }
      setPicked(null); open(null); notify('Weights bound. Preview a clip to check deformation.')
    })
  }
  function loadLibrary() {
    try {
      const box = bounds(project.parts), size = box.getSize(new Vector3())
      const source = humanoid(box, initialFit(project.parts))
      const library = motionLibrary(source, size.y).map(c => fitStudioHold(project.bones, size.y, retarget(source, project.bones, c)))
      const clips = project.clips.slice()
      for (const c of library) clips.push({ ...c, name: uniqueName(c.name, clips.map(k => k.name)) })
      update({ ...project, clips }); changeClip(project.clips.length); moveFrame(0); switchMode('Animate'); open(null)
      notify('Nine motions mapped by bone name. Check joint alignment and contacts.')
    } catch (e) { notify((e as Error).message) }
  }
  function read(files: File[], kind: ImportKind = 'import', near = -1) {
    return job(kind === 'motion' ? 'Mapping motion…' : kind === 'prop' ? 'Preparing prop…' : 'Inspecting geometry…', async () => {
      const { readFiles } = await import('./studio/import')
      const input = await readFiles(files, kind === 'motion' ? project : kind === 'prop' ? 'prop' : undefined)
      if (kind === 'prop') return addProp(input.project.name, input.project.parts, near)
      if (kind === 'motion') {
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
  function save(format: Format, include: Include, withProp = true) {
    return job(`Exporting ${format.toUpperCase()}…`, async () => {
      const { exportFile, download } = await import('./studio/export')
      const data = await exportFile(withProp ? project : { ...project, prop: undefined }, format, include, clipIndex)
      download(data, `${project.name}.${format}`)
      if (include === 'all' && format === 'glb' && (withProp || !project.prop)) changed.current = false
      open(null); notify(`${format.toUpperCase()} exported · ${(data.size / 1024 ** 2).toFixed(2)} MiB`)
    })
  }
  return { project, update, mode, switchMode, tool, selectTool, selected, select, bone, pose, clip, clipIndex, selectClip,
    frame, playing, loop, setLoop, speed, setSpeed, togglePlay, scrub, key, moveKey, duplicateKey, removeKeyAt, projectImage, updateClip, addClip, createClip, deleteClip,
    display, toggleDisplay, brush, setBrush, picked, setPicked, mirror, setMirror, keepChildren, setKeepChildren,
    previewBones, chainOptions, setChainOptions, chainPlan, startChains, createChains, linkChains, setLinkChains, arc, pinned,
    fit, setFit, fitBones, pins, pairPins, setPairPins, pinJoint, clearPins: () => setPins(new Map()),
    dialog, open, review, busy, notice, notify, resetCamera, drawer, setDrawer,
    focus, focusJoint, restPose, resizeBone, extend, fingers, compactTimeline, setCompactTimeline, undo, canUndo: !!past.current.length, canRedo: !!future.current.length,
    editingProp, grip, selectProp, focusPropView, soloProp, toggleSolo, selectChannel, addProp, removeProp, keyHold,
    connecting, propCenter, linkPoint, setLinkPoint, connectProp,
    locked, toggleLock: () => { setLockLengths(!lockLengths); setTool('select') },
    restoreMotion, canRestore: !!restoreIds.length, targetPose, localPose, commitPose, resetPose, transform, parent, renameBone, add, remove, paint, changeWeight, bindRig, loadLibrary, read, acceptImport, save,
    unsaved: changed.current, reset: () => replace(atlas()),
  }
}
export type Studio = ReturnType<typeof useStudio>
