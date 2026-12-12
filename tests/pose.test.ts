import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Box3, BoxGeometry, MeshStandardMaterial, SkinnedMesh, Vector3 } from 'three'
import type { Matrix4 } from 'three'
import { atlas } from '../src/studio/atlas'
import { removeBone } from '../src/studio/edit'
import { editPose, movePose } from '../src/studio/pose'
import { emptyMotion, fitStudioHold, keyPose, poseAt, restoreTracks, setKey, shiftKey } from '../src/studio/motion'
import { bounds, defaultFit, humanoid, matrix, origin, quat, rotation, unpack, vec, worldMatrices } from '../src/studio/rig'
import type { Joint, Point, Transform } from '../src/studio/rig'
import { assemble, setLocal } from '../src/studio/scene'
import { copySkin, setInfluence } from '../src/studio/skin'
import { characterHeight, defaultHand, fitProp, holdPose, propSocket } from '../src/studio/grip'
import { demoCamera } from '../src/studio/camera'
import { convert } from '../src/studio/import'

const project = atlas()
const { bones } = project
const id = (name: string) => bones.findIndex(b => b.name === name)
const hand = id('Hand_R'), foot = id('Foot_L')
const point = (m: Matrix4) => new Vector3().setFromMatrixPosition(m)
function close(a: number, b: number, tolerance = 1e-6) {
  assert.ok(Math.abs(a - b) < tolerance, `expected ${b}, got ${a}`)
}
function checkLengths(rig: Joint[], before: Transform[], after: Transform[]) {
  const start = worldMatrices(rig, before), end = worldMatrices(rig, after)
  for (const [i, b] of rig.entries()) {
    assert.ok(end[i].elements.every(Number.isFinite), b.name)
    close(vec(after[i].scale).distanceTo(vec(before[i].scale)), 0)
    if (b.parent === -1) continue
    close(vec(after[i].position).distanceTo(vec(before[i].position)), 0)
    close(point(start[i]).distanceTo(point(start[b.parent])), point(end[i]).distanceTo(point(end[b.parent])))
  }
  return end
}

test('a first hand edit at a later frame holds in both directions without a phantom rest key', () => {
  const clip = emptyMotion([]), pose = poseAt(bones, clip, 24)
  const goal: Point = [-.27, 1.23, .44]
  const edits = movePose(bones, pose, hand, goal, true)
  const next = keyPose(clip, bones, 24, edits)
  assert.equal(edits.size, 6)
  assert.deepEqual(clip.tracks, {})
  for (const keys of Object.values(next.tracks)) {
    assert.deepEqual(keys.map(k => k.frame), [24])
    for (const k of keys) { assert.deepEqual(k.position, [0,0,0]); assert.deepEqual(k.scale, [1,1,1]) }
  }
  for (const f of [0, 1, 23, 25, 72]) assert.deepEqual(poseAt(bones, next, f), poseAt(bones, next, 24))
  for (let f = 0; f <= 24; f++) checkLengths(bones, pose, poseAt(bones, next, f))
  const end = worldMatrices(bones, poseAt(bones, next, 24))
  close(point(end[hand]).distanceTo(vec(goal)), 0)
  close(point(end[id('Hand_L')]).distanceTo(vec(goal).setX(-goal[0])), 0)
})

test('a lowered hand overrides only its Idle limb, blends to the next user key, and can restore the original', () => {
  const idle = project.clips[0], arm = id('UpperArm_R'), head = id('Head')
  const goal: Point = [-.383, .90, .12]
  const edits = movePose(bones, poseAt(bones, idle, 0), hand, goal)
  const down = keyPose(idle, bones, 0, edits)
  assert.deepEqual(idle.tracks[arm].map(k => k.frame), [0, 18, 36, 54, 72])
  assert.equal(down.layers?.[arm].original, idle.tracks[arm])
  for (const i of edits.keys()) assert.deepEqual(down.tracks[i].map(k => k.frame), [0])
  for (let f = 0; f <= idle.frames; f++) {
    const pose = poseAt(bones, down, f)
    for (const [i, local] of edits) close(quat(pose[i].rotation).angleTo(quat(local.rotation)), 0)
    // The parent's breathing still moves the wrist a little in world space.
    assert.ok(point(worldMatrices(bones, pose)[hand]).distanceTo(vec(goal)) < .035)
    assert.deepEqual(pose[head], poseAt(bones, idle, f)[head])
  }
  assert.notDeepEqual(poseAt(bones, down, 36)[head], poseAt(bones, down, 0)[head])
  const raised = movePose(bones, poseAt(bones, down, 36), hand, [-.48, 1.40, .29])
  const both = keyPose(down, bones, 36, raised)
  for (const [i, local] of edits) {
    const mid = quat(local.rotation).slerp(quat(raised.get(i)!.rotation), .5)
    close(mid.angleTo(quat(poseAt(bones, both, 18)[i].rotation)), 0)
    close(quat(raised.get(i)!.rotation).angleTo(quat(poseAt(bones, both, 72)[i].rotation)), 0)
  }
  const moved = shiftKey(down, arm, 0, 17)
  assert.deepEqual(moved.tracks[arm].map(k => k.frame), [17])
  assert.deepEqual(setKey(moved, arm, 17).tracks[arm], idle.tracks[arm])
  assert.deepEqual(restoreTracks(both, [...edits.keys()]).tracks, idle.tracks)
  const direct = keyPose({ ...idle, poseMode: false }, bones, 0, edits)
  assert.equal(direct.tracks[arm][1], idle.tracks[arm][1])
  assert.deepEqual(poseAt(bones, direct, 36)[arm], poseAt(bones, idle, 36)[arm])
})

