import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  AnimationClip, Bone, BoxGeometry, Group, InterpolateDiscrete, Matrix4, Mesh,
  MeshStandardMaterial, Vector3, VectorKeyframeTrack,
} from 'three'
import { atlas } from '../src/studio/atlas'
import { convert, readFiles } from '../src/studio/import'
import { toClip } from '../src/studio/export'
import { emptyMotion, keyPose, poseAt, restoreTracks, retarget, retimeMotion, role, sample, setKey, shiftKey } from '../src/studio/motion'
import { FPS, degrees, initialFit, origin, rotation, worldMatrices } from '../src/studio/rig'
import type { Joint } from '../src/studio/rig'

function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-5, `expected ${expected}, got ${actual}`)
}

test('sparse keys use linear translation and quaternion interpolation, clamped at the ends', () => {
  const first = setKey(emptyMotion([]), 0, 10, { ...origin(), position: [0, .1, 0], rotation: rotation([0, 0, 40]) })
  const clip = setKey(first, 0, 0, origin())
  assert.equal(first.tracks[0].length, 1)
  close(sample(clip.tracks[0], -3).position[1], 0)
  close(sample(clip.tracks[0], 5).position[1], .05)
  close(degrees(sample(clip.tracks[0], 5).rotation)[2], 20)
  close(sample(clip.tracks[0], 99).position[1], .1)
  const moved = shiftKey(clip, 0, 10, 0)
  assert.deepEqual(moved.tracks[0].map(k => k.frame), [0])
  close(sample(moved.tracks[0], 0).position[1], .1)
  assert.deepEqual(setKey(moved, 0, 0).tracks, {})
  const changedRest: Joint[] = [{ ...origin(), name: 'Root', parent: -1, position: [0, 3, 0] }]
  close(poseAt(changedRest, clip, 5)[0].position[1], 3.05)
})

test('export pads duration, reimport preserves sparse frame keys and resets between clips', () => {
  const hips = new Bone(); hips.name = 'Hips'; hips.position.y = 1
  const chest = new Bone(); chest.name = 'Chest'; chest.position.y = .5; hips.add(chest)
  const root = new Group().add(hips, new Mesh(new BoxGeometry(), new MeshStandardMaterial()))
  const p = convert(root, [], 'Rig', [])
  let clip = setKey(emptyMotion([]), 0, 0, origin())
  clip = setKey(clip, 0, 24, { ...origin(), position: [0, .4, 0] })
  const a = toClip(p.bones, clip)
  const b = toClip(p.bones, setKey(emptyMotion([]), 1, 22, { ...origin(), rotation: rotation([30, 0, 0]) }))
  assert.deepEqual(Array.from(a.tracks[0].times), [0, 1, 3])
  assert.equal(a.duration, clip.frames / FPS)
  const { clips } = convert(root, [a,b], 'Rig', [])
  assert.deepEqual(clips.map(c => c.name), ['New clip', 'New clip_2'])
  assert.deepEqual(clips[0].tracks[0].map(k => k.frame), [0, 24, 72])
  close(poseAt(p.bones, clips[0], 12)[0].position[1], 1.2)
  close(poseAt(p.bones, clips[1], 12)[0].position[1], 1)
  close(hips.position.y, 1)
  assert.deepEqual(Object.keys(clips[1].tracks), ['1'])
})

test('pose keys preserve unedited channels, survive retiming, and play without editor metadata', () => {
  const bone = new Bone(); bone.name = 'Joint'; bone.position.y = 2
  const root = new Group().add(bone), { bones } = convert(root, [], 'Rig', [], true)
  let base = setKey(emptyMotion([]), 0, 0, origin())
  base = setKey(base, 0, 18, { position: [0,.32,0], rotation: rotation([60,0,0]), scale: [1.2,1.2,1.2] })
  base = setKey(base, 0, 72, origin())
  const rotated = keyPose(base, bones, 12, new Map([[0, {
    ...poseAt(bones, base, 12)[0], rotation: rotation([0,0,30]),
  }]]), 'rotation')
  for (const f of [0, 6, 12, 18, 30, 72]) {
    const current = poseAt(bones, rotated, f)[0], original = poseAt(bones, base, f)[0]
    assert.deepEqual(current.position, original.position)
    assert.deepEqual(current.scale, original.scale)
    close(degrees(current.rotation)[2], 30)
  }
  const shorter = retimeMotion(rotated, 'Turn', 36)
  assert.deepEqual(shorter.tracks[0].map(k => k.frame), [6])
  assert.deepEqual(restoreTracks(shorter, [0]).tracks[0].map(k => k.frame), [0,9,36])
  const exported = toClip(bones, shorter)
  const reopen = () => convert(root, [exported], 'Rig', [], true).clips[0]
  const editable = reopen()
  assert.deepEqual(editable.tracks[0].map(k => k.frame), [6])
  assert.deepEqual(editable.layers?.[0].channels, ['rotation'])
  close(degrees(poseAt(bones, restoreTracks(editable, [0]), 9)[0].rotation)[0], 60)
  // Invalid or stale extras must not override the ordinary glTF channels.
  const meta = exported.userData.rigflowPoses as { layers: { original: { frame: number }[] }[] }
  meta.layers[0].original = [{ ...meta.layers[0].original[0], frame: 2 }]
  assert.equal(reopen().layers?.[0], undefined)
  delete exported.userData.rigflowPoses
  const baked = reopen()
  assert.deepEqual(baked.tracks[0].map(k => k.frame), [0,6,9,36])
  for (let f = 0; f <= 36; f++) {
    const t = poseAt(bones, baked, f)[0]
    close(t.position[1], poseAt(bones, base, f * 2)[0].position[1])
    close(t.scale[2], poseAt(bones, base, f * 2)[0].scale[2])
    close(degrees(t.rotation)[2], 30)
  }
})

