import {
  ACESFilmicToneMapping, DoubleSide, MeshBasicMaterial, MeshStandardMaterial, Object3D, PCFShadowMap, PerspectiveCamera, Plane,
  Raycaster, Scene, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import type { Studio, Pick } from '../useStudio'
import { bounds, worldMatrices } from '../studio/rig'
import { resolvedKeys } from '../studio/motion'
import type { Joint, Skin } from '../studio/rig'
import type { PoseEdits } from '../studio/pose'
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
  private drag?: { id: number; plane: Plane; offset: Vector3; start: XY; pin: boolean; rest?: Joint[] }
  private target = new Object3D()
  private edits?: PoseEdits
  private moved = false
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
  }

  sync(state: Studio) {
    const old = this.state; this.state = state
    const p = state.project
    const newModel = !old || old.resetCamera !== state.resetCamera || old.project.parts !== p.parts
    const changed = newModel || p.bones !== old.project.bones
    const reskin = changed || old.project.skins !== p.skins
    const prop = changed || old.project.prop !== p.prop
    const appearance = prop || reskin || old.mode !== state.mode || old.selected !== state.selected || old.display !== state.display
      || !!old.fitBones !== !!state.fitBones
    const controls = prop || old.tool !== state.tool || old.selected !== state.selected || old.mode !== state.mode
      || old.playing !== state.playing || old.dialog !== state.dialog || !!old.clip !== !!state.clip
      || old.editingProp !== state.editingProp || old.locked !== state.locked || old.display.prop !== state.display.prop
    const motion = newModel || old.mode !== state.mode || old.clipIndex !== state.clipIndex
    const focus = state.focus && state.focus !== old?.focus ? state.focus : null
    if (!focus && !appearance && !controls && !motion && state.frame === old.frame && state.clip === old.clip
        && state.fitBones === old.fitBones && state.brush === old.brush) return
    if (this.drag && (this.drag.pin ? !state.fitBones : changed || state.selected !== this.drag.id
      || state.mode !== old.mode || state.tool !== old.tool || state.locked !== old.locked
      || state.frame !== old.frame || state.clip !== old.clip || state.playing || state.dialog)) this.clearDrag()
    if (this.gizmo.dragging && (controls || state.frame !== old.frame || state.clip !== old.clip)) this.cancelGizmo()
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
    if (!newModel && motion && this.autoFrame) this.frame()
    if (appearance) {
      this.actor.socket.visible = state.display.prop && state.mode !== 'Weights' && !state.fitBones
      this.actor.propMeshes.forEach((m, i) => {
        m.castShadow = m.receiveShadow = true
        m.material = state.display.wireframe ? this.wire : p.prop!.parts[i].material
      })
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
    if (s.project.prop) setLocal(this.actor.grip, s.project.prop.grip)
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
    const target = this.center.clone(); target.y += lift / 2
    const fit = Math.max((this.size + lift) / .86, Math.max(extents.x, extents.z) / (.77 * this.camera.aspect))
    const distance = fit / (2 * Math.tan(this.camera.fov * Math.PI / 360))
    this.orbit.target.copy(target); this.autoFrame = true
    this.orbit.minDistance = this.size * .12; this.orbit.maxDistance = this.size * 16
    this.camera.near = this.size * .005; this.camera.far = this.size * 50; this.camera.updateProjectionMatrix()
    this.camera.position.copy(target).addScaledVector(new Vector3(...directions[view]).normalize(), distance)
    this.orbit.update(); this.activeView = view; this.nameView(view); this.redraw()
  }
  private focusJoint(id: number, top?: boolean) {
    const bone = this.actor?.bones[id]
    if (!bone) return
    // Preserve the orbit when focusing manually. For new finger chains look
    // across the open palm, where the tiny joints are easiest to distinguish.
    this.autoFrame = false
    const direction = top === undefined ? this.camera.position.clone().sub(this.orbit.target)
      : top ? new Vector3(0, 1, .08) : new Vector3(0, 0, 1)
    const target = this.orbit.target.setFromMatrixPosition(bone.matrixWorld)
    this.camera.position.copy(target).addScaledVector(direction.normalize(), this.size * .42 / Math.min(1, this.camera.aspect))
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
      const active = s.editingProp ? s.project.prop!.bone : s.selected
      drawBones(ctx, this.points, nodes, s.fitBones ? -1 : active, this.hover, s.display.labels, s.fitBones ? s.pins : undefined)
      if (this.edits && (this.drag || s.tool === 'translate')) {
        const goal = projectToCanvas(this.target.position, this.camera, this.width, this.height)
        const actual = this.points[active]
        if (actual?.visible && distance(actual, goal) > 9) {
          ctx.save(); ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffa063'
          ctx.beginPath(); ctx.moveTo(actual.x, actual.y); ctx.lineTo(goal.x, goal.y); ctx.stroke(); ctx.restore()
        }
      }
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
    const s = this.state
    if (e.button !== 0 || (s.dialog && !s.fitBones) || this.gizmo.axis || this.drag) return
    const point = this.coords(e), axis = this.axes.find(a => distance(a, point) < 10)
    const id = this.hitBone(point)
    if (axis) this.frame(axis.name)
    else if (s.fitBones || (id >= 0 && !s.playing && !e.altKey)) {
      if (id < 0) return
      if (!s.fitBones) s.select(id)
      // Only a dot starts a drag. Clicking the shaft just selects the bone.
      const draggable = (s.mode === 'Rig' && s.tool === 'select') || (s.locked && s.clip && s.tool !== 'rotate')
      if (s.fitBones || (draggable && distance(this.points[id], point) < 10)) {
        const matrix = s.fitBones ? worldMatrices(s.fitBones)[id] : this.actor!.bones[id].matrixWorld
        const target = new Vector3().setFromMatrixPosition(matrix)
        const plane = new Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new Vector3()), target)
        const hit = this.aimRay(point).intersectPlane(plane, new Vector3())
        if (hit) this.drag = { id, plane, offset: target.sub(hit), start: point, pin: !!s.fitBones }
      }
    } else if (s.mode === 'Animate' && s.project.prop && s.display.prop && !s.playing && !s.editingProp && this.actor) {
      this.aimRay(point)
      if (!this.ray.intersectObjects(this.actor.propMeshes, false).length) return
      s.selectProp()
    } else if (s.mode !== 'Weights' || !this.brush(point,e)) return
    e.stopImmediatePropagation()
    if (this.stroke || this.drag) this.renderer.domElement.setPointerCapture(e.pointerId)
  }
  private move = (e: PointerEvent) => {
    const point = this.coords(e)
    if (this.drag) {
      const { id, plane, offset, start, pin } = this.drag
      const pos = this.aimRay(point).intersectPlane(plane, new Vector3())
      if (pos && (pin || this.edits || this.drag.rest || distance(point, start) > 3)) {
        pos.add(offset)
        if (pin) this.state.pinJoint(id, pos.toArray())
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
    this.pointer = point
    const id = e.buttons || this.state.playing || this.gizmo.axis ? -1 : this.hitBone(point)
    const cursor = id >= 0 || this.axes.some(a => distance(a,point) < 10) ? 'pointer' : this.state.mode === 'Weights' ? 'crosshair' : e.buttons ? 'grabbing' : 'default'
    this.renderer.domElement.style.cursor = cursor
    if (id !== this.hover || this.state.mode === 'Weights') { this.hover = id; this.overlay() }
  }
  private up = (e: PointerEvent) => {
    if (this.drag) {
      if (e.type === 'pointerup') {
        if (this.drag.rest) this.state.update({ ...this.state.project, bones: this.drag.rest })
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
