import { Box3, Vector3 } from 'three'
import { bounds, jointName, limit, MAX_BONES, mirrorIndex, origin, role, worldMatrices } from './rig'
import type { Joint, Part, Point, Project, Skin } from './rig'
import { copySkin, influence } from './skin'

export const digits = ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb'] as const
export type Digit = typeof digits[number]
export interface FingerOptions {
  hand: number
  digit: Digit | 'All'
  size: number
  spread: number
  paired: boolean
  bind: boolean
}

// Three pivots and a virtual tip in units of hand length: distance from
// wrist, distance toward the thumb, depth toward the palm.
const shapes: Record<Digit, Point[]> = {
  Index:  [[.42,.22,0], [.61,.24,0], [.76,.26,0], [.92,.29,.02]],
  Middle: [[.44,.07,0], [.65,.08,0], [.83,.09,0], [1,.10,.02]],
  Ring:   [[.42,-.08,0], [.61,-.09,0], [.79,-.10,0], [.95,-.10,.02]],
  Pinky:  [[.39,-.22,0], [.56,-.23,0], [.72,-.24,0], [.85,-.26,.02]],
  Thumb:  [[.10,.20,.13], [.24,.31,.22], [.36,.39,.29], [.51,.48,.37]],
}
export function fingerPlan(bones: Joint[], options: FingerOptions) {
  const { hand, digit, paired } = options
  const hands = paired ? [hand, mirrorIndex(bones, hand)] : [hand]
  return hands.filter(id => bones[id]).map(id => ({
    id, add: digits.filter(d => {
      if (digit !== 'All' && d !== digit) return false
      const match = d === 'Pinky' ? /pinky|little/i : new RegExp(d, 'i')
      return !bones.some(b => b.parent === id && match.test(b.name))
    }),
  })).filter(row => row.add.length)
}

// A fitted wrist may not be centered exactly on the fingers. Measure the
// distal cross-section in the hand plane. Include previous finger chains so
// adding the digits one at a time doesn't skew the next placement.
function handFrame(p: Project, hand: number, side: number, wrist: Vector3, forward: Vector3, length: number) {
  const flat = Math.abs(forward.x) > .94, middle = new Vector3(), v = new Vector3()
  const family = p.bones.map((_,i) => {
    while (i >= 0 && i !== hand) i = p.bones[i].parent
    return i === hand
  })
  const samples: Vector3[] = []
  for (const [i, part] of p.parts.entries()) {
    const pos = part.geometry.attributes.position, skin = p.skins[i]
    for (let j = 0; j < pos.count; j++) {
      let weight = 0
      for (let k = j*4; k < j*4+4; k++) if (family[skin.joints[k]]) weight += skin.weights[k]
      if (weight < .25) continue
      v.fromBufferAttribute(pos, j).sub(wrist).divideScalar(length)
      if (v.dot(forward) > .48 && v.lengthSq() < 1.5) { middle.add(v); samples.push(v.clone()) }
    }
  }
  // In an A-pose the fingers often hang more vertically than the forearm.
  middle.setZ(0).normalize()
  if (!flat && middle.dot(forward) > .84) forward.copy(middle)
  const thumb = flat ? new Vector3(0, 0, 1) : new Vector3(side * forward.y, -side * forward.x, 0)
  const palm = flat ? forward.clone().cross(thumb).multiplyScalar(side) : new Vector3(0, 0, 1)
  const section = new Box3()
  for (const v of samples) {
    const x = v.dot(forward), y = v.dot(thumb), z = v.dot(palm)
    if (x > .54 && x < .83 && Math.abs(y) < .4 && Math.abs(z) < .22) section.expandByPoint(v.set(x,y,z))
  }
  const center = section.getCenter(new Vector3()), size = section.getSize(new Vector3())
  if (size.y < .32) center.set(0,0,0)
  const curl = size.y < .32 ? 0 : limit((size.z - .18) * .7, 0, .18)
  return { flat, forward, thumb, palm, center, curl }
}

// Separate shells (a common way to model fingers) must not split between
// adjacent digits. Weld coincident seam vertices for connectivity only, never
// modify the original geometry. Continuous hands use per-vertex distances.
function islands(part: Part, points: Map<number, Vector3>) {
  const { index, attributes: { position } } = part.geometry
  const parent = new Int32Array(position.count).fill(-1), weld = new Map<string, number>()
  for (const [i,v] of points) {
    const key = `${Math.round(v.x*1e4)},${Math.round(v.y*1e4)},${Math.round(v.z*1e4)}`
    if (!weld.has(key)) weld.set(key, i)
    parent[i] = weld.get(key)!
  }
  function root(i: number) {
    if (parent[i] < 0) return -1
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] }
    return i
  }
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    let first = -1
    for (let j = i; j < i + 3; j++) {
      const id = root(index ? index.getX(j) : j)
      if (id < 0) continue
      if (first < 0) first = id
      else parent[id] = first
    }
  }
  const groups = new Map<number, number[]>()
  for (const i of points.keys()) {
    const id = root(i)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(i)
  }
  return groups.values()
}