test('IK clamps impossible targets, including a straight or fully folded limb and a rotated, scaled parent', () => {
  const rig = humanoid(new Box3(new Vector3(-1,0,-.25), new Vector3(1,2,.25)), { ...defaultFit, spread: 90 })
  rig[0] = { ...rig[0], rotation: rotation([10,53,8]), scale: [1.6,1.6,1.6], position: [1,3,-2] }
  rig[hand].name = 'mixamorig:RightHand'
  const arm = id('UpperArm_R'), elbow = id('Forearm_R')
  rig[elbow].position[2] = 0; rig[hand].position[2] = 0
  const rest = worldMatrices(rig), start = point(rest[arm])
  const length = point(rest[elbow]).distanceTo(start) + point(rest[elbow]).distanceTo(point(rest[hand]))
  for (const goal of [new Vector3(100, 120, -30), start, start.clone().add(new Vector3(.3,.2,.1))]) {
    const edits = movePose(rig, rig, hand, goal.toArray())
    const end = checkLengths(rig, rig, rig.map((b,i) => edits.get(i) ?? b))
    close(point(end[hand]).distanceTo(start), Math.min(length, goal.distanceTo(start)), 1e-5)
    if (goal !== start && goal.distanceTo(start) < length) close(point(end[hand]).distanceTo(goal), 0)
  }
})

test('feet and held prop orientation are stable, other joints pivot, and only root movement translates in locked mode', () => {
  const walk = project.clips.find(c => c.name === 'Walk')!
  const pose = poseAt(bones, walk, 7), before = worldMatrices(bones, pose)
  const target: Point = [.2,.39,.38]
  const edits = movePose(bones, pose, foot, target)
  const after = checkLengths(bones, pose, poseAt(bones, keyPose(walk, bones, 7, edits), 7))
  close(point(after[foot]).distanceTo(vec(target)), 0)
  close(quat(unpack(after[foot]).rotation).angleTo(quat(unpack(before[foot]).rotation)), 0)
  const held = movePose(bones, pose, hand, [-.33,1.52,.39], false, true)
  const grip = checkLengths(bones, pose, poseAt(bones, keyPose(walk, bones, 7, held), 7))
  close(quat(unpack(grip[hand]).rotation).angleTo(quat(unpack(before[hand]).rotation)), 0)
  const elbow = movePose(bones, pose, id('Forearm_R'), [0,5,-8])
  assert.deepEqual([...elbow.keys()], [id('UpperArm_R')])
  checkLengths(bones, pose, pose.map((v,i) => elbow.get(i) ?? v))
  const root = movePose(bones, pose, 0, target)
  assert.deepEqual(root.get(0)?.position, target)
  assert.equal(root.size, 1)
})

test('rotation and mirroring leave imported translation and scale curves intact, even with displaced hips', () => {
  const clip = setKey(setKey(emptyMotion([]), 0, 0, { ...origin(), position: [1,0,0] }), hand, 0,
    { ...origin(), position: [.01,.02,0], scale: [1.12,1.12,1.12] })
  const pose = poseAt(bones, clip, 0)
  const local: Transform = { position: [8,2,3], rotation: rotation([0,35,0]), scale: [3,4,5] }
  const edits = editPose(bones, pose, hand, local, true, true)
  assert.equal(edits.size, 2)
  checkLengths(bones, pose, poseAt(bones, keyPose(clip, bones, 0, edits), 0))
  close(quat(edits.get(id('Hand_L'))!.rotation).angleTo(quat(rotation([0,-35,0]))), 0)
  assert.deepEqual(editPose(bones, pose, hand, local, false, false).get(hand), local)
})

