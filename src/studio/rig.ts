import { Box3, Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { BufferGeometry, Material } from 'three'

export type Point = [number, number, number]
export type Rotation = [number, number, number, number]
export interface Transform { position: Point; rotation: Rotation; scale: Point }
// Joint indices also index the bind matrices and skin buffers. Tree order is independent.
export interface Joint extends Transform { name: string; parent: number }
export interface Key extends Transform { frame: number }
export interface Motion { name: string; frames: number; tracks: Record<number, Key[]> }
export interface Part { name: string; geometry: BufferGeometry; material: Material | Material[] }
export interface Skin { joints: Uint16Array; weights: Float32Array; painted: Uint8Array }
export interface Project {
  name: string
  parts: Part[]
  bones: Joint[]
  skins: Skin[]
  clips: Motion[]
}
export type Mode = 'Rig' | 'Weights' | 'Animate'
export type Tool = 'select' | 'translate' | 'rotate' | 'scale'
export type BrushMode = 'Add' | 'Subtract' | 'Smooth'
export interface Brush { mode: BrushMode; radius: number; strength: number; mirror: boolean }
export interface Display { mesh: boolean; skeleton: boolean; grid: boolean; labels: boolean; wireframe: boolean }
export const FPS = 24
export const MAX_BONES = 512
export const MAX_SAMPLES = 350_000
export const limit = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high))
export const origin = (): Transform => ({ position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] })
export const vec = (a: Point) => new Vector3(...a)
export const quat = (a: Rotation) => new Quaternion(...a)
export const matrix = (a: Transform) => new Matrix4().compose(vec(a.position), quat(a.rotation), vec(a.scale))
export function unpack(m: Matrix4): Transform {
  const p = new Vector3(), q = new Quaternion(), s = new Vector3()
  m.decompose(p, q, s)
  return { position: p.toArray(), rotation: q.normalize().toArray(), scale: s.toArray() }
}
export function degrees(q: Rotation): Point {
  const e = new Euler().setFromQuaternion(quat(q))
  return [e.x * 180 / Math.PI, e.y * 180 / Math.PI, e.z * 180 / Math.PI]
}
export function rotation([x, y, z]: Point): Rotation {
  const k = Math.PI / 180
  return new Quaternion().setFromEuler(new Euler(x * k, y * k, z * k)).toArray()
}

// Keys are offsets from the editable rest transform, not absolute node transforms.
export function applyDelta(rest: Transform, key: Transform): Transform {
  return {
    position: vec(rest.position).add(vec(key.position)).toArray(),
    rotation: quat(rest.rotation).multiply(quat(key.rotation)).normalize().toArray(),
    scale: vec(rest.scale).multiply(vec(key.scale)).toArray(),
  }
}
export function delta(rest: Transform, pose: Transform): Transform {
  return {
    position: vec(pose.position).sub(vec(rest.position)).toArray(),
    rotation: quat(rest.rotation).invert().multiply(quat(pose.rotation)).normalize().toArray(),
    scale: vec(pose.scale).divide(vec(rest.scale)).toArray(),
  }
}
export function worldMatrices(bones: Joint[], transforms: Transform[] = bones): Matrix4[] {
  const out: Matrix4[] = [], path = new Set<number>()
  function visit(i: number): Matrix4 {
    if (out[i]) return out[i]
    if (!bones[i] || path.has(i)) throw new Error('Invalid or circular bone hierarchy.')
    path.add(i)
    const parent = bones[i].parent
    const local = matrix(transforms[i])
    out[i] = parent === -1 ? local : local.premultiply(visit(parent))
    path.delete(i)
    return out[i]
  }
  bones.forEach((_, i) => visit(i))
  return out
}
export function worldLocal(world: Matrix4, parent?: Matrix4) {
  return unpack(parent ? world.clone().premultiply(parent.clone().invert()) : world)
}
export function canParent(bones: Joint[], id: number, parent: number) {
  for (let p = parent; p !== -1; p = bones[p].parent) if (p === id || !bones[p]) return false
  return true
}
export function reparent(bones: Joint[], id: number, parent: number) {
  if (!canParent(bones, id, parent)) throw new Error('A bone cannot be its own ancestor.')
  const world = worldMatrices(bones)
  return bones.map((b, i) => i === id ? { ...b, parent, ...worldLocal(world[i], world[parent]) } : b)
}
export function mirrorIndex(bones: Joint[], id: number) {
  const name = bones[id]?.name
  if (!name) return -1
  let other = /left|right/i.test(name)
    ? name.replace(/left|right/i, s => s.toLowerCase() === 'left' ? 'right' : 'left')
    : name.replace(/([_.-])([LR])$|^([LR])([_.-])/i, (_, a, b, c, d) =>
      `${a || ''}${(b || c).toUpperCase() === 'L' ? 'R' : 'L'}${d || ''}`)
  if (other === name && /[LR]$/.test(name)) other = name.slice(0, -1) + (name.endsWith('L') ? 'R' : 'L')
  return other === name ? -1 : bones.findIndex(b => b.name.toLowerCase() === other.toLowerCase())
}
export function reflectX(m: Matrix4) {
  const plane = new Matrix4().makeScale(-1, 1, 1)
  return m.clone().premultiply(plane).multiply(plane)
}
export function uniqueName(value: string, names: string[]) {
  const base = value.trim().slice(0, 55) || 'Untitled'
  let name = base
  for (let i = 2; names.includes(name); i++) name = `${base}_${i}`
  return name
}
export function jointName(value: string, names: string[]) {
  return uniqueName(value.trim().replace(/[\s.:/\[\]\\]+/g, '_') || 'Bone', names)
}
export function emptySkin(count: number): Skin {
  return { joints: new Uint16Array(count * 4), weights: new Float32Array(count * 4), painted: new Uint8Array(count) }
}
export function bounds(parts: Part[]) {
  const box = new Box3()
  for (const { geometry } of parts) {
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    box.union(geometry.boundingBox!)
  }
  return box
}
export function counts(parts: Part[]) {
  let vertices = 0, triangles = 0
  for (const { geometry } of parts) {
    vertices += geometry.attributes.position.count
    triangles += (geometry.index?.count ?? geometry.attributes.position.count) / 3
  }
  return { vertices, triangles: Math.floor(triangles) }
}

