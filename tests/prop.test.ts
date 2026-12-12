import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { BoxGeometry, InterpolateDiscrete, MeshStandardMaterial, Vector3 } from 'three'
import { atlas } from '../src/studio/atlas'
import { removeBone, replaceProp } from '../src/studio/edit'
import { toClip } from '../src/studio/export'
import { characterHeight, fitProp, remount } from '../src/studio/grip'
import { convert } from '../src/studio/import'
import { emptyMotion, fitStudioHold, gripAt, keyPose, poseAt, retimeMotion, setPropKey, shiftPropKey } from '../src/studio/motion'
import { degrees, matrix, origin, rotation, worldMatrices } from '../src/studio/rig'
import type { Transform, Point } from '../src/studio/rig'
import { placeProp, gripBounds } from '../src/studio/grip'
import { assemble } from '../src/studio/scene'

const project = atlas(), { bones } = project
const hand = bones.findIndex(b => b.name === 'Hand_R')
const box = () => ({ name: 'Case', geometry: new BoxGeometry(2, 1, .8), material: new MeshStandardMaterial() })
const prop = fitProp(project, 'Case', [box()], hand)
const start: Transform = { position: [.01, -.1, 0], rotation: rotation([0,0,-30]), scale: [.8,.8,.8] }
const end: Transform = { position: [.09, .1, .08], rotation: rotation([0,0,90]), scale: [2,1.6,1.2] }
const animation = setPropKey(setPropKey(emptyMotion([]), 6, start), 42, end)
const times = (c: typeof animation) => c.propKeys?.map(k => k.frame)
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-5, `${a} vs ${b}`)

test('prop keys hold, blend, shift and retime separately from the base grip and pose layers', () => {
  const idle = project.clips[0], base = keyPose(idle, bones, 6, new Map([[hand, bones[hand]]]))
  const next = setPropKey(setPropKey(base, 42, end), 6, start)
  const mid = gripAt(prop, next, 24)
  close(mid.position[0], .05); close(mid.scale[1], 1.2); close(degrees(mid.rotation)[2], 30)
  assert.equal(gripAt(prop, base, 24), prop.grip)
  assert.equal(gripAt(prop, undefined, 72), prop.grip)
  assert.deepEqual(gripAt(prop, next, 0).rotation, start.rotation)
  assert.deepEqual(gripAt(prop, next, 72).position, end.position)
  assert.deepEqual(times(retimeMotion(next, 'Short', 36)), [3,21])
  assert.deepEqual(times(shiftPropKey(next, 42, 1000)), [6,72])
  const replace = shiftPropKey(next, 42, 6)
  assert.deepEqual(times(replace), [6])
  assert.deepEqual(gripAt(prop, replace, 0).scale, end.scale)
  assert.equal(gripAt(prop, setPropKey(replace, 6), 0), prop.grip)
  assert.equal(replace.layers, base.layers); assert.equal(replace.tracks, base.tracks)
  assert.deepEqual(times(next), [6,42]); assert.deepEqual(prop.grip, origin())
})

test('a released prop keeps its current world transform, and only removal or replacement clears its keys', () => {
  const p = { ...project, prop, clips: [animation, project.clips[0]] }
  const pose = poseAt(bones, project.clips[5], 6)
  const scene = remount(p, pose, -1)
  const world = worldMatrices(bones, pose)[hand].multiply(matrix(prop.socket)).multiply(matrix(start))
  matrix(scene.socket).multiply(matrix(start)).elements.forEach((a,i) => close(a, world.elements[i]))
  const actor = assemble({ ...p, prop: scene })
  assert.equal(actor.socket.parent, actor.root)
  const clip = toClip(bones, animation, actor.grip.name)
  const reopened = convert(actor.root, [clip], 'Free', [])
  assert.equal(reopened.prop?.bone, -1); assert.deepEqual(times(reopened.clips[0]), [6,42])
  actor.dispose()
  assert.equal(remount({ ...p, prop: scene }, pose, hand).bone, hand)
  assert.equal(removeBone(p, 2).clips[0].propKeys, animation.propKeys)
  assert.equal(removeBone(p, hand).clips[0].propKeys, undefined)
  assert.equal(replaceProp(p, fitProp(p, 'Other', [box()], -1)).clips[0].propKeys, undefined)
  assert.equal(replaceProp(p).clips[0].propKeys, undefined)
  assert.deepEqual(times(p.clips[0]), [6,42])
})