interface Link { digit: Digit; id: number; start: Vector3; axis: Vector3; prev: number; next: number }
function nearest(v: Vector3, links: Link[], digit?: Digit) {
  const diff = new Vector3()
  let link: Link | undefined, dist = digit ? Infinity : .16 ** 2, at = 0
  for (const l of links) {
    if (digit && digit !== l.digit) continue
    diff.subVectors(v, l.start)
    const t = diff.dot(l.axis) / l.axis.lengthSq()
    const d = diff.addScaledVector(l.axis, -limit(t, 0, 1)).lengthSq()
    if (d < dist) { dist = d; link = l; at = t }
  }
  return { link, at }
}
// Only split the existing wrist share. Never evict another influence to make
// room for blending at a knuckle. Painted rows stay bit-for-bit unchanged.
function bindFingers(part: Part, skin: Skin, hand: number, wrist: Vector3, axes: ReturnType<typeof handFrame>, scale: number, links: Link[]) {
  const pos = part.geometry.attributes.position, v = new Vector3(), points = new Map<number, Vector3>()
  for (let i = 0; i < pos.count; i++) {
    if (!influence(skin, i, hand)) continue
    v.fromBufferAttribute(pos, i).sub(wrist).divideScalar(scale)
    const x = v.dot(axes.forward)
    if (x > 0 && v.lengthSq() < 1.6) points.set(i, new Vector3(x, v.dot(axes.thumb), v.dot(axes.palm)))
  }
  if (!points.size) return 0
  let count = 0
  for (const group of islands(part, points)) {
    const box = new Box3().setFromPoints(group.map(i => points.get(i)!))
    const size = box.getSize(new Vector3())
    // Keep small components rigid. For longer, narrow pieces constrain the
    // search to one digit; skip broad palm-only shells short of the tips.
    const narrow = size.y < .39
    const center = narrow ? nearest(box.getCenter(v), links) : null
    if (center ? !center.link : box.max.x < .7) continue
    const small = center && size.x < .26
    for (const i of group) {
      if (skin.painted[i]) continue
      const { link, at } = small ? center : nearest(points.get(i)!, links, center?.link?.digit)
      if (!link || link.id < 0) continue
      let slot = -1, free = -1
      for (let j = i * 4; j < i * 4 + 4; j++) {
        if (!skin.weights[j]) free = j
        else if (skin.joints[j] === hand) slot = j
      }
      const { id, prev, next } = link
      const other = at < .5 ? prev : next
      const blend = limit(.5 - (at < .5 ? at : 1 - at) * 2, 0, 1)
      if (other !== id && blend > .001 && blend < .999 && free >= 0) {
        const weight = skin.weights[slot]
        skin.joints[slot] = id; skin.weights[slot] = weight * (1 - blend)
        skin.joints[free] = other; skin.weights[free] = weight * blend
      } else skin.joints[slot] = blend > .5 ? other : id
      if (skin.joints[slot] !== hand) count++
    }
  }
  return count
}

export function addFingerChains(p: Project, options: FingerOptions) {
  const plan = fingerPlan(p.bones, options)
  const total = plan.reduce((n, row) => n + row.add.length * 3, 0)
  if (!total) throw new Error('These fingers already exist on the selected hand.')
  if (p.bones.length + total > MAX_BONES) throw new Error(`Limit: ${MAX_BONES} bones. Add fewer fingers.`)
  const bones = p.bones.slice(), skins = options.bind ? p.skins.map(copySkin) : p.skins
  const names = [...p.bones, ...p.parts].map(b => b.name)
  const box = bounds(p.parts), size = box.getSize(new Vector3()), length = (size.y || size.length()) * .105
  const bind = worldMatrices(p.bones)
  let weighted = 0, top = false
  for (const { id, add } of plan) {
    const wrist = new Vector3().setFromMatrixPosition(bind[id]), inverse = bind[id].clone().invert()
    const parent = bind[bones[id].parent], name = role(bones[id].name)
    const side = name.endsWith('_l') ? 1 : name.endsWith('_r') ? -1 : wrist.x >= box.getCenter(new Vector3()).x ? 1 : -1
    const forward = parent ? wrist.clone().sub(new Vector3().setFromMatrixPosition(parent)).setZ(0).normalize() : new Vector3()
    if (!forward.lengthSq()) forward.set(side, 0, 0)
    const axes = handFrame(p, id, side, wrist, forward, length)
    if (id === plan[0].id) top = axes.flat
    const links: Link[] = [], scale = length * options.size / 100
    // Include unselected fingers as distance competitors, not new bones. A
    // single index chain must not take the weights of the middle finger.
    for (const digit of digits) {
      const points = shapes[digit].map(([x,y,z]) => new Vector3(x, y * options.spread / 100, z))
      if (digit !== 'Thumb') points.forEach((pt, n) => {
        pt.y += axes.center.y
        pt.z += axes.center.z + axes.curl * (n / 3) ** 2
      })
      let prev = id, local = new Vector3()
      for (let n = 0; n < 3; n++) {
        const index = add.includes(digit) ? bones.length : -1, start = points[n]
        links.push({ digit, id: index, start, axis: points[n+1].clone().sub(start), prev, next: n < 2 ? index + 1 : index })
        if (index < 0) continue
        const offset = wrist.clone().addScaledVector(forward, scale * start.x).addScaledVector(axes.thumb, scale * start.y)
          .addScaledVector(axes.palm, scale * start.z).applyMatrix4(inverse)
        const name = jointName(`${digit}_0${n + 1}_${side > 0 ? 'L' : 'R'}`, names)
        bones.push({ ...origin(), parent: prev, name, position: offset.clone().sub(local).toArray() })
        prev = index; local = offset; names.push(name)
      }
    }
    if (options.bind) skins.forEach((skin,i) => { weighted += bindFingers(p.parts[i], skin, id, wrist, axes, scale, links) })
  }
  return { project: { ...p, bones, skins }, total, weighted, top }
}
