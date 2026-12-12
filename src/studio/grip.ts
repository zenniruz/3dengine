import { Matrix4, Quaternion, Vector3 } from 'three'
import { bounds, matrix, origin, quat, role, rotation, unpack, vec, worldMatrices } from './rig'
import type { HeldProp, Joint, Part, Point, Project, Transform } from './rig'
import { limb, reach } from './pose'
import type { PoseEdits } from './pose'

// Distances are fractions of character height. In the common grip frame +Z
// points along the fingers, X across the two palms and Y up.
const width = .13, palm = .05
const point = (m: Matrix4) => new Vector3().setFromMatrixPosition(m)
function handSide(bone: Joint) {
  const part = role(bone.name)
  return part === 'hand_l' ? 1 : part === 'hand_r' ? -1 : 0
}

export function defaultHand(bones: Joint[], selected: number) {
  for (let i = selected; bones[i]; i = bones[i].parent) {
    if (handSide(bones[i]) || role(bones[i].name) === 'hand') return i
  }
  for (const side of [-1, 1]) {
    const id = bones.findIndex(b => handSide(b) === side)
    if (id >= 0) return id
  }
  const hand = bones.findIndex(b => role(b.name) === 'hand')
  return hand >= 0 ? hand : Math.max(0, selected)
}

function handBasis(bones: Joint[], bind: Matrix4[], id: number) {
  const side = handSide(bones[id]), parent = bind[bones[id].parent]
  if (!side || !parent) return { side, rotation: new Quaternion(), clearance: 0 }
  // Prefer the knuckles when the source has fingers. For the 21-joint
  // template assume palms down on a T-pose, forward on an A-pose.
  const knuckle = (name: RegExp) => bind[bones.findIndex(b => b.parent === id && name.test(b.name))]
  const index = knuckle(/index/i), little = knuckle(/pinky|little/i)
  const forward = point(bind[id]).sub(point(parent)).setZ(0).normalize()
  if (!forward.lengthSq()) forward.set(side, 0, 0)
  const horizontal = Math.abs(forward.x) > .94
  const across = new Vector3(0, 0, -side)
  if (horizontal) across.crossVectors(new Vector3(0, 0, 1), forward).normalize()
  if (index && little) {
    const direction = point(index).lerp(point(little), .5).sub(point(bind[id])).normalize()
    const span = point(index).sub(point(little))
    const normal = span.clone().cross(direction).normalize()
    // The thumb base sits on the palm side. Use it to disambiguate the
    // normal on a forward-facing hand, avoiding a 180° grip flip.
    const thumb = knuckle(/thumb/i)
    if (thumb && side * normal.dot(point(thumb).sub(point(bind[id]))) > span.length() * .1) normal.negate()
    if (normal.lengthSq()) { forward.copy(direction); across.copy(normal) }
  }
  const up = forward.clone().cross(across)
  const frame = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(across, up, forward))
  const rotation = quat(unpack(bind[id]).rotation).invert().multiply(frame).normalize()
  return { rotation, side, clearance: horizontal || index ? .013 : .022 }
}

// A light bend on recognized finger chains. Transform the common grip axis
// into each phalanx's own rest basis; no assumptions about local Euler axes.
function curlFingers(bones: Joint[], pose: Transform[], bind: Matrix4[], hand: number, basis: Quaternion, edits: PoseEdits) {
  if (!bones.some(b => b.parent === hand && /index|middle|pinky|little/i.test(b.name))) return
  const up = new Vector3(0, 1, 0).applyQuaternion(quat(unpack(bind[hand]).rotation).multiply(basis))
  const side = handSide(bones[hand])
  function curl(parent: number, depth: number) {
    if (depth === 3) return
    bones.forEach((b,i) => {
      if (b.parent !== parent || !/index|middle|ring|pinky|little/i.test(b.name)) return
      const axis = up.clone().applyQuaternion(quat(unpack(bind[i]).rotation).invert())
      const q = new Quaternion().setFromAxisAngle(axis, -side * [.08, .45, .55][depth])
      edits.set(i, { ...pose[i], rotation: quat(b.rotation).multiply(q).normalize().toArray() })
      curl(i, depth + 1)
    })
  }
  curl(hand, 0)
}

