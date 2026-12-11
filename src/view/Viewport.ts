import {
  ACESFilmicToneMapping, DoubleSide, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, Plane,
  Raycaster, Scene, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import type { Studio, Pick } from '../useStudio'
import { bounds, worldMatrices } from '../studio/rig'
import type { Skin } from '../studio/rig'
import { copySkin } from '../studio/skin'
import { assemble, localOf, setLocal, setSkin } from '../studio/scene'
import { stage } from './stage'
import { dab, showHeat } from './paint'
import { directions, distance, drawAxes, drawBones, projectToCanvas } from './overlay'
import type { ViewName, XY } from './overlay'

/** Imperative resources live for the lifetime of the viewport, not a React frame. */
export class Viewport {
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new PerspectiveCamera(29, 1, .01, 100)
  private orbit: OrbitControls
  private gizmo: TransformControls
  private floor = stage()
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
  private stroke?: Skin[]
  private picked?: Pick
  private pin?: { id: number; plane: Plane; offset: Vector3 }
  private center = new Vector3()
  private autoFrame = true
  private activeView: ViewName = 'Perspective'
  private nameView: (name: ViewName) => void

  constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, nameView: (name: ViewName) => void) {
    this.nameView = nameView
    this.ctx = overlay.getContext('2d')!
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.toneMapping = ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.08
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = PCFShadowMap
    this.scene.add(this.floor.group)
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
      if (this.state.mode === 'Rig') {
        this.actor?.root.updateMatrixWorld(true); this.actor?.skeleton?.calculateInverses()
      }
      this.redraw()
    })
    this.gizmo.addEventListener('mouseUp', () => {
      const bone = this.actor?.bones[this.state.selected]
      if (bone) { this.state.transform(localOf(bone)); this.applyPose() }
    })
    this.scene.add(this.gizmo.getHelper())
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
  }

  sync(state: Studio) {
    const old = this.state; this.state = state
    const p = state.project
    if (!state.fitBones) this.pin = undefined
    const newModel = !old || old.resetCamera !== state.resetCamera || old.project.parts !== p.parts
    const changed = newModel || p.bones !== old.project.bones
    const reskin = changed || old.project.skins !== p.skins
    const appearance = reskin || old.mode !== state.mode || old.selected !== state.selected || old.display !== state.display
    const controls = changed || old.tool !== state.tool || old.selected !== state.selected || old.mode !== state.mode
      || old.playing !== state.playing || old.dialog !== state.dialog
    const motion = newModel || old.mode !== state.mode || old.clipIndex !== state.clipIndex
    if (!appearance && !controls && !motion && state.frame === old.frame && state.clip === old.clip
        && state.fitBones === old.fitBones && state.brush === old.brush) return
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
    if (!newModel && motion && this.autoFrame) this.frame()
    if (appearance) {
      this.actor.meshes.forEach((m,i) => {
        if (reskin && !changed && p.skins[i]) setSkin(m, p.skins[i])
        if (state.mode === 'Weights' && !m.geometry.attributes.normal) m.geometry.computeVertexNormals()
        m.visible = state.display.mesh
        m.material = state.mode === 'Weights' ? this.heat : state.display.wireframe ? this.wire : p.parts[i].material
        if (state.mode !== 'Weights' && m.geometry.hasAttribute('paint')) {
          const color = p.parts[i].geometry.attributes.color
          if (color) m.geometry.setAttribute('color', color)
          else m.geometry.deleteAttribute('color')
        }
      })
      this.floor.grid.visible = state.display.grid
      this.floor.shadow.visible = this.floor.contact.visible = state.display.mesh
      if (state.mode === 'Weights' && state.bone) showHeat(this.actor.meshes, p.skins, state.selected)
    }
    if (controls) {
      this.hover = -1
      const node = this.actor.bones[state.selected]
      if (state.tool === 'select' || !node || state.playing || state.dialog || state.mode === 'Weights') this.gizmo.detach()
      else {
        this.gizmo.setMode(state.tool); this.gizmo.setSpace(state.tool === 'translate' ? 'world' : 'local')
        this.gizmo.attach(node)
      }
    }
    if (!this.gizmo.dragging) this.applyPose()
    this.redraw()
  }
  private applyPose() {
    this.actor?.bones.forEach((node,i) => setLocal(node,this.state.pose[i]))
    this.actor?.root.updateMatrixWorld(true)
    if (this.state.mode === 'Rig') this.actor?.skeleton?.calculateInverses()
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
        if (bone.parent === -1) for (const key of this.state.clip.tracks[id] ?? []) lift = Math.max(lift, key.position[1])
      })
    }
    if (lift < .05 * this.size || lift > this.size * 2) lift = 0
    const target = this.center.clone(); target.y += lift / 2
    const fit = Math.max((this.size + lift) / .86, Math.max(extents.x, extents.z) / (.77 * this.camera.aspect))
    const distance = fit / (2 * Math.tan(this.camera.fov * Math.PI / 360))
    this.orbit.target.copy(target); this.autoFrame = true
    this.orbit.minDistance = this.size * .12; this.orbit.maxDistance = this.size * 16
    this.camera.near = this.size * .005; this.camera.far = this.size * 50; this.camera.updateProjectionMatrix()
    this.camera.position.copy(target).addScaledVector(new Vector3(...directions[view]).normalize(), distance)
    this.orbit.update(); this.activeView = view; this.nameView(view); this.redraw()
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
      this.orbit.update(); this.renderer.render(this.scene, this.camera)
      this.overlay()
    })
  }
  private overlay() {
    if (!this.actor) return
    const ctx = this.ctx, s = this.state
    ctx.clearRect(0, 0, this.width, this.height)
    this.points = []
    if (s.fitBones || s.display.skeleton) {
      const nodes = s.fitBones ?? s.project.bones
      const matrices = s.fitBones ? worldMatrices(s.fitBones) : this.actor.bones.map(b => b.matrixWorld)
      this.points = matrices.map(m => projectToCanvas(new Vector3().setFromMatrixPosition(m), this.camera, this.width, this.height))
      drawBones(ctx, this.points, nodes, s.fitBones ? -1 : s.selected, this.hover, s.display.labels, s.fitBones ? s.pins : undefined)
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
    let id = -1, closest = 10
    this.points.forEach((v, i) => {
      const d = distance(v,p)
      if (v.visible && d < closest) { id = i; closest = d }
    })
    // Prefer the joint itself; also make the drawn bone shaft selectable.
    // In paint mode the extra hit area would steal brush strokes.
    if (id < 0 && this.state.mode !== 'Weights' && !this.state.dialog) {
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
  private down = (e: PointerEvent) => {
    if (e.button !== 0 || (this.state.dialog && !this.state.fitBones) || this.gizmo.axis) return
    const point = this.coords(e), axis = this.axes.find(a => distance(a, point) < 10)
    const id = this.hitBone(point)
    if (axis) this.frame(axis.name)
    else if (this.state.fitBones) {
      if (id < 0) return
      // Drag the landmark on the camera plane at its current depth. Orbit to
      // reposition along the third axis; leave unselected joints fixed in space.
      const target = new Vector3().setFromMatrixPosition(worldMatrices(this.state.fitBones)[id])
      const plane = new Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new Vector3()), target)
      const hit = this.aimRay(point).intersectPlane(plane, new Vector3())
      if (!hit) return
      this.pin = { id, plane, offset: target.sub(hit) }
    }
    else if (id >= 0 && !this.state.playing && !e.altKey) this.state.select(id)
    else if (this.state.mode !== 'Weights' || !this.brush(point,e)) return
    e.stopImmediatePropagation()
    if (this.stroke || this.pin) this.renderer.domElement.setPointerCapture(e.pointerId)
  }
  private move = (e: PointerEvent) => {
    const point = this.coords(e)
    if (this.pin) {
      const pos = this.aimRay(point).intersectPlane(this.pin.plane, new Vector3())
      if (pos) this.state.pinJoint(this.pin.id, pos.add(this.pin.offset).toArray())
      e.stopImmediatePropagation(); return
    }
    if (this.stroke) {
      if (!this.pointer || distance(this.pointer, point) > this.state.brush.radius * .1) {
        this.pointer = point; this.brush(point, e)
      }
      e.stopImmediatePropagation(); return
    }
    this.pointer = point
    const id = e.buttons || this.state.playing || this.gizmo.axis ? -1 : this.hitBone(point)
    const cursor = id >= 0 || this.axes.some(a => distance(a,point) < 10) ? 'pointer' : this.state.mode === 'Weights' ? 'crosshair' : e.buttons ? 'grabbing' : 'default'
    this.renderer.domElement.style.cursor = cursor
    if (id !== this.hover || this.state.mode === 'Weights') { this.hover = id; this.overlay() }
  }
  private up = (e: PointerEvent) => {
    if (this.pin) { this.pin = undefined; e.stopImmediatePropagation(); return }
    if (!this.stroke) return
    if (e.type === 'pointerup') {
      if (this.picked) this.state.setPicked(this.picked)
      this.state.paint(this.stroke)
    } else if (this.actor) {
      showHeat(this.actor.meshes, this.state.project.skins, this.state.selected); this.redraw()
    }
    this.stroke = undefined; e.stopImmediatePropagation()
  }
  private leave = () => { this.hover = -1; this.pointer = undefined; this.overlay() }
  dispose() {
    const canvas = this.renderer.domElement
    canvas.removeEventListener('pointerdown', this.down, true); canvas.removeEventListener('pointermove', this.move, true)
    canvas.removeEventListener('pointerup', this.up, true); canvas.removeEventListener('pointercancel', this.up, true)
    canvas.removeEventListener('pointerleave', this.leave)
    this.resize.disconnect(); this.orbit.dispose(); this.gizmo.dispose(); this.floor.dispose()
    this.actor?.dispose(); this.heat.dispose(); this.wire.dispose(); this.renderer.dispose(); cancelAnimationFrame(this.pending)
  }
}
