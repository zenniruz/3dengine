import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { BufferGeometry, MeshStandardMaterial, Vector3 } from 'three'
import { atlas } from '../src/studio/atlas'
import { arcControls, chainGroup, chainRoot, reachChain } from '../src/studio/chainPose'
import { addChains, chainDefaults, planChains } from '../src/studio/chains'
import { boneLength, removeBone } from '../src/studio/edit'
import { emptyMotion, keyPose, poseAt } from '../src/studio/motion'
import { MAX_BONES, emptySkin, mirrorIndex, rotation, vec, worldMatrices } from '../src/studio/rig'
import type { Joint, Point, Skin, Transform } from '../src/studio/rig'
import { assemble, setLocal } from '../src/studio/scene'
import { influence } from '../src/studio/skin'

const p = atlas(), tail = chainDefaults(p, 0, 'Tail'), cape = chainDefaults(p, 0, 'Cape')
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)
function position(bones: Joint[], id: number, pose: Transform[] = bones) {
  return new Vector3().setFromMatrixPosition(worldMatrices(bones, pose)[id])
}
function normalized(skin: Skin, n: number) {
  const used = new Set<number>()
  for (let v = 0; v < skin.painted.length; v++) {
    let sum = 0
    for (let j = 4*v; j < 4*v+4; j++) {
      assert.ok(skin.weights[j] >= 0 && skin.joints[j] < n)
      sum += skin.weights[j]
      if (skin.weights[j]) used.add(skin.joints[j])
    }
    close(sum, 1)
  }
  return used
}

test('tail and cape guides are editable hierarchies in bind space even under a turned, scaled parent', () => {
  const root: Joint = { ...p.bones[0], scale: [2,2,2], rotation: rotation([12,35,24]) }
  const rig = { ...p, bones: [root, ...p.bones.slice(1)] }
  const plan = planChains(rig, tail), { project, selected } = addChains(rig, tail)
  assert.equal(project.bones[21].parent, 0); assert.equal(selected, 27)
  assert.equal(project.clips, rig.clips); assert.equal(project.skins, rig.skins); assert.equal(project.parts, rig.parts)
  for (const [i, pt] of plan.centers.entries()) {
    close(position(project.bones, i + 21).distanceTo(pt), 0)
    if (i) close(boneLength(project.bones, i + 21), tail.length * plan.unit / (tail.joints - 1))
  }
  const short = planChains(rig, { ...tail, length: tail.length / 2 })
  close(boneLength(short.bones, 24), boneLength(project.bones, 24) / 2)
  const next = addChains(project, { ...cape, strands: 5, joints: 4 })
  const { bones } = next.project
  assert.equal(bones.length, 48); assert.equal(bones[28].parent, 2); assert.equal(bones[28].name, 'Cape_01_2_R')
  assert.equal(mirrorIndex(bones, 28), 44); assert.equal(mirrorIndex(bones, 32), 40)
  assert.equal(chainGroup(bones, selected).length, 7); assert.equal(chainGroup(bones, next.selected).length, 20)
  assert.ok(chainRoot(bones, 28)); assert.ok(!chainRoot(bones, next.selected))
  const removed = removeBone(next.project, 21)
  assert.equal(chainGroup(removed.bones, next.selected-1).length, 20)
  assert.ok(chainRoot(removed.bones, 21))
  const many = [...p.bones]
  while (many.length < MAX_BONES-1) many.push({ ...root, name: `Bone_${many.length}` })
  assert.throws(() => addChains({ ...p, bones: many }, tail), /Limit/)
  assert.equal(many.length, MAX_BONES-1)
})