export function characterHeight(parts: Part[]) {
  const size = bounds(parts).getSize(new Vector3())
  return size.y || Math.max(size.x, size.z)
}

function spacing(height: number, clearance: number, parts?: Part[]) {
  // Narrow models start closer to the chosen palm, not floating in the middle.
  return clearance * height + (parts ? bounds(parts).getSize(new Vector3()).x : width * height) / 2
}

export function propSocket(p: Project, id: number, parts: Part[]): Transform {
  const height = characterHeight(p.parts)
  if (id === -1) {
    const center = bounds(p.parts).getCenter(new Vector3())
    return { ...origin(), position: center.addScaledVector(new Vector3(.23,.12,.22), height).toArray() }
  }
  const bind = worldMatrices(p.bones)
  const { side, clearance, rotation } = handBasis(p.bones, bind, id)
  const joint = unpack(bind[id]), scale = new Vector3(1, 1, 1).divide(vec(joint.scale))
  // Unknown bones have no palm frame. Start in front of the joint rather
  // than burying the centered mesh inside the torso at local zero.
  if (!side) rotation.copy(quat(joint.rotation).invert())
  const offset = side ? new Vector3(-side * spacing(height, clearance, parts), 0, palm * height)
    : new Vector3(0, 0, .1 * height + bounds(parts).getSize(new Vector3()).z / 2)
  return { position: offset.applyQuaternion(rotation).multiply(scale).toArray(), rotation: rotation.toArray(), scale: scale.toArray() }
}

export function gripBounds(prop: HeldProp) {
  const box = bounds(prop.parts)
  return prop.meshOffset ? box.translate(vec(prop.meshOffset)) : box
}

// Change the socket's parent in the *current pose*, not the bind pose. The
// grip and its keyed TRS stay untouched. An optional point in grip space
// becomes the new pivot: move the socket by the transformed point and move
// every mesh the opposite way locally, so nothing jumps at this frame.
export function remount(p: Project, pose: Transform[], id: number, anchor?: Point, grip = p.prop!.grip): HeldProp {
  const prop = p.prop!
  if (id === prop.bone && !anchor) return prop
  const world = worldMatrices(p.bones, pose)
  const socket = matrix(prop.socket)
  if (prop.bone >= 0) socket.premultiply(world[prop.bone])
  let meshOffset = prop.meshOffset
  if (anchor) {
    const shift = vec(anchor).multiply(vec(grip.scale)).applyQuaternion(quat(grip.rotation))
    socket.multiply(new Matrix4().makeTranslation(shift))
    meshOffset = vec(meshOffset ?? [0, 0, 0]).sub(vec(anchor)).toArray()
  }
  if (id >= 0) socket.premultiply(world[id].clone().invert())
  const local = unpack(socket)
  // A TRS node cannot represent shear. Don't silently distort the object
  // when a rotated parent inherits incompatible axis scales.
  if (!socket.determinant() || matrix(local).elements.some((n,i) => !Number.isFinite(n)
    || Math.abs(n - socket.elements[i]) > 1e-5 * Math.max(1, Math.abs(n)))) {
    throw new Error('Cannot keep this placement. Use a bone with uniform scale.')
  }
  return { ...prop, bone: id, socket: local, meshOffset,
    pickedBone: anchor ? id : prop.pickedBone, pickedPoint: anchor ?? prop.pickedPoint }
}

// A prop owns the freshly decoded meshes, not the source rig, weights or clips.
// Fit the whole set once, never each mesh individually or on every frame.
export function fitProp(p: Project, name: string, parts: Part[], bone = -1): HeldProp {
  const box = bounds(parts), center = box.getCenter(new Vector3()), size = box.getSize(new Vector3())
  const factor = width * characterHeight(p.parts) / Math.max(size.x, size.y, size.z)
  for (const { geometry } of parts) geometry.translate(-center.x, -center.y, -center.z).scale(factor, factor, factor)
  return { name, parts, bone, socket: propSocket(p, bone, parts), grip: origin() }
}