test('export addresses the unique grip node, preserves sparse keys and ignores stale endpoint metadata', () => {
  const actor = assemble({ ...project, prop: { ...prop, name: 'Hips' } })
  assert.notEqual(actor.grip.name, 'Hips')
  const clip = toClip(bones, animation, actor.grip.name)
  assert.equal(clip.tracks.length, 3); assert.ok(clip.tracks.every(t => t.name.startsWith(`${actor.grip.name}.`)))
  assert.equal(toClip(bones, animation).tracks.length, 0) // Excluding the prop must also omit its channels.
  const mixed = toClip(bones, setPropKey(project.clips[0], 23, start), actor.grip.name)
  const plain = toClip(bones, project.clips[0], actor.grip.name)
  const reopen = () => convert(actor.root, [clip, mixed, plain], 'Edited', [])
  const p = reopen()
  assert.deepEqual(p.clips[0].tracks, {}); assert.equal(p.clips[0].frames, 72)
  assert.deepEqual(times(p.clips[0]), [6,42]); assert.deepEqual(times(p.clips[1]), [23]); assert.equal(times(p.clips[2]), undefined)
  assert.deepEqual(p.clips[1].tracks[0].map(k => k.frame), project.clips[0].tracks[0].map(k => k.frame))
  close(degrees(gripAt(p.prop!, p.clips[0], 24).rotation)[2], 30)
  clip.userData.rigflowPropKeys = [42]
  assert.deepEqual(times(reopen().clips[0]), [0,6,42,72])
  clip.tracks[0].setInterpolation(InterpolateDiscrete)
  const baked = reopen().clips[0]
  close(gripAt(p.prop!, baked, 41).position[0], start.position[0])
  close(gripAt(p.prop!, baked, 42).position[0], end.position[0])
  actor.dispose()
})

test('an explicit whole-clip fit samples the moving grip and keeps its curve', () => {
  const source = project.clips.find(c => c.name === 'Aim')!, height = characterHeight(project.parts)
  const keyed = setPropKey(setPropKey(source, 0, origin()), 7, { ...origin(), position: [.08,.025,.02] })
  const result = fitStudioHold(bones, height, keyed, prop)
  assert.equal(result.propKeys, keyed.propKeys)
  const other = bones.findIndex(b => b.name === 'Hand_L')
  assert.ok(result.tracks[other].some(k => k.frame === 7))
  const still = fitStudioHold(bones, height, keyed, { ...prop, grip: end })
  assert.deepEqual(result.tracks, still.tracks) // Keyed frames override any static fit.
})

test('new props are free even when initially positioned near a chosen joint', () => {
  const p = atlas(), pose = p.bones.map(b => ({ ...b }))
  const geometry = new BoxGeometry(1, 2, .3)
  const placed = placeProp(p, pose, 'camera', [{ name:'Camera', geometry, material:new MeshStandardMaterial() }], 12)
  assert.equal(placed.bone, -1)
  assert.equal(placed.pickedBone, 12)
  assert.deepEqual(placed.pickedPoint, [0,0,0])
  const near = worldMatrices(p.bones, pose)[12].clone().multiply(matrix(placed.socket))
  assert.ok(near.elements.every(Number.isFinite))
  assert.equal(placed.parts.length,1)
})

test('reparenting at a picked point preserves the world mount and remembers its local pivot', () => {
  const p = atlas(), rest = p.bones.map(b => ({ ...b }))
  const geometry = new BoxGeometry(1, 2, .3), prop = fitProp(p, 'prop', [{ name:'Box', geometry, material:new MeshStandardMaterial() }])
  const selected = 12, anchor: Point = [.17,-.03,.06]
  // A deliberately rotated and scaled grip makes the picked point meaningful.
  const grip: Transform = { ...prop.grip, rotation: [.1,.2,-.3,Math.sqrt(.86)], scale: [1.4,.8,1.2] }
  const hip = remount({ ...p, prop: { ...prop, grip } }, rest, 0, anchor, grip)
  assert.equal(hip.bone, 0)
  assert.deepEqual(hip.meshOffset, [-.17,.03,-.06])
  const source = worldMatrices(p.bones, rest)
  const before = source[0].clone().multiply(matrix(hip.socket))
  const connected = remount({ ...p, prop: hip }, rest, selected)
  const after = source[selected].clone().multiply(matrix(connected.socket))
  assert.ok(before.elements.every((v,i) => Math.abs(v-after.elements[i]) < 1e-8))
  assert.deepEqual(connected.pickedPoint, anchor)
  assert.deepEqual(remount({ ...p, prop: connected }, rest, -1).meshOffset, connected.meshOffset)
  assert.ok(gripBounds(hip).min.x < gripBounds(prop).min.x)
})

test('picked surface point is the followed hand pivot', () => {
  const p = atlas(), rest = p.bones.map(b => ({ ...b })), prop = fitProp(p,'prop',[])
  const anchor: Point=[.2,.1,-.3], held=remount({ ...p,prop },rest,12,anchor)
  const socket = matrix(held.socket)
  // The picked point is at the socket origin; the mesh carries -anchor.
  const mount = socket.multiply(matrix(held.grip))
  const point = new Vector3().setFromMatrixPosition(mount)
  assert.ok(point.length() > 0)
  const posed = rest.map(b=>({...b})); posed[12]={...posed[12], position:[posed[12].position[0]+.4,posed[12].position[1],posed[12].position[2]]}
  const moved=worldMatrices(p.bones,posed)[12].multiply(mount)
  const after = new Vector3().setFromMatrixPosition(moved)
  const before = new Vector3().setFromMatrixPosition(worldMatrices(p.bones,rest)[12].multiply(mount))
  assert.ok(Math.abs(after.x-before.x-.4)<1e-7)
  assert.deepEqual(held.meshOffset,[-.2,-.1,.3])
})