test('dragging a tip bends only its chain, anchors the base and clamps reach without scaling', () => {
  for (const options of [tail, cape]) {
    const { project: { bones }, selected } = addChains(p, options)
    const group = chainGroup(bones, selected), pivot = selected - options.joints + 1
    const rest = position(bones, pivot)
    const goal = rest.clone().add(new Vector3(.2, -.32, -.57))
    for (const target of [goal, rest, new Vector3(5,3,20)]) {
      const edits = reachChain(bones, bones, group, selected, target.toArray())
      assert.equal(edits.size, group.length)
      const keyed = keyPose(emptyMotion([]), bones, 7, edits, 'rotation')
      const pose = poseAt(bones, keyed, 66)
      for (const [id, joint] of bones.entries()) {
        assert.deepEqual(pose[id].position, joint.position)
        assert.deepEqual(pose[id].scale, joint.scale)
        if (id < 21) assert.deepEqual(pose[id].rotation, joint.rotation)
        assert.ok(pose[id].rotation.every(Number.isFinite))
      }
      close(position(bones, pivot, pose).distanceTo(rest), 0)
      const tip = position(bones, selected, pose)
      if (target === goal) close(tip.distanceTo(goal), 0, .002)
      assert.ok(tip.distanceTo(rest) <= (options.joints - 1) * boneLength(bones, selected) + 1e-6)
      if (options.kind === 'Cape') assert.deepEqual(pose[21].rotation, pose[pivot].rotation)
    }
    assert.equal(reachChain(bones, bones, group, pivot, goal.toArray()).size, 0)
  }
})

test('Bend and Sway drive normalized fitted surfaces, leave the character alone and key entire groups', () => {
  for (const o of [tail, cape]) {
    const { project, selected, weighted } = addChains(p, { ...o, skin: 'surface' })
    const { bones } = project, group = chainGroup(bones, selected), skin = project.skins.at(-1)!
    assert.equal(weighted, skin.painted.length)
    const used = normalized(skin, bones.length)
    assert.deepEqual(used, new Set(group))
    const curve = arcControls(bones, bones, group, selected)
    const a = keyPose(emptyMotion([]), bones, 0, curve.adjust('bend', 50), 'rotation')
    const pose = poseAt(bones, a, 24)
    const b = keyPose(a, bones, 24, arcControls(bones, pose, group, selected).adjust('sway', 30), 'rotation')
    const end = poseAt(bones, b, 24), controls = arcControls(bones, end, group, selected)
    close(controls.bend, 50); close(controls.sway, 30)
    assert.equal(Object.keys(b.tracks).length, group.length)
    const actor = assemble(project)
    const vertex = () => actor.meshes.at(-1)!.getVertexPosition(weighted-1, new Vector3())
    const before = vertex(), untouched = actor.meshes[0].getVertexPosition(7, new Vector3())
    actor.bones.forEach((node, i) => setLocal(node, end[i])); actor.root.updateMatrixWorld(true)
    assert.ok(vertex().distanceTo(before) > .2)
    close(untouched.distanceTo(actor.meshes[0].getVertexPosition(7, new Vector3())), 0)
    actor.dispose()
  }
})

test('local binding follows the tail or cape sheet without repainting other meshes or protected vertices', () => {
  for (const o of [cape, tail]) {
    const plan = planChains(p, o)
    const center = plan.centers[2].clone()
    if (o.kind === 'Cape') center.x += plan.halfWidths[2] / 2
    const points: Point[] = [center.toArray(), center.toArray(), [0,1,1], plan.centers.at(-1)!.toArray()]
    const part = { name: o.kind, geometry: new BufferGeometry().setFromPoints(points.map(vec)), material: new MeshStandardMaterial() }
    const skin = emptySkin(points.length)
    for (let i = 0; i < points.length; i++) skin.weights[i * 4] = 1
    skin.painted[1] = 1
    const input = { ...p, parts: [...p.parts, part], skins: [...p.skins, skin] }
    const result = addChains(input, { ...o, skin: 'nearby', part: p.parts.length })
    assert.equal(result.weighted, 2); assert.equal(result.project.skins[0], p.skins[0])
    const bound = result.project.skins.at(-1)!
    normalized(bound, result.project.bones.length)
    assert.equal(influence(bound, 0, 0), 0); assert.equal(influence(skin, 0, 0), 1)
    assert.equal(influence(bound, 1, 0), 1); assert.equal(influence(bound, 2, 0), 1)
    assert.equal(bound.weights.slice(0,4).filter(w => w > 0).length, o.kind === 'Cape' ? 4 : 2)
    assert.throws(() => addChains(input, { ...o, skin: 'nearby', part: p.parts.length, back: 200 }), /No unpainted/)
  }
})