// “Start near” is only a placement aid. Take a snapshot of the requested
// joint's socket now; even a hand-sized fit stays independent until Connect.
export function placeProp(p: Project, pose: Transform[], name: string, parts: Part[], near = -1) {
  const prop = fitProp(p, name, parts, near)
  if (near < 0) return prop
  const socket = unpack(worldMatrices(p.bones, pose)[near].multiply(matrix(prop.socket)))
  return { ...prop, bone: -1, socket, ...(near >= 0 && { pickedBone: near, pickedPoint: [0, 0, 0] as Point }) }
}

/** Both hands share one animated frame. Solve at authoring time and keep the
 * results as regular keys; never override imported curves during playback. */
export function holdPose(bones: Joint[], pose: Transform[], height: number,
  { sway = 0, pulse = 0, fold = 0, prop }: { sway?: number; pulse?: number; fold?: number; prop?: HeldProp } = {}) {
  const edits: PoseEdits = new Map()
  const arms = [1, -1].map(side => {
    const end = bones.findIndex(b => handSide(b) === side)
    return end < 0 ? null : limb(bones, end)
  })
  if (!arms[0] || !arms[1] || arms[0].upper === arms[1].upper) return edits
  if (prop && !arms.some(arm => arm?.end === prop.bone)) return edits
  const world = worldMatrices(bones, pose), bind = worldMatrices(bones)
  const left = point(world[arms[0].upper]), right = point(world[arms[1].upper])
  const center = left.clone().lerp(right, .5)
  const across = left.sub(right).setY(0).normalize()
  if (!across.lengthSq()) return edits
  const forward = new Vector3(-across.z, 0, across.x)
  const facing = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(forward.x, forward.z))
  const frame = facing.multiply(quat(rotation([fold * 22 - pulse * 7, sway * 2, fold * -10])))
  center.y += height * (.035 + sway * .004 + pulse * .017 - fold * .12)
  let depth = height * (.30 - pulse * .035 - fold * .075)
  const targets = [arms[0], arms[1]].map(chain => {
    const { side, clearance, rotation: basis } = handBasis(bones, bind, chain.end)
    const wrist = new Vector3(side * spacing(height, clearance, prop?.parts), 0, -palm * height)
    return { chain, side, clearance, basis, wrist }
  })
  if (prop) {
    // Evaluate the prop in the shared grip frame. An explicit refit moves
    // the supporting palm to the far edge without changing the primary grip.
    const primary = targets.find(t => t.chain.end === prop.bone)!
    const support = targets.find(t => t !== primary)!
    const scale = vec(unpack(world[prop.bone]).scale)
    const inFrame = new Matrix4().compose(primary.wrist, primary.basis.clone().invert(), scale)
      .multiply(matrix(prop.socket)).multiply(matrix(prop.grip))
    const box = gripBounds(prop).applyMatrix4(inFrame)
    box.getCenter(support.wrist)
    support.wrist.x += support.side * (height * support.clearance + box.getSize(new Vector3()).x / 2)
    support.wrist.z -= palm * height
  }
  for (const { chain, wrist } of targets) {
    wrist.applyQuaternion(frame).add(center)
    // Choose one depth reachable by both arms, including shorter fitted rigs.
    const a = point(world[chain.upper]), b = point(world[chain.bend]), c = point(world[chain.end])
    const radius = .97 * (a.distanceTo(b) + b.distanceTo(c))
    const delta = wrist.clone().sub(a), z = delta.dot(forward)
    depth = Math.min(depth, Math.sqrt(Math.max(0, radius * radius - delta.lengthSq() + z * z)) - z)
  }
  for (const { chain, side, basis, wrist } of targets) {
    const orientation = frame.clone().multiply(basis.clone().invert())
    const pole = across.clone().multiplyScalar(side * .55).setY(-1)
    const solved = reach(bones, pose, world, chain, wrist.addScaledVector(forward, Math.max(0, depth)), orientation, pole)
    if (!solved.size) return new Map<number, Transform>()
    solved.forEach((value, id) => edits.set(id, value))
    curlFingers(bones, pose, bind, chain.end, basis, edits)
  }
  return edits
}