// First-pass biped landmarks in normalized, Y-up character space. The user can edit
// proportions before binding, and can always move every individual joint afterwards.
export interface Fit { spread: number; hips: number; shoulders: number; stance: number }
export const defaultFit: Fit = { spread: 45, hips: 49, shoulders: 76, stance: 9 }
export type Landmarks = Map<number, Point>

// Use the outer silhouette for a starting arm angle. Accessories can skew this
// estimate, so all landmarks and proportions are adjustable before the solve.
export function initialFit(parts: Part[]): Fit {
  const box = bounds(parts), size = box.getSize(new Vector3())
  if (size.y < 1e-8) throw new Error('The mesh needs height. Check the source up axis on import.')
  const width = size.x / size.y, center = box.getCenter(new Vector3())
  let x = 0, y = 0, count = 0
  for (const part of parts) {
    const points = part.geometry.attributes.position
    for (let i = 0; i < points.count; i += Math.max(1, Math.floor(points.count / 20_000))) {
      const dx = Math.abs(points.getX(i) - center.x) / size.y
      const dy = (points.getY(i) - box.min.y) / size.y
      if (dx > width * .42 && dy >= .28 && dy <= .86) { x += dx; y += dy; count++ }
    }
  }
  if (!count) return { ...defaultFit, spread: width > .97 ? 90 : 45 }
  if (width > .7 && y / count > .71) {
    return { ...defaultFit, shoulders: limit(Math.round(100 * y / count), 72, 81), spread: 90 }
  }
  const angle = Math.atan2(x / count - Math.min(.145, width * .28), .76 - y / count)
  return { ...defaultFit, spread: limit(Math.round(angle * 180 / Math.PI), 10, 80) }
}

export function humanoid(box: Box3, fit: Fit, pins?: Landmarks): Joint[] {
  const bones: Joint[] = [], points: Vector3[] = []
  const size = box.getSize(new Vector3()), center = box.getCenter(new Vector3())
  const h = size.y, width = size.x / h, ground = box.min.y
  function joint(name: string, parent: number, x: number, y: number, z = 0) {
    const pos = new Vector3(center.x + x * h, ground + y * h, center.z + z * h)
    const pinned = pins?.get(bones.length)
    if (pinned) pos.fromArray(pinned)
    points.push(pos)
    const position = (parent < 0 ? pos : pos.clone().sub(points[parent])).toArray()
    bones.push({ ...origin(), name, parent, position })
    return bones.length - 1
  }
  const hip = fit.hips / 100, shoulder = fit.shoulders / 100
  const root = joint('Hips', -1, 0, hip)
  const spine = joint('Spine', root, 0, hip + (shoulder - hip) * .38)
  const chest = joint('Chest', spine, 0, hip + (shoulder - hip) * .77)
  const neck = joint('Neck', chest, 0, shoulder + .06)
  joint('Head', neck, 0, .91)
  for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
    const start = Math.min(.145, width * .28)
    const armDX = Math.min(Math.max(.035, width * .465 - start), .35 * Math.sin(fit.spread * Math.PI / 180))
    const armDY = .34 * Math.cos(fit.spread * Math.PI / 180)
    const collar = joint('Shoulder_' + side, chest, sign * start * .43, shoulder)
    const arm = joint('UpperArm_' + side, collar, sign * start, shoulder)
    const forearm = joint('Forearm_' + side, arm, sign * (start + .5 * armDX), shoulder - .5 * armDY, -.01)
    joint('Hand_' + side, forearm, sign * (start + armDX), shoulder - armDY)
  }
  for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
    const x = fit.stance / 100 * sign
    const thigh = joint('Thigh_' + side, root, x * .73, hip - .02)
    const shin = joint('Shin_' + side, thigh, x * .86, hip * .54, .024)
    const foot = joint('Foot_' + side, shin, x, .07, -.01)
    joint('Toe_' + side, foot, x, .026, Math.min(.098, size.z / h * .42))
  }
  return bones
}
