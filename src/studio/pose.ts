import { Matrix4, Quaternion, Vector3 } from 'three'
import { applyDelta, delta, limit, mirrorIndex, quat, role, unpack, vec, worldMatrices } from './rig'
import type { Joint, Point, Transform } from './rig'
import { reflectPose } from './edit'

// Sparse *local* transforms. The viewport previews exactly the edits that are
// keyed on release, without changing the bind skeleton or any skin buffers.
export type PoseEdits = Map<number, Transform>
export interface Limb { upper: number; bend: number; end: number; leg: boolean }

export function limb(bones: Joint[], end: number): Limb | null {
  const match = /^(hand|foot)(_[lr])?$/.exec(role(bones[end].name))
  if (!match) return null
  const leg = match[1] === 'foot'
  // Prefer the anatomical pivots over intervening twist/helper joints.
  function pivot(id: number, part: string) {
    const first = bones[id].parent
    for (let i = first; i >= 0; i = bones[i].parent) {
      if (role(bones[i].name).split('_')[0] === part) return i
    }
    return first
  }
  const bend = pivot(end, leg ? 'shin' : 'forearm')
  const upper = bend < 0 ? -1 : pivot(bend, leg ? 'thigh' : 'upperarm')
  return upper < 0 ? null : { upper, bend, end, leg }
}

const point = (m: Matrix4) => new Vector3().setFromMatrixPosition(m)
const parentSpace = (bones: Joint[], world: Matrix4[], id: number) =>
  world[bones[id].parent]?.clone().invert() ?? new Matrix4()

// Rotate about a fixed pivot. Resolve the swing in the pivot's parent basis,
// not in bind space: the character may already be turning, scaled or crouching.
export function swing(bones: Joint[], pose: Transform[], world: Matrix4[], pivot: number, tip: number, goal: Vector3) {
  const inverse = parentSpace(bones, world, pivot), center = vec(pose[pivot].position)
  const from = point(world[tip]).applyMatrix4(inverse).sub(center)
  const to = goal.clone().applyMatrix4(inverse).sub(center)
  if (from.lengthSq() < 1e-20 || to.lengthSq() < 1e-20) return pose[pivot]
  const q = new Quaternion().setFromUnitVectors(from.normalize(), to.normalize())
  return { ...pose[pivot], rotation: q.multiply(quat(pose[pivot].rotation)).normalize().toArray() }
}

/** Two-link IK. Intersect the upper/lower reach spheres and choose the point
 * on their circle nearest the transported elbow/knee bend. A straight limb
 * needs a fallback pole. Neither an unreachable target nor a fully folded
 * limb is a reason to translate or scale a joint. */
export function reach(bones: Joint[], pose: Transform[], world: Matrix4[], chain: Limb, goal: Vector3,
  orientation?: Quaternion, pole?: Vector3): PoseEdits {
  const { upper, bend, end, leg } = chain
  const base = world[bones[upper].parent] ?? new Matrix4(), inverse = base.clone().invert()
  const start = point(world[upper]).applyMatrix4(inverse)
  const middle = point(world[bend]).applyMatrix4(inverse).sub(start)
  const old = point(world[end]).applyMatrix4(inverse).sub(start)
  const a = middle.length(), b = middle.distanceTo(old)
  const edits: PoseEdits = new Map()
  if (Math.min(a, b) < 1e-10) return edits
  const axis = goal.clone().applyMatrix4(inverse).sub(start)
  const distance = limit(axis.length(), Math.max(Math.abs(a - b), (a + b) * 1e-6), a + b)
  if (old.lengthSq() < 1e-20) old.copy(middle)
  if (axis.lengthSq() < 1e-20) axis.copy(old)
  old.normalize(); axis.normalize()
  const normal = pole ? pole.clone().transformDirection(inverse) : middle.clone().normalize()
    .applyQuaternion(new Quaternion().setFromUnitVectors(old, axis))
  normal.projectOnPlane(axis)
  if (normal.lengthSq() < 1e-8) {
    normal.set(0, 0, leg ? 1 : -1).transformDirection(inverse).projectOnPlane(axis)
    if (normal.lengthSq() < 1e-8) normal.set(0, -1, 0).projectOnPlane(axis)
    if (normal.lengthSq() < 1e-8) normal.set(1, 0, 0).projectOnPlane(axis)
  }
  const along = (a * a - b * b + distance * distance) / (2 * distance)
  const radius = Math.sqrt(Math.max(0, a * a - along * along))
  const elbow = start.clone().addScaledVector(axis, along).addScaledVector(normal.normalize(), radius).applyMatrix4(base)
  const tip = start.addScaledVector(axis, distance).applyMatrix4(base)
  const next = pose.slice()
  edits.set(upper, next[upper] = swing(bones, next, world, upper, bend, elbow))
  edits.set(bend, next[bend] = swing(bones, next, worldMatrices(bones, next), bend, end, tip))
  // Separate target orientation from reach so that a foot stays flat and a
  // held object doesn't tumble as the elbow bends.
  if (orientation) {
    const parent = worldMatrices(bones, next)[bones[end].parent]
    const local = quat(unpack(parent).rotation).invert().multiply(orientation).normalize()
    edits.set(end, { ...pose[end], rotation: local.toArray() })
  } else edits.set(end, pose[end]) // A free hand follows the forearm naturally.
  return edits
}

// Mirror angular changes through the bind-space X plane, respecting different
// joint axes. Copying reflected world *positions* here would stretch the other
// limb whenever the root had moved or the bind pose was asymmetric.
function mirrorRotations(bones: Joint[], pose: Transform[], edits: PoseEdits) {
  const bind = worldMatrices(bones)
  for (const [i, value] of edits) {
    const other = mirrorIndex(bones, i)
    if (other < 0 || edits.has(other)) continue
    const from = quat(unpack(bind[i]).rotation), to = quat(unpack(bind[other]).rotation)
    const change = quat(bones[i].rotation).invert().multiply(quat(value.rotation))
    const q = from.clone().multiply(change).multiply(from.invert())
    q.y *= -1; q.z *= -1
    const local = quat(bones[other].rotation).multiply(to.clone().invert()).multiply(q).multiply(to)
    edits.set(other, { ...pose[other], rotation: local.normalize().toArray() })
  }
}

export function movePose(bones: Joint[], pose: Transform[], id: number, target: Point, mirror = false, holding = false): PoseEdits {
  const parent = bones[id].parent
  if (parent < 0) return new Map([[id, { ...pose[id], position: target }]])
  const world = worldMatrices(bones, pose), chain = limb(bones, id)
  const orientation = chain?.leg || holding ? quat(unpack(world[id]).rotation) : undefined
  const edits: PoseEdits = chain ? reach(bones, pose, world, chain, vec(target), orientation) : new Map()
  if (!edits.size) edits.set(parent, swing(bones, pose, world, parent, id, vec(target)))
  if (mirror && mirrorIndex(bones, id) >= 0) mirrorRotations(bones, pose, edits)
  return edits
}

export function editPose(bones: Joint[], pose: Transform[], id: number, local: Transform, mirror: boolean, locked: boolean) {
  const value = locked ? {
    ...pose[id], rotation: local.rotation, position: bones[id].parent < 0 ? local.position : pose[id].position,
  } : local
  const edits: PoseEdits = new Map([[id, value]])
  const other = mirror ? mirrorIndex(bones, id) : -1
  if (other >= 0) {
    if (locked) mirrorRotations(bones, pose, edits)
    else edits.set(other, applyDelta(bones[other], reflectPose(bones, pose, id, delta(bones[id], value), other)))
  }
  return edits
}
