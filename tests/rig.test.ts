import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Box3, BoxGeometry, MeshStandardMaterial, Vector3 } from 'three'
import type { Matrix4 } from 'three'
import {
  applyDelta, bounds, canParent, defaultFit, delta, humanoid, mirrorIndex,
  origin, reflectX, reparent, rotation, worldMatrices,
} from '../src/studio/rig'
import type { Project, Point } from '../src/studio/rig'
import { boneLength, editRest, extendBone, insertBone, reflectPose, removeBone, resizedBone } from '../src/studio/edit'
import { setInfluence, influence } from '../src/studio/skin'
import { assemble, setLocal } from '../src/studio/scene'
import { orient } from '../src/studio/import'
import { emptyMotion, keyPose, restoreTracks, setKey } from '../src/studio/motion'

const box = new Box3(new Vector3(-1, 0, -.2), new Vector3(1, 2, .2))
function cube(): Project {
  const geometry = new BoxGeometry(1, 1, 2).translate(3, 4, 5)
  return { name: 'Cube', parts: [{ name: 'Body', geometry, material: new MeshStandardMaterial() }], bones: [], skins: [], clips: [] }
}
function same(a: Matrix4, b: Matrix4) {
  assert.ok(a.elements.every((x, i) => Math.abs(x - b.elements[i]) < 1e-7))
}

test('prepare a grounded, centered, Y-up working copy without changing the input', () => {
  const { parts } = cube()
  const oriented = orient(parts, 'Z', 90, 1.8)
  const b = bounds(oriented)
  assert.ok(b.getCenter(new Vector3()).distanceTo(new Vector3(0, .9, 0)) < 1e-6)
  assert.ok(Math.abs(b.min.y) < 1e-6)
  assert.equal(bounds(parts).min.z, 4)
})

test('pinning one landmark changes only that joint in world space', () => {
  const bones = humanoid(box, defaultFit)
  const id = bones.findIndex(b => b.name === 'Shin_L')
  const pin: Point = [.12, .42, .08]
  const pinned = humanoid(box, defaultFit, new Map([[id, pin]]))
  const before = worldMatrices(bones), after = worldMatrices(pinned)
  assert.equal(bones.length, 21)
  for (let i = 0; i < bones.length; i++) if (i !== id) same(after[i], before[i])
  assert.ok(new Vector3().setFromMatrixPosition(after[id]).distanceTo(new Vector3(...pin)) < 1e-7)
})

test('reparenting preserves world rest coordinates and rejects cycles', () => {
  const bones = humanoid(box, defaultFit)
  const child = bones.findIndex(b => b.name === 'Forearm_L')
  assert.equal(canParent(bones, 0, child), false)
  assert.throws(() => reparent(bones, 0, child), /own ancestor/)
  const before = worldMatrices(bones)
  const moved = reparent(bones, child, bones.length - 1)
  worldMatrices(moved).forEach((m, i) => same(m, before[i]))
  assert.equal(moved[child].parent, bones.length - 1)
  assert.notEqual(bones[child].parent, moved[child].parent)
})

test('mirror rest and pose in world space, keeping children fixed on both sides', () => {
  const bones = humanoid(box, defaultFit)
  const id = bones.findIndex(b => b.name === 'UpperArm_L'), other = mirrorIndex(bones, id)
  assert.equal(bones[other].name, 'UpperArm_R')
  assert.equal(mirrorIndex(bones, 0), -1)
  const local = { ...origin(), position: [.2, .03, .04] as Point, rotation: rotation([12, 15, -4]) }
  const before = worldMatrices(bones)
  const edited = editRest(bones, id, local, other, true)
  const after = worldMatrices(edited)
  same(after[other], reflectX(after[id]))
  for (let i = 0; i < bones.length; i++) if (i !== id && i !== other) same(before[i], after[i])
  const t = delta(bones[id], local)
  const mirrored = reflectPose(bones, bones, id, t, other)
  const pose = bones.map((b, i) => i === id ? local : i === other ? applyDelta(b, mirrored) : b)
  const posed = worldMatrices(bones, pose)
  same(posed[other], reflectX(posed[id]))
})

