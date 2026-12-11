import { Vector3 } from 'three'
import { emptySkin, limit, worldMatrices } from './rig'
import type { Joint, Skin } from './rig'

export function copySkin(skin: Skin) {
  return { joints: skin.joints.slice(), weights: skin.weights.slice(), painted: skin.painted.slice() }
}
export function influence(skin: Skin, index: number, bone: number) {
  // Padding also uses joint zero, so do not stop at an empty slot.
  for (let i = 4 * index; i < 4 * index + 4; i++) if (skin.weights[i] && skin.joints[i] === bone) return skin.weights[i]
  return 0
}
// If the vertex only has one influence, redistribute to its parent, or to a
// second root if available. A one-bone rig must always retain 100% influence.
export function fallbackBone(bones: Joint[], id: number) {
  const parent = bones[id].parent
  return parent >= 0 ? parent : id === 0 && bones.length > 1 ? 1 : 0
}
export function setInfluence(skin: Skin, index: number, bone: number, weight: number, fallback: number) {
  const w = limit(weight, 0, 1), start = index * 4
  if (w === 0 && influence(skin, index, bone) === 0) return
  const others: [number, number][] = []
  for (let i = start; i < start + 4; i++) {
    if (skin.weights[i] && skin.joints[i] !== bone) others.push([skin.joints[i], skin.weights[i]])
  }
  if (!others.length && fallback !== bone && fallback >= 0) others.push([fallback, 1])
  others.sort((a, b) => b[1] - a[1]).splice(3)
  const total = others.reduce((s, pair) => s + pair[1], 0)
  for (let i = 0; i < 4; i++) {
    const value = i === 0 ? (total ? w : 1) : others[i - 1] ? others[i - 1][1] / total * (1 - w) : 0
    skin.weights[start + i] = value
    skin.joints[start + i] = value === 0 ? 0 : i ? others[i - 1][0] : bone
  }
  skin.painted[index] = 1
}

/** Geometry-only worker input. Coordinates are baked into model space on import. */
export interface Surface { points: Float32Array; indices?: Uint32Array }
export type Topology = { islands: number; openEdges: number; welded: number }
export function topology(surfaces: Surface[], epsilon: number): Topology {
  const lookup = new Map<string, number>()
  const parents: number[] = []
  const edges = new Map<number, number>()
  let total = 0
  function find(id: number): number {
    while (id !== parents[id]) { parents[id] = parents[parents[id]]; id = parents[id] }
    return id
  }
  function edge(a: number, b: number) {
    if (a === b) return
    parents[find(a)] = find(b)
    // IDs are bounded by the import vertex limit (< 2^21).
    const id = Math.min(a, b) * 2 ** 21 + Math.max(a, b)
    edges.set(id, (edges.get(id) ?? 0) + 1)
  }
  for (const { points, indices } of surfaces) {
    const ids = new Uint32Array(points.length / 3)
    for (let i = 0; i < ids.length; i++) {
      const key = `${Math.round(points[3 * i] / epsilon)},${Math.round(points[3 * i + 1] / epsilon)},${Math.round(points[3 * i + 2] / epsilon)}`
      if (!lookup.has(key)) { lookup.set(key, parents.length); parents.push(parents.length) }
      ids[i] = lookup.get(key)!
    }
    total += ids.length
    for (let i = 0; i < (indices?.length ?? ids.length); i += 3) {
      const a = ids[indices?.[i] ?? i], b = ids[indices?.[i + 1] ?? i + 1], c = ids[indices?.[i + 2] ?? i + 2]
      edge(a, b); edge(b, c); edge(c, a)
    }
  }
  let openEdges = 0
  for (const count of edges.values()) if (count !== 2) openEdges++
  return { islands: parents.filter((p, i) => p === i).length, openEdges, welded: total - lookup.size }
}

export interface Segment { x: number; y: number; z: number; dx: number; dy: number; dz: number; lengthSq: number }
export function segments(bones: Joint[]): Segment[] {
  const p = worldMatrices(bones).map(m => new Vector3().setFromMatrixPosition(m))
  return bones.map((b, i) => {
    const child = bones.findIndex(c => c.parent === i)
    const start = p[i]
    const d = child >= 0 ? p[child].clone().sub(start)
      : b.parent >= 0 ? start.clone().sub(p[b.parent]).multiplyScalar(.33) : new Vector3()
    return { x: start.x, y: start.y, z: start.z, dx: d.x, dy: d.y, dz: d.z, lengthSq: d.lengthSq() || 1 }
  })
}

/** Smooth inverse-distance capsule falloff. Four nearest segments, no dense N×B matrix. */
export function bind(points: Float32Array, bones: Segment[], height: number, previous?: Skin): Skin {
  if (!bones.length || !(height > 0)) throw new Error('Binding requires a skeleton and a non-empty model.')
  const skin = previous ? copySkin(previous) : emptySkin(points.length / 3)
  const closest = new Float64Array(4), ids = new Uint16Array(4)
  const softness = (height * .027) ** 2
  for (let v = 0; v < skin.painted.length; v++) {
    if (skin.painted[v]) continue
    closest.fill(Infinity)
    for (let i = 0; i < bones.length; i++) {
      const b = bones[i]
      const x = points[3 * v] - b.x, y = points[3 * v + 1] - b.y, z = points[3 * v + 2] - b.z
      const t = limit((x * b.dx + y * b.dy + z * b.dz) / b.lengthSq, 0, 1)
      const d = (x - t * b.dx) ** 2 + (y - t * b.dy) ** 2 + (z - t * b.dz) ** 2
      if (d >= closest[3]) continue
      let k = 3
      while (k > 0 && closest[k - 1] > d) {
        closest[k] = closest[k - 1]; ids[k] = ids[k - 1]; k--
      }
      closest[k] = d; ids[k] = i
    }
    let sum = 0
    for (let k = 0; k < 4; k++) {
      const w = ((closest[0] + softness) / (closest[k] + softness)) ** 3
      skin.weights[v * 4 + k] = w < .001 ? 0 : w
      skin.joints[v * 4 + k] = w < .001 ? 0 : ids[k]
      sum += skin.weights[v * 4 + k]
    }
    for (let k = 0; k < 4; k++) skin.weights[v * 4 + k] /= sum
  }
  return skin
}
