import { Vector3 } from 'three'
import { applyDelta, bounds, delta, emptySkin, jointName, origin, reflectX, reparent, worldLocal, worldMatrices } from './rig'
import type { Joint, Project, Transform } from './rig'
import { copySkin } from './skin'

export function insertBone(project: Project, name: string, parent: number): Project {
  const box = bounds(project.parts)
  const newBone: Joint = {
    ...origin(), parent, name: jointName(name, [...project.bones, ...project.parts].map(b => b.name)),
    position: parent < 0 ? box.getCenter(new Vector3()).toArray() : [0, box.getSize(new Vector3()).y * .09, 0],
  }
  const skins = project.bones.length ? project.skins : project.parts.map(p => {
    const s = emptySkin(p.geometry.attributes.position.count)
    for (let i = 0; i < s.painted.length; i++) s.weights[4 * i] = 1
    return s
  })
  return { ...project, bones: [...project.bones, newBone], skins }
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
  const clips = project.clips.map(c => ({ ...c, tracks: Object.fromEntries(
    Object.entries(c.tracks).filter(([i]) => Number(i) !== id).map(([i, t]) => [remap(Number(i)), t]),
  ) }))
  const prop = project.prop && project.prop.bone !== id ? { ...project.prop, bone: remap(project.prop.bone) } : undefined
  return { ...project, bones, skins, clips, prop }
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