test('solved poses still use the painted influences and original inverse binds', () => {
  const skins = project.skins.map(copySkin), forearm = id('Forearm_R')
  setInfluence(skins[0], 0, forearm, .65, 0)
  const saved = copySkin(skins[0]), actor = assemble({ ...project, skins })
  const rest = worldMatrices(bones), edits = movePose(bones, bones, hand, [-.38,1.39,.42])
  const end = worldMatrices(bones, bones.map((b,i) => edits.get(i) ?? b))
  edits.forEach((local, i) => setLocal(actor.bones[i], local))
  actor.root.updateMatrixWorld(true)
  const mesh = actor.meshes[0]
  assert.ok(mesh instanceof SkinnedMesh)
  const p = new Vector3().fromBufferAttribute(mesh.geometry.attributes.position, 0)
  const expected = new Vector3()
  for (let i = 0; i < 4; i++) {
    const joint = saved.joints[i]
    expected.addScaledVector(p.clone().applyMatrix4(rest[joint].clone().invert()).applyMatrix4(end[joint]), saved.weights[i])
  }
  const actual = mesh.getVertexPosition(0, new Vector3())
  close(actual.distanceTo(expected), 0)
  assert.ok(actual.distanceTo(p) > .01)
  assert.deepEqual(skins[0], saved)
  actor.dispose()
})

test('paired action poses bring both palms to the same grip throughout the motion', () => {
  const prop = fitProp(project, 'Field camera', demoCamera(), hand)
  const other = id('Hand_L'), opposite = propSocket(project, other, prop.parts)
  const actor = assemble({ ...project, prop })
  assert.equal(actor.grip.parent?.parent, actor.bones[hand])
  assert.ok(actor.propMeshes.every(m => !(m instanceof SkinnedMesh)))
  for (const clip of project.clips.slice(5,8)) {
    for (let f = 0; f <= clip.frames; f++) {
      const pose = poseAt(bones, clip, f), w = checkLengths(bones, bones, pose)
      pose.forEach((local,i) => setLocal(actor.bones[i], local)); actor.root.updateMatrixWorld(true)
      const right = actor.grip.matrixWorld, left = w[other].multiply(matrix(opposite))
      close(point(right).distanceTo(point(left)), 0, .004)
      close(quat(unpack(right).rotation).angleTo(quat(unpack(left).rotation)), 0, .008)
      assert.ok(point(right).z > .32)
    }
  }
  actor.dispose()
})

test('a fitted prop stays editable, does not become a character skin, and follows bone index changes', () => {
  const box = (x: number) => ({ name: 'Hips', material: new MeshStandardMaterial(), geometry: new BoxGeometry(4,1,1).translate(x,7,3) })
  const prop = fitProp(project, 'Box', [box(10), box(15)], defaultHand(bones, 0))
  assert.equal(prop.bone, hand)
  close(bounds(prop.parts).getCenter(new Vector3()).length(), 0)
  close(bounds(prop.parts).getSize(new Vector3()).x, .13 * characterHeight(project.parts))
  prop.grip = { position: [.1,.03,-.04], rotation: rotation([10,17,8]), scale: [1.4,1.4,1.4] }
  const actor = assemble({ ...project, prop })
  const reopened = convert(actor.root, [], 'Test', [])
  assert.equal(reopened.parts.length, project.parts.length)
  assert.equal(reopened.skins.length, project.skins.length)
  assert.equal(reopened.prop?.parts.length, 2)
  assert.deepEqual(reopened.prop?.grip, prop.grip)
  assert.equal(reopened.bones[reopened.prop!.bone].name, 'Hand_R')
  close(bounds(reopened.prop!.parts).getCenter(new Vector3()).length(), 0)
  const removed = removeBone(reopened, 1)
  assert.equal(removed.bones[removed.prop!.bone].name, 'Hand_R')
  assert.equal(removeBone(removed, removed.prop!.bone).prop, undefined)
  actor.setProp(undefined)
  assert.equal(actor.socket.parent, null)
  assert.equal(actor.propMeshes.length, 0)
  assert.equal(holdPose(bones.slice(0, 5), bones.slice(0, 5), 2).size, 0)
  actor.dispose()
})

test('refitting an action clip takes the adjusted prop into account and keeps existing non-rotation curves', () => {
  const left = id('Hand_L'), forearm = id('Forearm_R')
  const height = characterHeight(project.parts), prop = fitProp(project, 'Camera', demoCamera(), hand)
  prop.grip.scale = [.6,.6,.6]; prop.grip.position = [.01,.02,-.01]
  const clip = setKey(project.clips[5], forearm, 5, { ...origin(), position: [0,.02,0], scale: [1.03,1.03,1.03] })
  const fitted = fitStudioHold(bones, height, clip, prop)
  assert.equal(fitted.tracks[0], clip.tracks[0])
  assert.equal(fitStudioHold(bones, height, project.clips[0], prop), project.clips[0])
  for (const { frame } of clip.tracks[forearm]) {
    const pose = poseAt(bones, fitted, frame)
    const w = checkLengths(bones, poseAt(bones, clip, frame), pose)
    const center = unpack(w[hand].clone().multiply(matrix(prop.socket)).multiply(matrix(prop.grip)))
    const support = point(w[left]).sub(vec(center.position)).applyQuaternion(quat(center.rotation).invert())
    close(support.y, 0)
    close(support.x, height * (.022 + .13 * center.scale[0] / 2))
  }
})
