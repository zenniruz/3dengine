import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { bodyTemplate, compileBodyDraft, retargetBodyDraft } from '../src/studio/bodyAnimation'
import { quat, rotation, worldMatrices } from '../src/studio/rig'
import { poseAt } from '../src/studio/motion'
import type { BodyDraft, BodyPose } from '../src/studio/bodyAnimation'

const arms = [
  { id: 'upperarm_l', rotation: [0, 0, 0] as [number,number,number] },
  { id: 'forearm_l', rotation: [0, 0, 0] as [number,number,number] },
  { id: 'upperarm_r', rotation: [0, 0, 0] as [number,number,number] },
  { id: 'forearm_r', rotation: [0, 0, 0] as [number,number,number] },
]
function pose(frame: number, rightArm: [number,number,number] = [0,0,0]): BodyPose {
  return { frame, joints: arms.map(j => ({ ...j, rotation: j.id === 'upperarm_r' ? [...rightArm] as [number,number,number] : [...j.rotation] as [number,number,number] })) }
}
function draft(poses: BodyPose[] = [pose(0), pose(24, [0,0,60])]): BodyDraft {
  return { name: 'Wave', frames: 24, poses }
}
function assertQuaternionClose(actual: Quaternion, expected: Quaternion) {
  assert.ok(1 - Math.abs(actual.normalize().dot(expected.normalize())) < 1e-8)
}

test('canonical body draft converts XYZ character-axis degrees into local-rest deltas', () => {
  const bones = bodyTemplate()
  bones.forEach(bone => { bone.rotation = rotation([0, 0, 0]) })
  // Give the right arm a rotated parent basis to ensure conversion does not
  // merely copy Euler angles into a local joint.
  const shoulder = bones.findIndex(b => b.name === 'Shoulder_R')
  const upper = bones.findIndex(b => b.name === 'UpperArm_R')
  bones[shoulder].rotation = rotation([17, -28, 11])
  bones[upper].rotation = rotation([-12, 9, 23])
  const input = draft([pose(0), pose(24, [35, -20, 65])])
  const motion = compileBodyDraft(bones, input)
  const restWorld = worldMatrices(bones)
  const actualWorld = worldMatrices(bones, poseAt(bones, motion, 24))
  const worldRestQ = new Quaternion(); restWorld[upper].decompose(new Vector3(), worldRestQ, new Vector3())
  const expected = quat(rotation([35, -20, 65])).multiply(worldRestQ)
  const actual = new Quaternion(); actualWorld[upper].decompose(new Vector3(), actual, new Vector3())
  assertQuaternionClose(actual, expected)
})

test('body converter bakes easing in character-axis angles before quaternion retargeting', () => {
  const bones = bodyTemplate()
  const intent = draft([pose(0), { ...pose(24, [0,0,60]), ease: 'in' }])
  const motion = compileBodyDraft(bones, intent)
  const middle = poseAt(bones, motion, 12)
  const upper = bones.findIndex(b => b.name === 'UpperArm_R')
  const actual = new Quaternion(); worldMatrices(bones, middle)[upper].decompose(new Vector3(), actual, new Vector3())
  const expected = quat(rotation([0,0,15]))
  assertQuaternionClose(actual, expected)
})

test('body draft keeps the canonical T-pose at endpoints and retargets to a different rig', () => {
  const source = bodyTemplate()
  const target = bodyTemplate().map(b => ({ ...b, position: [...b.position] as [number,number,number], rotation: [...b.rotation] as [number,number,number,number] }))
  const root = target.findIndex(b => b.name === 'Hips')
  target[root].rotation = rotation([0, 17, 0])
  // An A-pose-like target has arm rest rotations unlike the canonical T-pose.
  target[target.findIndex(b => b.name === 'UpperArm_L')].rotation = rotation([0, 0, 35])
  target[target.findIndex(b => b.name === 'UpperArm_R')].rotation = rotation([0, 0, -35])
  const elbow = target.findIndex(b => b.name === 'Forearm_R')
  target[elbow].rotation = rotation([0, 0, 14])
  const result = retargetBodyDraft(target, draft([
    { ...pose(0), hipsOffset: [0,0,0] },
    { ...pose(12, [0,0,60]), hipsOffset: [0,.03,0] },
    { ...pose(24), hipsOffset: [0,0,0] },
  ]))
  assert.equal(result.name, 'Wave')
  assert.equal(result.frames, 24)
  const start = worldMatrices(target)
  const generatedStart = worldMatrices(target, poseAt(target, result, 0))
  generatedStart.forEach((m,i) => m.elements.forEach((v,k) => assert.ok(Math.abs(v - start[i].elements[k]) < 1e-5)))
  assert.ok(result.tracks[root].some(key => key.position[1] > 0))
  assert.ok(Object.keys(result.tracks).length > 4)
  assert.equal(source.length, target.length)
})

test('body draft rejects missing arms, duplicate or unknown joints, bad rotations and incomplete endpoints', () => {
  const template = bodyTemplate()
  const missing = draft()
  missing.poses[0].joints = missing.poses[0].joints.filter(j => j.id !== 'forearm_r')
  assert.throws(() => compileBodyDraft(template, missing), /explicitly set both upper arms and forearms/)
  const unknown = draft()
  unknown.poses[0].joints.push({ id: 'wing', rotation: [0,0,0] })
  assert.throws(() => compileBodyDraft(template, unknown), /Unknown canonical joint/)
  const duplicate = draft()
  duplicate.poses[0].joints.push({ id: 'UpperArm_R', rotation: [0,0,0] })
  assert.throws(() => compileBodyDraft(template, duplicate), /Duplicate joint/)
  const outOfRange = draft()
  outOfRange.poses[0].joints[0].rotation[0] = 181
  assert.throws(() => compileBodyDraft(template, outOfRange), /finite XYZ angles/)
  const travelling = draft()
  travelling.poses[1].hipsOffset = [.6, .4, -.5]
  assert.doesNotThrow(() => compileBodyDraft(template, travelling))
  const excessiveTravel = draft()
  excessiveTravel.poses[1].hipsOffset = [1.2, 0, 0]
  assert.throws(() => compileBodyDraft(template, excessiveTravel), /hipsOffset .*±1.0 character heights/)
  assert.throws(() => compileBodyDraft(template, draft([pose(1), pose(24)])), /frame 0 and the final frame/)
  assert.throws(() => compileBodyDraft(template, draft([pose(0), pose(0)])), /unique, increasing integers/)
})
