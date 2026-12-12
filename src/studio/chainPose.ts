import { Matrix4, Vector3 } from 'three'
import { degrees, delta, matrix, quat, rotation, vec, worldMatrices } from './rig'
import type { Joint, Point, Transform } from './rig'
import { swing } from './pose'
import type { PoseEdits } from './pose'

export function chainGroup(bones: Joint[], id: number) {
  const link = bones[id]?.chain
  if (!link) return []
  return bones.flatMap((b, i) => b.chain?.group === link.group && b.chain.kind === link.kind ? [i] : [])
}
export function chainRoot(bones: Joint[], id: number) {
  const link = bones[id]?.chain, parent = bones[bones[id]?.parent]?.chain
  return !!link && (link.group !== parent?.group || link.strand !== parent.strand || link.kind !== parent.kind)
}

// Copy angular edits across a row of cape joints. Each strand keeps its own
// pivot, offsets and pre-existing pose; rotating one row never scales the hem.
export function spreadPose(bones: Joint[], pose: Transform[], group: number[], edits: PoseEdits) {
  const turns = new Map<number, ReturnType<typeof quat>>()
  for (const [id, value] of edits) {
    const link = bones[id].chain!
    turns.set(link.link, quat(value.rotation).multiply(quat(pose[id].rotation).invert()))
  }
  for (const id of group) {
    const turn = turns.get(bones[id].chain!.link)
    if (!turn || edits.has(id)) continue
    const rotation = turn.clone().multiply(quat(pose[id].rotation)).normalize().toArray()
    edits.set(id, { ...pose[id], rotation })
  }
  return edits
}

// FABRIK in the attachment's frame. The root stays fixed and each step
// preserves its link length. Only rotations become keys, never solver targets.
export function reachChain(bones: Joint[], pose: Transform[], group: number[], id: number, target: Point) {
  const edits: PoseEdits = new Map(), path: number[] = []
  for (let i = id; group.includes(i) && bones[i].chain!.strand === bones[id].chain!.strand; i = bones[i].parent) path.unshift(i)
  const last = path.length - 1
  if (last < 1) return edits
  const world = worldMatrices(bones, pose), base = world[bones[path[0]].parent] ?? new Matrix4()
  const inverse = base.clone().invert(), goal = vec(target).applyMatrix4(inverse)
  const points = path.map(i => new Vector3().setFromMatrixPosition(world[i]).applyMatrix4(inverse))
  const start = points[0].clone(), axes = points.slice(1).map((p, i) => p.clone().sub(points[i]))
  const lengths = axes.map(a => a.length()), reach = lengths.reduce((a,b) => a + b, 0)
  if (!reach || lengths.some(n => n < reach * 1e-8)) return edits
  const toward = goal.clone().sub(start)
  if (toward.length() >= reach) {
    toward.normalize()
    for (let i = 0; i < last; i++) points[i+1].copy(points[i]).addScaledVector(toward, lengths[i])
  } else {
    // Seed a shallow arc for a perfectly straight strand folded onto itself.
    const arc = new Vector3(0, 0, -1).projectOnPlane(axes[0].clone().normalize())
    if (arc.lengthSq() < .001) arc.set(0, 1, 0)
    if (last > 1 && start.distanceTo(points[last]) > reach * .99999) {
      for (let i = 1; i < last; i++) points[i].addScaledVector(arc.normalize(), Math.sin(Math.PI * i / last) * reach * .015)
    }
    const step = (i: number, j: number) => {
      const k = Math.min(i,j), d = points[j].sub(points[i])
      if (d.lengthSq() < 1e-20) d.copy(axes[k]).multiplyScalar(j - i)
      d.setLength(lengths[k]).add(points[i])
    }
    for (let pass = 0; pass < 20 && points[last].distanceTo(goal) > reach * 1e-5; pass++) {
      points[last].copy(goal)
      for (let i = last; i > 0; i--) step(i, i-1)
      points[0].copy(start)
      for (let i = 0; i < last; i++) step(i, i+1)
    }
  }
  // Only advance this strand's transforms. Rebuilding the entire skeleton
  // at each pivot is costly during a continuous pointer drag.
  for (let i = 0; i < last; i++) {
    const joint = path[i], end = path[i+1], parent = world[bones[joint].parent] ?? base
    world[end] = parent.clone().multiply(matrix(pose[joint])).multiply(matrix(pose[end]))
    const turned = swing(bones, pose, world, joint, end, points[i+1].applyMatrix4(base))
    edits.set(joint, turned)
    world[joint] = parent.clone().multiply(matrix(turned))
  }
  edits.set(id, pose[id])
  return spreadPose(bones, pose, group, edits)
}

// The two arc controls read from the current sampled pose, so they also
// follow scrubbing and undo. Distribute a change over the actual pivots.
export function arcControls(bones: Joint[], pose: Transform[], group: number[], id: number) {
  const selected = bones[id].chain!, cape = selected.kind === 'Cape'
  const tips = new Set(group)
  for (const i of group) tips.delete(bones[i].parent)
  const pivots = group.filter(i => !tips.has(i))
  const angles = (i: number) => degrees(delta(bones[i], pose[i]).rotation)
  const strand = pivots.filter(i => bones[i].chain!.strand === selected.strand)
  const sum = (axis: number) => strand.reduce((n,i) => n + angles(i)[axis], 0)
  const bend = sum(0), sway = cape ? sum(2) : -sum(1)
  function adjust(control: 'bend' | 'sway', value: number) {
    const edits: PoseEdits = new Map()
    if (!strand.length) return edits
    const amount = (value - (control === 'bend' ? bend : sway)) / strand.length
    for (const i of pivots) {
      const a = angles(i)
      if (control === 'bend') a[0] += amount
      else if (cape) a[2] += amount
      else a[1] -= amount
      const turn = quat(bones[i].rotation).multiply(quat(rotation(a))).normalize().toArray()
      edits.set(i, { ...pose[i], rotation: turn })
    }
    for (const i of tips) edits.set(i, pose[i])
    return edits
  }
  return { bend, sway, adjust, enabled: !!strand.length }
}
