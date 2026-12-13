import {
  ACESFilmicToneMapping, DoubleSide, MeshBasicMaterial, MeshStandardMaterial, Object3D, PCFShadowMap, PerspectiveCamera, Plane,
  Raycaster, Scene, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import type { Channel, Studio, Pick } from '../useStudio'
import { bounds, vec, worldMatrices } from '../studio/rig'
import { resolvedKeys } from '../studio/motion'
import type { Joint, Point, Skin } from '../studio/rig'
import type { PoseEdits } from '../studio/pose'
import { chainRoot } from '../studio/chainPose'
import { gripBounds } from '../studio/grip'
import { copySkin } from '../studio/skin'
import { assemble, localOf, setLocal, setSkin } from '../studio/scene'
import { stage } from './stage'
import { propHighlight, propLayer } from './highlight'
import { dab, showHeat } from './paint'
import { directions, distance, drawAxes, drawBones, drawProp, drawPropLink, projectToCanvas } from './overlay'
import type { ViewName, XY } from './overlay'

/** Imperative resources live for the lifetime of the viewport, not a React frame. */
export class Viewport {
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new PerspectiveCamera(29, 1, .01, 100)
  private orbit: OrbitControls
  private gizmo: TransformControls
  private floor = stage()
  private highlight = propHighlight()
  private actor?: ReturnType<typeof assemble>
  private heat = new MeshStandardMaterial({ vertexColors: true, roughness: .9, side: DoubleSide })
  private wire = new MeshBasicMaterial({ color: 0x91accc, wireframe: true })
  private ctx: CanvasRenderingContext2D
  private width = 1
  private height = 1
  private size = 2
  private ratio = 1
  private resize: ResizeObserver
  private pending = 0
  private state!: Studio
  private points: ReturnType<typeof projectToCanvas>[] = []
  private axes: ReturnType<typeof drawAxes> = []
  private ray = new Raycaster()
  private pointer?: XY
  private hover = -1
  private hoverProp = false
  private linkDrag?: { start: XY; pointer: number }
  private stroke?: Skin[]
  private picked?: Pick
  private drag?: { id: Channel; plane: Plane; offset: Vector3; start: XY; pin: boolean; rest?: Joint[] }
  private target = new Object3D()
  private edits?: PoseEdits
  private moved = false
  private center = new Vector3()
  private autoFrame = true
  private activeView: ViewName = 'Perspective'
  private nameView: (name: ViewName) => void
  private texturePaint?: { target: string; mode: 'highlight' | 'shine'; radius: number; active: boolean; stroke?: { canvas: HTMLCanvasElement; data: ImageData }; undo?: { canvas: HTMLCanvasElement; data: ImageData } }

  constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, nameView: (name: ViewName) => void) {
    this.nameView = nameView
    this.ctx = overlay.getContext('2d')!
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.08
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = PCFShadowMap
    this.scene.add(this.floor.group, this.highlight.quad)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.enableDamping = true; this.orbit.dampingFactor = .15
    this.orbit.addEventListener('change', this.redraw)
    this.orbit.addEventListener('start', () => {
      if (this.gizmo.axis) return
      this.autoFrame = false; this.activeView = 'Perspective'; nameView('Perspective')
    })
    this.gizmo = new TransformControls(this.camera, canvas)
    this.gizmo.size = .8
    this.gizmo.addEventListener('change', this.redraw)
    this.gizmo.addEventListener('dragging-changed', event => { this.orbit.enabled = !event.value })
    this.gizmo.addEventListener('objectChange', () => {
      if (!this.actor) return
      this.moved = true
      const s = this.state
      if (s.mode === 'Rig') {
        this.actor.root.updateMatrixWorld(true); this.actor.skeleton?.calculateInverses()
      } else if (s.locked) {
        this.edits = s.tool === 'translate' ? s.targetPose(s.selected, this.target.position.toArray())
          : s.localPose(localOf(this.actor.bones[s.selected]))
        this.applyPose(this.edits)
      }
      this.redraw()
    })
    this.gizmo.addEventListener('mouseUp', () => {
      const s = this.state, node = s.editingProp ? this.actor?.grip : this.actor?.bones[s.selected]
      if (this.moved && node) {
        if (this.edits) s.commitPose(this.edits, s.tool === 'translate' && s.bone.parent < 0 ? 'position' : 'rotation')
        else s.transform(localOf(node), s.tool === 'translate' ? 'position' : s.tool === 'scale' ? 'scale' : 'rotation')
      }
      this.finishDrag()
    })
    this.scene.add(this.gizmo.getHelper(), this.target)
    this.resize = new ResizeObserver(() => {
      const { width, height } = canvas.getBoundingClientRect()
      if (!width || !height || !this.state) return
      const first = this.width === 1
      this.width = width; this.height = height; this.ratio = Math.min(2, window.devicePixelRatio || 1)
      this.renderer.setPixelRatio(this.ratio); this.renderer.setSize(width, height, false)
      overlay.width = Math.round(width * this.ratio); overlay.height = Math.round(height * this.ratio)
      this.ctx.setTransform(this.ratio,0,0,this.ratio,0,0)
      this.camera.aspect = width / height; this.camera.updateProjectionMatrix()
      if (first || this.autoFrame) this.frame()
      this.redraw()
    })
    this.resize.observe(canvas)
    canvas.addEventListener('pointerdown', this.down, true)
    canvas.addEventListener('pointermove', this.move, true)
    canvas.addEventListener('pointerup', this.up, true)
    canvas.addEventListener('pointercancel', this.up, true)
    canvas.addEventListener('pointerleave', this.leave)
    window.addEventListener('rigflow-texture-paint', this.texturePaintConfig as EventListener)
  }

  private texturePaintConfig = (event: CustomEvent) => {
    const detail = event.detail as { target: string; mode: 'highlight' | 'shine'; radius: number; active: boolean; action?: 'undo' }
    if (detail.action === 'undo') { this.undoTextureStroke(); return }
    const existing = this.texturePaint
    this.texturePaint = { ...detail, undo: existing?.undo }
    this.renderer.domElement.style.cursor = detail.active ? 'crosshair' : 'default'
  }
  private textureDab(point: XY) {
    const paint = this.texturePaint
    if (!paint?.active || !this.actor) return false
    this.aimRay(point)
    const isProp = paint.target.startsWith('prop:')
    const index = Number(paint.target.split(':')[1] ?? 0)
    const meshes = isProp ? this.actor.propMeshes : this.actor.meshes
    const targetMesh = meshes[index]
    if (!targetMesh) return true
    const hit = this.ray.intersectObject(targetMesh, false)
      .find(item => item.uv && item.face)
    if (!hit?.uv) return true
    const meshIndex = meshes.indexOf(hit.object as typeof meshes[number])
    const part = (isProp ? this.state.project.prop?.parts : this.state.project.parts)?.[meshIndex]
    if (!part) return true
    const materials = Array.isArray(part.material) ? part.material : [part.material]
    const map = (materials[0] as typeof materials[number] & { map?: import('three').Texture | null }).map
    const canvas = map?.image
    if (!(canvas instanceof HTMLCanvasElement)) return true
    const ctx = canvas.getContext('2d')
    if (!ctx) return true
    const u = hit.uv.x * canvas.width, v = (1-hit.uv.y) * canvas.height
    const radius = Math.max(3, paint.radius)
    if (!paint.stroke) paint.stroke = { canvas, data: ctx.getImageData(0,0,canvas.width,canvas.height) }
    ctx.save(); ctx.beginPath(); ctx.arc(u,v,radius,0,Math.PI*2)
    if (paint.mode === 'highlight') { ctx.fillStyle = 'rgba(255,48,112,.78)'; ctx.fill() }
    else {
      ctx.clip(); ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = 'rgba(255,255,255,.72)'; ctx.fillRect(u-radius,v-radius,radius*2,radius*2)
    }
    ctx.restore(); map!.needsUpdate = true
    return true
  }
  private finishTextureStroke = () => {
    const paint = this.texturePaint, stroke = paint?.stroke
    if (!paint || !stroke) return
    paint.undo = stroke
    paint.stroke = undefined
  }
  private undoTextureStroke = () => {
    const paint = this.texturePaint, undo = paint?.undo
    if (!paint || !undo) return
    undo.canvas.getContext('2d')?.putImageData(undo.data,0,0)
    const part = (paint.target.startsWith('prop:') ? this.state.project.prop?.parts : this.state.project.parts)?.[Number(paint.target.split(':')[1] ?? 0)]
    const material = part && (Array.isArray(part.material) ? part.material[0] : part.material)
    const map = material && (material as typeof material & { map?: import('three').Texture | null }).map
    if (map) map.needsUpdate = true
    paint.undo = undefined
  }

  sync(state: Studio) {
    const old = this.state; this.state = state
    const p = state.project
    const newModel = !old || old.resetCamera !== state.resetCamera
    const changed = newModel || old.project.parts !== p.parts || p.bones !== old.project.bones
    const reskin = changed || old.project.skins !== p.skins
    const prop = changed || old.project.prop !== p.prop
    const appearance = prop || reskin || old.mode !== state.mode || old.selected !== state.selected || old.display !== state.display
      || !!old.previewBones !== !!state.previewBones || old.soloProp !== state.soloProp || old.clipIndex !== state.clipIndex || old.clip?.propEnabled !== state.clip?.propEnabled
    const controls = prop || old.tool !== state.tool || old.selected !== state.selected || old.mode !== state.mode
      || old.playing !== state.playing || old.dialog !== state.dialog || old.linkPoint !== state.linkPoint || !!old.clip !== !!state.clip
      || old.editingProp !== state.editingProp || old.locked !== state.locked || old.display.prop !== state.display.prop
    const motion = newModel || old.mode !== state.mode || old.clipIndex !== state.clipIndex
    const focus = state.focus && state.focus !== old?.focus ? state.focus : null
    if (!focus && !appearance && !controls && !motion && state.frame === old.frame && state.clip === old.clip
        && state.previewBones === old.previewBones && state.brush === old.brush) return
    if (this.drag && (this.drag.pin ? !state.fitBones : changed
      || (this.drag.id === 'prop' ? prop || !state.editingProp || !state.display.prop : state.selected !== this.drag.id || state.editingProp)
      || state.mode !== old.mode || state.tool !== old.tool || state.locked !== old.locked
      || state.frame !== old.frame || state.clip !== old.clip || state.playing || state.dialog)) this.clearDrag()
    if (this.gizmo.dragging && (controls || state.frame !== old.frame || state.clip !== old.clip)) this.cancelGizmo()
    if (!state.connecting) this.linkDrag = undefined
    if (this.stroke && (reskin || old.selected !== state.selected || old.mode !== state.mode || state.dialog)) this.stroke = undefined
    if (changed) {
      this.gizmo.detach()
      if (this.actor) { this.scene.remove(this.actor.root); this.actor.dispose() }
      this.actor = assemble(p)
      this.scene.add(this.actor.root)
      for (const m of this.actor.meshes) { m.castShadow = true; m.receiveShadow = true }
      if (newModel) this.frame('Perspective')
    }
    if (!this.actor) return
    if (prop && !changed) this.actor.setProp(p.prop)
    if (state.chainPlan && (!old?.chainPlan || old.chainOptions.kind !== state.chainOptions.kind)) this.frame('Perspective')
    else if (old?.chainPlan && !state.chainPlan && !newModel) this.autoFrame = false
    else if (!newModel && this.autoFrame && (motion || state.chainPlan)) this.frame()
    if (appearance) {
      this.actor.socket.visible = state.display.prop && state.mode !== 'Weights' && !state.previewBones && state.clip?.propEnabled !== false
      this.actor.propMeshes.forEach((m, i) => {
        m.layers.enable(propLayer)
        m.castShadow = m.receiveShadow = true
        m.material = state.display.wireframe ? this.wire : p.prop!.parts[i].material
      })
      this.actor.meshes.forEach((m,i) => {
        if (reskin && !changed && p.skins[i]) setSkin(m, p.skins[i])
        if (state.mode === 'Weights' && !m.geometry.attributes.normal) m.geometry.computeVertexNormals()
        m.visible = state.display.mesh && !state.soloProp
        m.material = state.mode === 'Weights' ? this.heat : state.display.wireframe ? this.wire : p.parts[i].material
        if (state.mode !== 'Weights' && m.geometry.hasAttribute('paint')) {
          const color = p.parts[i].geometry.attributes.color
          if (color) m.geometry.setAttribute('color', color)
          else m.geometry.deleteAttribute('color')
        }
      })
      this.floor.grid.visible = state.display.grid
      this.floor.shadow.visible = this.floor.contact.visible = state.display.mesh && !state.soloProp
      if (state.mode === 'Weights' && state.bone) showHeat(this.actor.meshes, p.skins, state.selected)
    }
    if (controls) {
      this.hover = -1; this.hoverProp = false; this.gizmo.axis = null
      if (state.connecting || old?.connecting) {
        this.pointer = undefined
        this.renderer.domElement.style.cursor = state.connecting ? 'crosshair' : 'default'
      }
      // With length locking, translation moves a world-space target, never a
      // bone. Even mid-drag the skinned mesh sees only solved rotations.
      const node = state.editingProp ? this.actor.grip : state.locked && state.tool === 'translate'
        ? this.target : this.actor.bones[state.selected]
      if (state.tool === 'select' || !node || state.playing || state.dialog || state.mode === 'Weights'
        || (state.mode === 'Animate' && (state.editingProp ? !state.display.prop : !state.clip))) this.gizmo.detach()
      else {
        this.gizmo.setMode(state.tool); this.gizmo.setSpace(state.tool === 'translate' ? 'world' : 'local')
        this.gizmo.attach(node)
      }
    }
    if (!this.gizmo.dragging) this.applyPose(this.edits)
    if (focus) this.focusJoint(focus.id, focus.top)
    this.redraw()
  }
  private applyPose(edits?: PoseEdits) {
    if (!this.actor) return
    const s = this.state
    const pose = this.drag?.rest ?? s.pose
    this.actor.bones.forEach((node,i) => setLocal(node, edits?.get(i) ?? pose[i]))
    if (s.grip && this.drag?.id !== 'prop') setLocal(this.actor.grip, s.grip)
    this.actor.root.updateMatrixWorld(true)
    if (s.mode === 'Rig') this.actor.skeleton?.calculateInverses()
    if (!edits && s.bone) this.target.position.setFromMatrixPosition(this.actor.bones[s.selected].matrixWorld)
  }
  private clearDrag() {
    this.edits = undefined; this.drag = undefined; this.moved = false
  }
  private cancelGizmo() {
    // Clear the axis first: pointerUp would otherwise fire our commit handler.
    this.gizmo.axis = null; this.gizmo.pointerUp(null); this.clearDrag()
  }
  cancelTransform() {
    if (this.gizmo.dragging) this.cancelGizmo()
    else if (this.drag && !this.drag.pin) this.clearDrag()
    else return false
    this.applyPose(); this.redraw()
    return true
  }
  private finishDrag() {
    this.clearDrag(); this.applyPose(); this.redraw()
  }
  frame(view: ViewName = this.activeView) {
    const box = bounds(this.state.project.parts), extents = box.getSize(new Vector3())
    this.center = box.getCenter(new Vector3())
    this.size = Math.max(extents.y, extents.x, extents.z) || 1
    this.floor.group.position.set(this.center.x, box.min.y, this.center.z)
    this.floor.group.scale.setScalar(this.size / 2)
    this.floor.key.shadow.camera.near = this.size * .01; this.floor.key.shadow.camera.far = this.size * 6
    this.floor.key.shadow.camera.left = this.floor.key.shadow.camera.bottom = -this.size
    this.floor.key.shadow.camera.top = this.floor.key.shadow.camera.right = this.size
    this.floor.key.shadow.camera.updateProjectionMatrix(); this.floor.key.shadow.normalBias = .0045 * this.size
    // Leave room for upward root motion (e.g. Jump), without taking the camera
    // away from a user who has manually orbited, panned or zoomed.
    let lift = 0
    if (this.state.mode === 'Animate' && this.state.clip) {
      this.state.project.bones.forEach((bone, id) => {
        if (bone.parent === -1) for (const key of resolvedKeys(this.state.clip, id)) lift = Math.max(lift, key.position[1])
      })
    }
    if (lift < .05 * this.size || lift > this.size * 2) lift = 0
    const rig = this.state.previewBones ?? this.state.project.bones
    if (rig.some(b => b.chain)) {
      const world = worldMatrices(rig)
      rig.forEach((b,i) => { if (b.chain) box.expandByPoint(new Vector3().setFromMatrixPosition(world[i])) })
      box.getSize(extents)
    }
    const target = box.getCenter(new Vector3()); target.y += lift / 2
    const fit = Math.max((Math.max(...extents.toArray()) + lift) / .86, Math.max(extents.x, extents.z) / (.77 * this.camera.aspect))
    const distance = fit / (2 * Math.tan(this.camera.fov * Math.PI / 360))
    this.orbit.target.copy(target); this.autoFrame = true
    this.orbit.minDistance = this.size * .12; this.orbit.maxDistance = this.size * 16
    this.camera.near = this.size * .005; this.camera.far = this.size * 50; this.camera.updateProjectionMatrix()
    const direction = new Vector3(...directions[view])
    if (view === 'Perspective' && this.state.chainPlan) {
      if (this.state.chainOptions.kind === 'Tail') direction.set(1, .18, -.6)
      else direction.set(.43, .15, -1)
    }
    this.camera.position.copy(target).addScaledVector(direction.normalize(), distance)
    this.orbit.update(); this.activeView = view; this.nameView(view); this.redraw()
  }
  private focusJoint(id: Channel, top?: boolean) {
    const node = id === 'prop' ? this.actor?.grip : this.actor?.bones[id]
    if (!node) return
    // Preserve the orbit when focusing manually. For new finger chains look
    // across the open palm, where the tiny joints are easiest to distinguish.
    this.autoFrame = false
    const direction = top === undefined ? this.camera.position.clone().sub(this.orbit.target)
      : top ? new Vector3(0, 1, .08) : new Vector3(0, 0, 1)
    const target = this.orbit.target.setFromMatrixPosition(node.matrixWorld)
    let distance = this.size * .42
    if (id === 'prop' && this.state.project.prop) {
      const box = gripBounds(this.state.project.prop).applyMatrix4(node.matrixWorld)
      box.getCenter(target); distance = box.getSize(new Vector3()).length() * 3
    }
    this.camera.position.copy(target).addScaledVector(direction.normalize(), distance / Math.min(1, this.camera.aspect))
    this.orbit.update(); this.activeView = 'Perspective'; this.nameView('Perspective'); this.redraw()
  }
  zoom(inward: boolean) {
    this.autoFrame = false
    const target = this.orbit.target
    this.camera.position.sub(target).multiplyScalar(inward ? .81 : 1.23).add(target)
    this.orbit.update(); this.redraw()
  }
  private redraw = () => {
    if (!this.pending) this.pending = requestAnimationFrame(() => {
      this.pending = 0
      this.orbit.update()
      const highlight = this.state.project.prop && this.actor?.socket.visible && this.state.display.highlight
      this.highlight.prepare(this.renderer, this.camera, highlight ? this.actor!.root : undefined)
      this.renderer.render(this.scene, this.camera)
      this.overlay()
    })
  }
  private overlay() {
    if (!this.actor) return
    const ctx = this.ctx, s = this.state
    ctx.clearRect(0, 0, this.width, this.height)
    this.points = []
    if (s.previewBones || s.connecting || (s.display.skeleton && !s.soloProp)) {
      const nodes = s.previewBones ?? s.project.bones
      const matrices = s.previewBones ? worldMatrices(s.previewBones) : this.actor.bones.map(b => b.matrixWorld)
      this.points = matrices.map(m => projectToCanvas(new Vector3().setFromMatrixPosition(m), this.camera, this.width, this.height))
      const active = s.editingProp || s.connecting ? -1 : s.selected
      ctx.save()
      const pickingProp = s.connecting ? !s.linkPoint : s.editingProp && !s.playing && s.display.prop && this.hover < 0
      if (pickingProp) ctx.globalAlpha = .38
      drawBones(ctx, this.points, nodes, s.previewBones ? -1 : active, this.hover, s.display.labels, s.fitBones ? s.pins : undefined, s.chainPlan?.start)
      ctx.restore()
      if (this.edits && (this.drag || s.tool === 'translate')) {
        const goal = projectToCanvas(this.target.position, this.camera, this.width, this.height)
        const actual = this.points[active]
        if (actual?.visible && distance(actual, goal) > 9) {
          ctx.save(); ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffa063'
          ctx.beginPath(); ctx.moveTo(actual.x, actual.y); ctx.lineTo(goal.x, goal.y); ctx.stroke(); ctx.restore()
        }
      }
    }
    if (s.project.prop && this.actor.socket.visible && this.points.length) {
      if (s.connecting) {
        const pin = this.propPoint(s.linkPoint ?? s.propCenter!)
        const bone = this.points[this.hover]
        const end = s.linkPoint ? bone ?? this.pointer : undefined
        if (pin.visible) drawPropLink(ctx, pin, end, true, true, !!bone)
      } else if (s.project.prop.bone >= 0) {
        const pin = this.propPoint([0,0,0]), bone = this.points[s.project.prop.bone]
        const active = s.editingProp || this.hoverProp || s.selected === s.project.prop.bone
        if (pin.visible && bone?.visible) drawPropLink(ctx, pin, bone, active, false, true)
      }
    }
    if (!s.connecting && (s.editingProp || this.hoverProp) && !s.playing && s.project.prop && this.actor.socket.visible) {
      const { min, max } = gripBounds(s.project.prop), points = []
      for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
        const world = new Vector3(x, y, z).applyMatrix4(this.actor.grip.matrixWorld)
        points.push(projectToCanvas(world, this.camera, this.width, this.height))
      }
      if (points.every(p => p.visible)) drawProp(ctx, points, s.editingProp)
    }
    this.axes = drawAxes(ctx, this.camera, this.width)
    if (s.mode === 'Weights' && this.pointer && this.hover < 0) {
      ctx.beginPath(); ctx.arc(this.pointer.x, this.pointer.y, s.brush.radius, 0, Math.PI * 2)
      ctx.strokeStyle = '#ffffffdf'; ctx.lineWidth = 1.2; ctx.stroke()
      ctx.fillStyle = '#ffffff11'; ctx.fill()
    }
  }
  private coords(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  private hitBone(p: XY) {
    let id = -1, closest = this.state.connecting ? 13 : 10
    this.points.forEach((v, i) => {
      const d = distance(v,p)
      if (v.visible && d < closest) { id = i; closest = d }
    })
    // Prefer the joint itself; also make the drawn bone shaft selectable.
    // In paint mode the extra hit area would steal brush strokes.
    if (id < 0 && this.state.mode !== 'Weights' && (!this.state.dialog || this.state.connecting)) {
      closest = 5
      this.points.forEach((b, i) => {
        const a = this.points[this.state.project.bones[i]?.parent ?? -1]
        if (!a?.visible || !b.visible) return
        const x = b.x - a.x, y = b.y - a.y
        const t = ((p.x - a.x) * x + (p.y - a.y) * y) / (x*x + y*y)
        const d = Math.hypot(p.x - a.x - t*x, p.y - a.y - t*y)
        if (t > 0 && t < 1 && d < closest) { id = i; closest = d }
      })
    }
    return id
  }
  private aimRay(point: XY) {
    this.ray.setFromCamera(new Vector2(point.x / this.width * 2 - 1, 1 - point.y / this.height * 2), this.camera)
    return this.ray.ray
  }
  private brush(point: XY, e: PointerEvent) {
    const s = this.state
    if (!this.actor || !s.display.mesh) return false
    this.aimRay(point)
    const hit = this.ray.intersectObjects(this.actor.meshes, false)[0]
    if (!hit?.face) return false
    const part = this.actor.meshes.findIndex(m => m === hit.object)
    const p = s.project.parts[part].geometry.attributes.position
    const d = (index: number) => new Vector3().fromBufferAttribute(p, index).distanceToSquared(hit.point)
    const vertex = [hit.face.a, hit.face.b, hit.face.c].sort((a,b) => d(a)-d(b))[0]
    this.picked = { part, vertex }
    if (e.altKey) { s.setPicked(this.picked); return true }
    if (!this.stroke) this.stroke = s.project.skins.map(copySkin)
    const radius = s.brush.radius / this.height * hit.distance * 2 * Math.tan(this.camera.fov * Math.PI / 360)
    this.actor.meshes.forEach((m, i) => {
      dab(m.geometry, this.stroke![i], s.project.bones, s.selected, hit.point, radius,
        e.shiftKey ? { ...s.brush, mode: 'Subtract' } : s.brush)
    })
    showHeat(this.actor.meshes, this.stroke, s.selected); this.redraw()
    return true
  }
  private propPoint(local: Point) {
    const world = vec(local).applyMatrix4(this.actor!.grip.matrixWorld)
    return projectToCanvas(world, this.camera, this.width, this.height)
  }
  private hitProp(point: XY) {
    if (!this.actor?.socket.visible || !this.state.project.prop || (this.state.dialog && !this.state.connecting)) return
    this.aimRay(point)
    return this.ray.intersectObjects(this.actor.propMeshes, false)[0]?.point
  }
  private pickAnchor(point: XY) {
    // The center handle also works for a small, hollow or occluded object.
    const center = this.state.propCenter!, dot = this.propPoint(center)
    if (dot.visible && distance(dot, point) < 11) return center
    const hit = this.hitProp(point)
    return hit && this.actor!.grip.worldToLocal(hit).toArray()
  }
  private startDrag(id: Channel, point: XY) {
    const fit = this.state.fitBones
    const matrix = id === 'prop' ? this.actor!.grip.matrixWorld : fit ? worldMatrices(fit)[id] : this.actor!.bones[id].matrixWorld
    const target = new Vector3().setFromMatrixPosition(matrix)
    const plane = new Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new Vector3()), target)
    const hit = this.aimRay(point).intersectPlane(plane, new Vector3())
    if (hit) this.drag = { id, plane, offset: target.sub(hit), start: point, pin: !!fit }
  }
  private down = (e: PointerEvent) => {
    const s = this.state
    if (e.button !== 0 || (s.dialog && !s.fitBones && !s.connecting) || this.drag || this.gizmo.dragging) return
    const point = this.coords(e)
    if (this.texturePaint?.active) {
      this.textureDab(point); this.renderer.domElement.setPointerCapture(e.pointerId); e.preventDefault(); e.stopImmediatePropagation(); return
    }
    const axis = this.axes.find(a => distance(a, point) < 10)
    const id = this.hitBone(point)
    if (s.connecting && !axis) {
      if (s.linkPoint) {
        // A joint can be behind the prop. Do not ray-pick the prop again.
        if (id < 0) return
        s.connectProp(id)
      } else {
        const anchor = this.pickAnchor(point)
        if (!anchor) return
        this.linkDrag = { start: point, pointer: e.pointerId }
        this.renderer.domElement.setPointerCapture(e.pointerId)
        s.setLinkPoint(anchor)
      }
      e.stopImmediatePropagation(); return
    }
    // Touch has no hover before pointerdown. Give the handles first chance
    // to take the gesture, just like TransformControls' own pointer listener.
    if (this.gizmo.object && !(e.shiftKey && id >= 0)) {
      this.gizmo.pointerHover({ x: point.x / this.width * 2 - 1, y: 1 - point.y / this.height * 2 } as PointerEvent)
      if (this.gizmo.axis) return
    }
    if (axis) this.frame(axis.name)
    else if (!e.altKey && !e.shiftKey && this.hitProp(point)) {
      // A visible prop takes precedence over the skeleton drawn through it.
      // Clicking it during playback pauses on the current pose.
      if (!s.editingProp || s.playing) s.selectProp()
      else if (s.tool === 'select' || s.tool === 'translate') this.startDrag('prop', point)
      else return // Orbit without changing the selection.
    } else if (s.fitBones || (id >= 0 && !s.playing && !e.altKey)) {
      if (id < 0) return
      if (!s.fitBones) s.select(id)
      // Only a dot starts a drag. Clicking the shaft just selects the bone.
      const draggable = (s.mode === 'Rig' && s.tool === 'select') || (s.locked && s.clip && s.tool !== 'rotate' && !chainRoot(s.project.bones, id))
      if (s.fitBones || (draggable && distance(this.points[id], point) < 10)) this.startDrag(id, point)
    } else if (s.mode !== 'Weights' || !this.brush(point,e)) return
    e.stopImmediatePropagation()
    if (this.stroke || this.drag) this.renderer.domElement.setPointerCapture(e.pointerId)
  }
  private move = (e: PointerEvent) => {
    const point = this.coords(e)
    if (this.texturePaint?.active && e.buttons) { this.textureDab(point); e.preventDefault(); e.stopImmediatePropagation(); return }
    if (this.drag) {
      const { id, plane, offset, start, pin } = this.drag
      const pos = this.aimRay(point).intersectPlane(plane, new Vector3())
      if (pos && (pin || this.moved || this.edits || this.drag.rest || distance(point, start) > 3)) {
        pos.add(offset)
        if (id === 'prop') {
          const { socket, grip } = this.actor!
          grip.position.copy(socket.worldToLocal(pos)); this.moved = true; this.redraw()
        } else if (pin) this.state.pinJoint(id, pos.toArray())
        else if (this.state.mode === 'Rig') {
          // Preview the rest edit (including mirror and fixed children)
          // without touching history or any animation until pointer-up.
          const parent = this.actor!.bones[id].parent!
          const position = parent.worldToLocal(pos).toArray()
          this.drag.rest = this.state.restPose(id, { ...this.state.project.bones[id], position })
          this.applyPose(); this.redraw()
        } else {
          this.target.position.copy(pos)
          this.edits = this.state.targetPose(id, pos.toArray())
          this.applyPose(this.edits); this.redraw()
        }
      }
      e.stopImmediatePropagation(); return
    }
    if (this.stroke) {
      if (!this.pointer || distance(this.pointer, point) > this.state.brush.radius * .1) {
        this.pointer = point; this.brush(point, e)
      }
      e.stopImmediatePropagation(); return
    }
    if (this.state.connecting) {
      const dragging = this.linkDrag?.pointer === e.pointerId
      this.pointer = !e.buttons || dragging ? point : undefined
      this.hover = this.pointer && this.state.linkPoint ? this.hitBone(point) : -1
      const onProp = this.pointer && !this.state.linkPoint && this.pickAnchor(point)
      this.renderer.domElement.style.cursor = this.hover >= 0 || onProp ? 'pointer' : this.pointer ? 'crosshair' : 'grabbing'
      this.overlay()
      if (dragging) e.stopImmediatePropagation()
      return
    }
    this.pointer = point
    const hover = !e.buttons && !this.state.playing && !this.gizmo.axis && !this.state.chainPlan
    const prop = hover && !e.altKey && !e.shiftKey && !!this.hitProp(point)
    const id = !hover || prop ? -1 : this.hitBone(point)
    const cursor = prop && this.state.editingProp && (this.state.tool === 'select' || this.state.tool === 'translate') ? 'grab'
      : prop || id >= 0 || this.axes.some(a => distance(a,point) < 10) ? 'pointer'
      : this.state.mode === 'Weights' ? 'crosshair' : e.buttons ? 'grabbing' : 'default'
    this.renderer.domElement.style.cursor = cursor
    if (id !== this.hover || prop !== this.hoverProp || this.state.mode === 'Weights') {
      this.hover = id; this.hoverProp = prop; this.overlay()
    }
  }
  private up = (e: PointerEvent) => {
    if (this.texturePaint?.active) {
      this.finishTextureStroke(); e.stopImmediatePropagation(); return
    }
    if (this.linkDrag?.pointer === e.pointerId) {
      // Either tap twice or draw the link in a single drag.
      const start = this.linkDrag.start, point = this.coords(e)
      this.linkDrag = undefined
      if (e.type === 'pointercancel') this.state.setLinkPoint(null)
      else if (distance(start, point) > 5) {
        const id = this.hitBone(point)
        if (id >= 0) this.state.connectProp(id)
      }
      e.stopImmediatePropagation(); return
    }
    if (this.drag) {
      if (e.type === 'pointerup') {
        if (this.drag.id === 'prop' && this.moved) this.state.transform(localOf(this.actor!.grip), 'position')
        else if (this.drag.rest) this.state.update({ ...this.state.project, bones: this.drag.rest })
        else if (this.edits) this.state.commitPose(this.edits, this.state.bone.parent < 0 ? 'position' : 'rotation')
      }
      this.finishDrag(); e.stopImmediatePropagation(); return
    }
    if (e.type === 'pointercancel' && this.gizmo.dragging) this.cancelTransform()
    if (!this.stroke) return
    if (e.type === 'pointerup') {
      if (this.picked) this.state.setPicked(this.picked)
      this.state.paint(this.stroke)
    } else if (this.actor) {
      showHeat(this.actor.meshes, this.state.project.skins, this.state.selected); this.redraw()
    }
    this.stroke = undefined; e.stopImmediatePropagation()
  }
  private leave = () => { this.hover = -1; this.hoverProp = false; this.pointer = undefined; this.overlay() }
  dispose() {
    const canvas = this.renderer.domElement
    canvas.removeEventListener('pointerdown', this.down, true); canvas.removeEventListener('pointermove', this.move, true)
    canvas.removeEventListener('pointerup', this.up, true); canvas.removeEventListener('pointercancel', this.up, true)
    canvas.removeEventListener('pointerleave', this.leave)
    window.removeEventListener('rigflow-texture-paint', this.texturePaintConfig as EventListener)
    this.resize.disconnect(); this.orbit.dispose(); this.gizmo.dispose(); this.floor.dispose()
    this.highlight.dispose(); this.actor?.dispose(); this.heat.dispose(); this.wire.dispose(); this.renderer.dispose(); cancelAnimationFrame(this.pending)
  }
}
