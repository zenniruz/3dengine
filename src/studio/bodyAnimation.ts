import { Box3, Quaternion, Vector3 } from 'three'
import { MAX_SAMPLES, defaultFit, humanoid, origin, quat, role, rotation, worldMatrices } from './rig'
import type { Joint, Motion, Point } from './rig'
import { retarget } from './motion'

/** Model-facing rotations are XYZ Euler degrees about the canonical character axes. */
export interface BodyJointPose { id: string; rotation: Point }
export type BodyEase = 'linear' | 'in' | 'out' | 'in_out' | 'hold'
export interface BodyPose { frame: number; joints: BodyJointPose[]; hipsOffset?: Point; ease?: BodyEase }
export interface BodyDraft { name: string; frames: number; poses: BodyPose[] }

const MAX_FRAMES = 24 * 30
const REQUIRED_ARM_ROLES = ['upperarm_l', 'forearm_l', 'upperarm_r', 'forearm_r']
function ease(t: number, mode: BodyEase) {
  if (mode === 'hold') return t < 1 ? 0 : 1
  if (mode === 'in') return t * t
  if (mode === 'out') return 1 - (1 - t) * (1 - t)
  if (mode === 'in_out') return t * t * (3 - 2 * t)
  return t
}

/** Stable source rig for text generation: one-meter, Y-up, +Z-forward, T-pose. */
export function bodyTemplate(): Joint[] {
  return humanoid(new Box3(new Vector3(-.5, 0, -.5), new Vector3(.5, 1, .5)), { ...defaultFit, spread: 90 })
}

function validateDraft(draft: BodyDraft, bones: Joint[]) {
  if (!draft.name.trim()) throw new Error('Animation name is required.')
  if (!Number.isInteger(draft.frames) || draft.frames < 1 || draft.frames > MAX_FRAMES)
    throw new Error(`Duration must be between 1 and ${MAX_FRAMES} frames at 24 fps.`)
  if ((draft.frames + 1) * bones.length > MAX_SAMPLES) throw new Error('Animation exceeds the sample limit.')
  if (!Array.isArray(draft.poses) || draft.poses.length < 2) throw new Error('Provide at least a start and end pose.')
  const byRole = new Map<string, number>()
  bones.forEach((bone, i) => {
    const id = role(bone.name)
    if (byRole.has(id)) throw new Error(`Canonical rig has ambiguous joint role: ${id}.`)
    byRole.set(id, i)
  })
  let previous = -1
  for (const pose of draft.poses) {
    if (!Number.isInteger(pose.frame) || pose.frame < 0 || pose.frame > draft.frames || pose.frame <= previous)
      throw new Error('Pose frames must be unique, increasing integers within the clip.')
    previous = pose.frame
    if (!Array.isArray(pose.joints)) throw new Error(`Pose ${pose.frame} must include a joints array.`)
    if (pose.ease !== undefined && !['linear', 'in', 'out', 'in_out', 'hold'].includes(pose.ease))
      throw new Error(`Pose ${pose.frame} has an unsupported easing mode.`)
    const seen = new Set<string>()
    for (const joint of pose.joints) {
      const id = role(joint.id)
      if (!byRole.has(id)) throw new Error(`Unknown canonical joint: ${joint.id}.`)
      if (seen.has(id)) throw new Error(`Duplicate joint ${joint.id} in pose ${pose.frame}.`)
      seen.add(id)
      if (!Array.isArray(joint.rotation) || joint.rotation.length !== 3
        || !joint.rotation.every(Number.isFinite) || joint.rotation.some(a => Math.abs(a) > 180))
        throw new Error(`Joint ${joint.id} needs finite XYZ angles in the range −180° to 180°.`)
    }
    const missing = REQUIRED_ARM_ROLES.filter(id => !seen.has(id))
    if (missing.length) throw new Error(`Pose ${pose.frame} must explicitly set both upper arms and forearms (${missing.join(', ')}).`)
    const offset = pose.hipsOffset ?? [0, 0, 0]
    if (!Array.isArray(offset) || offset.length !== 3 || !offset.every(Number.isFinite)
      || offset.some(n => Math.abs(n) > 1))
      throw new Error(`Pose ${pose.frame} hipsOffset ${JSON.stringify(offset)} must be finite and stay within ±1.0 character heights per axis. For less travel, ask for an in-place action.`)
  }
  if (draft.poses[0].frame !== 0 || draft.poses.at(-1)!.frame !== draft.frames)
    throw new Error('Include explicit poses at frame 0 and the final frame.')
}

/**
 * Convert model-authored canonical-body poses to Rigflow deltas. The model
 * describes fixed character-axis XYZ angles; this function conjugates those
 * turns into each joint's local-rest delta using W^-1 D W. Position is a
 * canonical character-height offset on hips; scale remains unchanged.
 */
export function compileBodyDraft(template: Joint[], draft: BodyDraft): Motion {
  validateDraft(draft, template)
  const bind = worldMatrices(template)
  const restWorld = bind.map(matrix => {
    const worldQ = new Quaternion(); matrix.decompose(new Vector3(), worldQ, new Vector3()); return worldQ
  })
  const roleById = template.map(bone => role(bone.name))
  const authored = draft.poses.map(pose => ({
    source: pose,
    angles: new Map(pose.joints.map(j => [role(j.id), j.rotation])),
    hips: pose.hipsOffset ?? [0, 0, 0] as Point,
  }))
  const tracks: Motion['tracks'] = {}
  let segment = 0
  for (let frame = 0; frame <= draft.frames; frame++) {
    while (segment < authored.length - 2 && frame > authored[segment + 1].source.frame) segment++
    const left = authored[segment], right = authored[segment + 1]
    const span = right.source.frame - left.source.frame
    const raw = span ? (frame - left.source.frame) / span : 1
    const t = ease(raw, right.source.ease ?? 'in_out')
    template.forEach((_, i) => {
      const id = roleById[i], a = left.angles.get(id) ?? [0, 0, 0], b = right.angles.get(id) ?? [0, 0, 0]
      const angles: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
      const turn = quat(rotation(angles))
      const keyQ = restWorld[i].clone().invert().multiply(turn).multiply(restWorld[i]).normalize()
      const position: Point = id === 'hips'
        ? [left.hips[0] + (right.hips[0] - left.hips[0]) * t, left.hips[1] + (right.hips[1] - left.hips[1]) * t, left.hips[2] + (right.hips[2] - left.hips[2]) * t]
        : [0, 0, 0]
      ;(tracks[i] ??= []).push({ ...origin(), position, rotation: keyQ.toArray(), frame })
    })
  }
  return { name: draft.name.trim(), frames: draft.frames, tracks, poseMode: true }
}

/** Compile canonical body intent, then retarget it to the artist's current rig. */
export function retargetBodyDraft(target: Joint[], draft: BodyDraft): Motion {
  const template = bodyTemplate()
  return retarget(template, target, compileBodyDraft(template, draft))
}
