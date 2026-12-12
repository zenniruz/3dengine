import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Box3, BufferAttribute, BufferGeometry, Float32BufferAttribute, Vector3 } from 'three'
import { defaultFit, emptySkin, humanoid, origin } from '../src/studio/rig'
import type { Joint, Skin } from '../src/studio/rig'
import { bind, copySkin, expandSkinForIndex, fallbackBone, influence, protectTorsoWeights, segments, setInfluence, topology } from '../src/studio/skin'
import { dab } from '../src/view/paint'

test('UV seam expansion duplicates every skin and paint attribute from the indexed source vertex', () => {
  const skin = emptySkin(4)
  skin.joints.set([1,0,0,0, 2,0,0,0, 3,0,0,0, 4,0,0,0])
  skin.weights.set([1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0])
  skin.painted.set([0,1,0,1])
  const index = new BufferAttribute(new Uint16Array([2,0,1,2,3,0]), 1)
  const expanded = expandSkinForIndex(skin, index)
  assert.equal(expanded.joints.length, 24)
  assert.deepEqual([...expanded.joints].filter((_, i) => i % 4 === 0), [3,1,2,3,4,1])
  assert.deepEqual([...expanded.painted], [0,0,1,0,1,0])
  assert.deepEqual([...expanded.weights], Array.from({ length: 6 }, () => [1,0,0,0]).flat())
})

function valid(skin: Skin, count: number) {
  for (let i = 0; i < skin.weights.length; i += 4) {
    let sum = 0
    const ids = new Set<number>()
    for (let j = i; j < i + 4; j++) {
      const w = skin.weights[j], id = skin.joints[j]
      assert.ok(id < count && w >= 0 && w <= 1)
      if (w > 0) { assert.ok(!ids.has(id)); ids.add(id) }
      else assert.equal(id, 0)
      sum += w
    }
    assert.ok(Math.abs(1 - sum) < 1e-6)
  }
}

test('topology welds seam duplicates for analysis only and counts disconnected surfaces', () => {
  const points = new Float32Array([0,0,0, 1,0,0, 0,1,0, 1,0,0, 1,1,0, 0,1,0])
  const tet = new Float32Array([2,0,0, 3,0,0, 3,1,0, 3,0,1])
  const indices = new Uint32Array([0,1,2, 1,2,3, 2,3,0, 3,0,1])
  assert.deepEqual(topology([{ points }, { points: tet, indices }], 1e-6), { islands: 2, openEdges: 4, welded: 2 })
  assert.equal(points.length, 18)
})

test('bind covers distant vertices, stays normalized, and preserves painted rows on request', () => {
  const bones = humanoid(new Box3(new Vector3(-1,0,-.2), new Vector3(1,2,.2)), defaultFit)
  const points = new Float32Array(3000)
  for (let i = 0; i < points.length; i++) points[i] = Math.sin(i * 59) * (i % 2 ? .4 : 1.6)
  points.set([0, 1.82, 0, 1e4, -1e4, 5])
  const skin = bind(points, segments(bones), 2)
  valid(skin, bones.length)
  setInfluence(skin, 0, 0, .35, 1)
  const again = bind(points, segments(bones), 2, skin)
  valid(again, bones.length)
  assert.notEqual(skin.weights, again.weights)
  assert.ok(Math.abs(influence(again, 0, 0) - .35) < 1e-6)
  assert.notEqual(influence(bind(points, segments(bones), 2), 0, 0), influence(again, 0, 0))
  assert.throws(() => bind(points, [], 2), /skeleton/)
})

test('one joint cannot transfer weight to a nonexistent bone; padding does not mask joint zero', () => {
  const bones = [{ ...origin(), name: 'Root', parent: -1 }]
  const skin = bind(new Float32Array([0,0,0]), segments(bones), 1)
  setInfluence(skin, 0, 0, .3, fallbackBone(bones, 0))
  valid(skin, 1)
  assert.equal(influence(skin, 0, 0), 1)
  setInfluence(skin, 0, 1, .6, 0)
  setInfluence(skin, 0, 1, 0, 0)
  valid(skin, 2)
  assert.equal(influence(skin, 0, 0), 1)
  for (let i = 1; i < 12; i++) {
    setInfluence(skin, 0, i, .2, 0)
    valid(skin, i + 1)
  }
})

test('brush mirrors to the paired joint and smooths from a snapshot', () => {
  const bones: Joint[] = [
    { ...origin(), name: 'Root', parent: -1 },
    { ...origin(), name: 'Hand_L', parent: 0 },
    { ...origin(), name: 'Hand_R', parent: 0 },
  ]
  const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([1,0,0, -1,0,0, 1.1,0,0], 3))
  const start = emptySkin(3)
  for (let i = 0; i < 3; i++) start.weights[4 * i] = 1
  const skin = copySkin(start)
  dab(geometry, skin, bones, 1, new Vector3(1,0,0), .05, { mode: 'Add', strength: .7, radius: 30, mirror: true })
  assert.equal(influence(start, 0, 1), 0)
  assert.equal(influence(skin, 0, 1), influence(skin, 1, 2))
  assert.ok(influence(skin, 0, 1) > .69)
  assert.equal(influence(skin, 2, 1), 0)
  dab(geometry, skin, bones, 1, new Vector3(1,0,0), .2, { mode: 'Smooth', strength: 1, radius: 40, mirror: false })
  assert.ok(Math.abs(influence(skin, 0, 1) - .35) < 1e-6)
  assert.ok(influence(skin, 2, 1) > .25)
  dab(geometry, skin, bones, 1, new Vector3(1,0,0), .2, { mode: 'Subtract', strength: 1, radius: 40, mirror: false })
  assert.equal(influence(skin, 0, 1), 0)
  valid(skin, bones.length)
})

test('central torso influence is protected from shoulder weights without freezing arm vertices', () => {
  const bones=humanoid(new Box3(new Vector3(-.5,0,-.2),new Vector3(.5,2,.2)),defaultFit)
  const chest=bones.findIndex(b=>b.name==='Chest'), shoulder=bones.findIndex(b=>b.name==='Shoulder_L')
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute([0,1.4,0, .5,1.5,0],3))
  const skin=emptySkin(2)
  skin.joints.set([shoulder,chest,0,0,shoulder,chest,0,0])
  skin.weights.set([.55,.45,0,0,.55,.45,0,0])
  protectTorsoWeights(bones,[{name:'body',geometry,material:[]}],[skin])
  assert.equal(influence(skin,0,shoulder),0)
  assert.ok(influence(skin,0,chest)>.99)
  assert.ok(influence(skin,1,shoulder)>.5)
  assert.ok(Math.abs(skin.weights[0]+skin.weights[1]-1)<1e-6)
})