test('bakes step curves on animated non-bone wrappers instead of treating them as sparse linear keys', () => {
  const hips = new Bone(); hips.name = 'Root'
  const wrapper = new Group(); wrapper.name = 'Armature'; wrapper.add(hips)
  const track = new VectorKeyframeTrack('Armature.position', [0, .5, 1], [0,0,0, 1,0,0, 2,0,0], InterpolateDiscrete)
  const p = convert(new Group().add(wrapper), [new AnimationClip('Step', 1, [track])], 'Motion', [], true)
  assert.equal(p.clips[0].frames, 24)
  assert.equal(sample(p.clips[0].tracks[0], 11).position[0], 0)
  assert.equal(sample(p.clips[0].tracks[0], 12).position[0], 1)
  assert.equal(sample(p.clips[0].tracks[0], 24).position[0], 2)
})

test('retarget resolves common names and transforms against each rig’s rest basis', () => {
  for (const [a,b] of [['mixamorig:RightShoulder', 'clavicle_r'], ['LeftArm', 'UpperArm_L'],
    ['DEF-lowerarm.L', 'Forearm_L'], ['pelvis', 'Hips'], ['L_foot', 'FootL'], ['RightToeBase', 'ball_r']]) {
    assert.equal(role(a), role(b))
  }
  const source: Joint[] = [
    { ...origin(), name: 'pelvis', parent: -1 },
    { ...origin(), name: 'Head', parent: 0, position: [0, 1, 0] },
  ]
  const target: Joint[] = [
    { ...origin(), name: 'Wrapper', parent: -1, rotation: rotation([0, 90, 0]), scale: [2,2,2] },
    { ...origin(), name: 'Hips', parent: 0 },
    { ...origin(), name: 'Head', parent: 1, position: [0, 1, 0], rotation: rotation([0,0,20]) },
  ]
  const motion = setKey(setKey({ ...emptyMotion([]), frames: 24 }, 0, 0, origin()), 0, 24,
    { ...origin(), rotation: rotation([0,0,30]), position: [.3, 0, 0] })
  const mapped = retarget(source, target, motion)
  const rest = worldMatrices(target)
  const begin = worldMatrices(target, poseAt(target, mapped, 0))
  begin.forEach((m,i) => m.elements.forEach((x,j) => close(x, rest[i].elements[j])))
  const end = worldMatrices(target, poseAt(target, mapped, 24))
  close(end[1].elements[12], .6)
  const world = new Matrix4().makeTranslation(.6,0,0).multiply(new Matrix4().makeRotationZ(Math.PI / 6)).multiply(rest[2])
  end[2].elements.forEach((x,j) => close(x, world.elements[j]))
  assert.throws(() => retarget(source, [target[0]], motion), /No matching bone/)
})

test('Atlas has nine ordinary editable motions, finite pose transforms and moving limbs', () => {
  const p = atlas()
  assert.equal(p.bones.length, 21)
  assert.deepEqual(p.clips.map(c => c.name), ['Idle','Walk','Run','Jump','Crouch','Aim','Shoot','Reload','Death'])
  assert.ok(initialFit(p.parts).spread < 60)
  for (const clip of p.clips) {
    const start = worldMatrices(p.bones, poseAt(p.bones, clip, 0))
    let moved = false
    for (let f = 1; f <= clip.frames; f++) {
      const pose = worldMatrices(p.bones, poseAt(p.bones, clip, f))
      for (let id = 0; id < pose.length; id++) {
        assert.ok(pose[id].elements.every(Number.isFinite))
        if (new Vector3().setFromMatrixPosition(pose[id]).distanceTo(new Vector3().setFromMatrixPosition(start[id])) > .001) moved = true
      }
    }
    assert.ok(moved, clip.name)
  }
})

test('file chooser rejects multiple primaries, missing files, oversized batches and empty geometry', async () => {
  const file = new File([''], 'one.obj')
  await assert.rejects(readFiles([]), /Choose one/)
  await assert.rejects(readFiles([file, file]), /Choose one/)
  await assert.rejects(readFiles([file, { name: 'maps.bin', size: 101 * 1024 ** 2 } as File]), /100 MiB/)
  await assert.rejects(readFiles([file]), /No triangle meshes/)
  const remote = new File([JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ componentType: 5126, type: 'VEC3', count: 3,
      bufferView: 0, min: [0,0,0], max: [1,1,1] }], bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: 'https://example.invalid/mesh.bin' }] })], 'remote.gltf')
  await assert.rejects(readFiles([remote]), /Missing dependency: mesh.bin/)
})
