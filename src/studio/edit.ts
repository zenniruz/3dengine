import { Vector3 } from 'three'
import { applyDelta, bounds, delta, emptySkin, jointName, MAX_BONES, mirrorIndex, origin, reflectX, reparent, role, vec, worldLocal, worldMatrices } from './rig'
import type { HeldProp, Joint, Point, Project, Transform } from './rig'
import { copySkin } from './skin'

// The drawn link ends at the selected joint. Change that offset, not the
// joint's scale (which only affects its children and skin). Length is measured
// in world units so this also works below rotated and scaled imports.
export function boneLength(bones: Joint[], id: number) {
  const parent = bones[id].parent
  if (parent < 0) return 0
  const world = worldMatrices(bones)
  return new Vector3().setFromMatrixPosition(world[id]).distanceTo(new Vector3().setFromMatrixPosition(world[parent]))
}
export function resizedBone(bones: Joint[], id: number, length: number): Joint {
  const b = bones[id]
  if (b.parent < 0 || !Number.isFinite(length) || length <= 0) return b
  const current = boneLength(bones, id)
  const position = current > 1e-10 ? vec(b.position).multiplyScalar(length / current)
    : new Vector3(0, length / new Vector3().setFromMatrixColumn(worldMatrices(bones)[b.parent], 1).length(), 0)
  return { ...b, position: position.toArray() }
}
function extension(project: Project, parent: number, length?: number): Point {
  const { bones } = project, world = worldMatrices(bones), joint = bones[parent]
  const start = new Vector3().setFromMatrixPosition(world[parent])
  const direction = joint.parent < 0 ? new Vector3() : start.clone().sub(new Vector3().setFromMatrixPosition(world[joint.parent]))
  const size = bounds(project.parts).getSize(new Vector3()), height = size.y || size.length()
  const step = /^hand(_[lr])?$/.test(role(joint.name)) ? height * .045 : Math.min(direction.length(), height * .08)
  if (direction.lengthSq() < 1e-20) direction.setFromMatrixColumn(world[parent], 1)
  return direction.setLength(length ?? (step || height * .08)).add(start).applyMatrix4(world[parent].clone().invert()).toArray()
}
export function insertBone(project: Project, name: string, parent: number, length?: number): Project {
  if (project.bones.length >= MAX_BONES) throw new Error(`Limit: ${MAX_BONES} bones.`)
  const newBone: Joint = {
    ...origin(), parent, name: jointName(name, [...project.bones, ...project.parts].map(b => b.name)),
    position: parent < 0 ? bounds(project.parts).getCenter(new Vector3()).toArray() : extension(project, parent, length),
  }
  const skins = project.bones.length ? project.skins : project.parts.map(p => {
    const s = emptySkin(p.geometry.attributes.position.count)
    for (let i = 0; i < s.painted.length; i++) s.weights[4 * i] = 1
    return s
  })
  return { ...project, bones: [...project.bones, newBone], skins }
}
// Repeated extension builds a chain without going through a dialog. Generate
// matching suffixes even when other child bones have already been added.
export function extendBone(project: Project, parent: number, paired: boolean) {
  const opposite = paired ? mirrorIndex(project.bones, parent) : -1
  if (opposite < 0) return insertBone(project, 'Bone', parent)
  if (project.bones.length + 2 > MAX_BONES) throw new Error(`Limit: ${MAX_BONES} bones. Turn off Mirror editing to add one.`)
  const left = /_l$/.test(role(project.bones[parent].name))
  const names = new Set([...project.bones, ...project.parts].map(b => b.name.toLowerCase()))
  let i = 1
  while (names.has(`bone_${i}_l`) || names.has(`bone_${i}_r`)) i++
  const result = insertBone(project, `Bone_${i}_${left ? 'L' : 'R'}`, parent)
  return insertBone(result, `Bone_${i}_${left ? 'R' : 'L'}`, opposite)
}
// Prop keys belong to one object, not to whichever bone is selected. Undo
// restores the prop and its curves together; a replacement starts clean.
export function replaceProp(project: Project, prop?: HeldProp): Project {
  const clips = project.clips.map(clip => clip.propKeys ? { ...clip, propKeys: undefined } : clip)
  return { ...project, prop, clips }
}
export function removeBone(project: Project, id: number): Project {
  const parent = project.bones[id].parent
  const remap = (i: number) => i > id ? i - 1 : i
  let bones = project.bones.slice()
  bones.forEach((b, i) => { if (b.parent === id) bones = reparent(bones, i, parent) })
  bones.splice(id, 1)
  bones = bones.map(b => ({ ...b, parent: remap(b.parent) }))
  if (!bones.length) return { ...project, bones, skins: [], clips: [], prop: undefined }
  const skins = project.skins.map(source => {
    const skin = copySkin(source)
    const replacement = Math.max(0, remap(parent))
    for (let j = 0; j < skin.joints.length; j++) {
      const next = skin.joints[j] === id ? replacement : remap(skin.joints[j])
      skin.joints[j] = skin.weights[j] ? next : 0
      // A row may already contain the deleted bone's parent. Merge duplicates.
      for (let k = j - j % 4; k < j; k++) if (skin.weights[k] && skin.joints[k] === next) {
        skin.weights[k] += skin.weights[j]; skin.weights[j] = 0; skin.joints[j] = 0
      }
    }
    return skin
  })
  const remapTracks = <T>(rows: Record<number, T>) => Object.fromEntries(
    Object.entries(rows).filter(([i]) => Number(i) !== id).map(([i, t]) => [remap(Number(i)), t]))
  const clips = project.clips.map(c => ({ ...c, tracks: remapTracks(c.tracks), layers: c.layers && remapTracks(c.layers) }))
  const prop = project.prop && project.prop.bone !== id ? { ...project.prop, bone: remap(project.prop.bone) } : undefined
  const next = { ...project, bones, skins, clips, prop }
  return project.prop && !prop ? replaceProp(next) : next
}
export function editRest(bones: Joint[], id: number, local: Transform, counterpart: number, keepChildren: boolean) {
  const out = bones.map((b, i) => i === id ? { ...b, ...local } : b)
  const world = worldMatrices(out)
  if (counterpart !== -1) {
    const mirrored = worldLocal(reflectX(world[id]), world[bones[counterpart].parent])
    out[counterpart] = { ...bones[counterpart], ...mirrored }
  }
  if (keepChildren) {
    const before = worldMatrices(bones), after = worldMatrices(out)
    out.forEach((b, i) => {
      if (b.parent === id || (counterpart >= 0 && b.parent === counterpart)) {
        out[i] = { ...b, ...worldLocal(before[i], after[b.parent]) }
      }
    })
  }
  return out
}
export function reflectPose(bones: Joint[], pose: Transform[], id: number, value: Transform, mirror: number) {
  const local = pose.slice(); local[id] = applyDelta(bones[id], value)
  const w = worldMatrices(bones, local)
  return delta(bones[mirror], worldLocal(reflectX(w[id]), w[bones[mirror].parent]))
}