test('extend follows the parent link and edits world length, even under a rotated, scaled ancestor', () => {
  let p = insertBone(cube(), 'Root', -1)
  p.bones[0].rotation = rotation([15,40,35]); p.bones[0].scale = [2,3,4]
  p = insertBone(p, 'Fin_L', 0, .041)
  p.bones[1].rotation = rotation([26,-80,5])
  p = insertBone(p, 'Fin_R', 0, .041)
  const extended = extendBone(p, 1, true)
  assert.equal(extended.bones.length, 5)
  assert.equal(extended.bones[3].parent, 1)
  assert.equal(extended.bones[4].parent, 2)
  assert.equal(mirrorIndex(extended.bones, 3), 4)
  assert.equal(extended.skins, p.skins)
  assert.equal(extended.clips, p.clips)
  const world = worldMatrices(extended.bones).map(m => new Vector3().setFromMatrixPosition(m))
  assert.ok(world[3].clone().sub(world[1]).distanceTo(world[1].clone().sub(world[0])) < 1e-7)
  const next = editRest(extended.bones, 3, resizedBone(extended.bones, 3, .0075), -1, false)
  assert.ok(Math.abs(boneLength(next, 3) - .0075) < 1e-7)
  assert.ok(Math.abs(boneLength(extended.bones, 3) - .041) < 1e-7)
  assert.deepEqual(next[3].scale, [1,1,1])
  assert.equal(extendBone(extended, 3, false).bones.at(-1)?.parent, 3)
})

test('insert and delete remap skin and animation indices, merging duplicate parents', () => {
  let p = insertBone(cube(), 'Body', -1)
  assert.equal(p.bones[0].name, 'Body_2')
  p = insertBone(p, 'Joint.L', 0)
  p = insertBone(p, 'Joint.L', 1)
  assert.deepEqual(p.bones.map(b => b.name), ['Body_2', 'Joint_L', 'Joint_L_2'])
  setInfluence(p.skins[0], 0, 1, .6, 0)
  setInfluence(p.skins[0], 1, 2, .5, 0)
  const source = setKey(setKey(emptyMotion([]), 1, 5, origin()), 2, 10, origin())
  p.clips = [keyPose(source, p.bones, 18, new Map([[1, p.bones[1]], [2, p.bones[2]]]))]
  const removed = removeBone(p, 1)
  assert.equal(removed.bones[1].parent, 0)
  same(worldMatrices(p.bones)[2], worldMatrices(removed.bones)[1])
  assert.equal(influence(removed.skins[0], 0, 0), 1)
  assert.equal(influence(removed.skins[0], 1, 1), .5)
  assert.ok(influence(p.skins[0], 0, 1) > .59)
  assert.deepEqual(Object.keys(removed.clips[0].tracks), ['1'])
  assert.deepEqual(Object.keys(removed.clips[0].layers!), ['1'])
  assert.equal(removed.clips[0].tracks[1][0].frame, 18)
  const restored = restoreTracks(removed.clips[0], [1])
  assert.equal(restored.tracks[1], source.tracks[2])
  assert.equal(restored.tracks[1][0].frame, 10)
  const empty = removeBone(removeBone(removed, 0), 0)
  assert.deepEqual([empty.bones, empty.clips, empty.skins], [[], [], []])
})

test('inverse binds prevent rest drift; the same geometry deforms for a pose', () => {
  const p = insertBone(insertBone(cube(), 'Hips', -1), 'Spine', 0)
  setInfluence(p.skins[0], 0, 1, .75, 0)
  p.bones = editRest(p.bones, 1, { ...origin(), position: [.03, .4, 0], rotation: rotation([45, 20, 5]) }, -1, false)
  const actor = assemble(p)
  const rest = new Vector3().fromBufferAttribute(p.parts[0].geometry.attributes.position, 0)
  assert.ok(actor.meshes[0].getVertexPosition(0, new Vector3()).distanceTo(rest) < 1e-6)
  setLocal(actor.bones[1], applyDelta(p.bones[1], { ...origin(), position: [0, .2, 0] }))
  actor.root.updateMatrixWorld(true)
  const posed = actor.meshes[0].getVertexPosition(0, new Vector3())
  assert.ok(Math.abs(posed.y - rest.y - .15) < 1e-6)
  assert.ok(!p.parts[0].geometry.getAttribute('skinWeight'))
  actor.dispose()
})
