import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { atlas } from '../src/studio/atlas'
import { demoCamera } from '../src/studio/camera'
import { boneLength, extendBone } from '../src/studio/edit'
import { addFingerChains, digits, fingerPlan } from '../src/studio/fingers'
import type { FingerOptions } from '../src/studio/fingers'
import { fitProp, propSocket } from '../src/studio/grip'
import { MAX_BONES, mirrorIndex, quat, rotation, worldMatrices } from '../src/studio/rig'
import { assemble, setLocal } from '../src/studio/scene'
import { copySkin, influence } from '../src/studio/skin'

const model = atlas()
const hand = model.bones.findIndex(b => b.name === 'Hand_L')
const options: FingerOptions = { hand, digit: 'All', size: 100, spread: 100, paired: true, bind: true }

test('finger chains append to an existing rig without changing its clips, bind pose or prop', () => {
  const prop = fitProp(model, 'Camera', demoCamera(), hand)
  const { project, total, weighted } = addFingerChains({ ...model, prop }, options)
  const { bones } = project
  assert.equal(total, 30)
  assert.ok(weighted > 0)
  assert.equal(project.prop, prop)
  assert.equal(project.clips, model.clips)
  assert.deepEqual(bones.slice(0, 21), model.bones)
  assert.equal(bones.length, 51)
  assert.ok(quat(propSocket(project, hand, prop.parts).rotation).angleTo(quat(prop.socket.rotation)) < .6)
  for (const d of digits) {
    const base = bones.findIndex(b => b.name === `${d}_01_L`)
    assert.equal(bones[base].parent, hand)
    assert.equal(bones[base+1].parent, base)
    assert.equal(bones[base+2].parent, base+1)
    assert.equal(bones[mirrorIndex(bones, base)].parent, mirrorIndex(bones, hand))
    assert.ok(boneLength(bones, base+1) < .06)
  }
  const skin = project.skins[0], original = model.skins[0], opposite = mirrorIndex(bones, hand)
  const used = new Set<number>()
  for (let i = 0; i < skin.weights.length; i += 4) {
    let total = 0
    for (let j = i; j < i+4; j++) {
      if (skin.weights[j]) used.add(skin.joints[j])
      total += skin.weights[j]
      if (original.joints[i] !== hand && original.joints[i] !== opposite) {
        assert.equal(skin.joints[j], original.joints[j]); assert.equal(skin.weights[j], original.weights[j])
      }
    }
    assert.ok(Math.abs(total - 1) < 1e-6)
  }
  for (let j = 21; j < bones.length; j++) assert.ok(used.has(j), bones[j].name)
  assert.deepEqual(fingerPlan(bones, options), [])
  assert.throws(() => addFingerChains(project, options), /already exist/)
})

test('a single digit deforms independently and binding preserves paint and non-wrist shares', () => {
  const all = addFingerChains(model, options).project
  const vertex = (name: string) => {
    const id = all.bones.findIndex(b => b.name === name)
    for (let i = 0; i < all.skins[0].painted.length; i++) if (influence(all.skins[0], i, id) > .75) return i
    throw new Error(`No vertex assigned to ${name}`)
  }
  const tip = vertex('Index_03_L'), neighbor = vertex('Middle_03_L'), painted = vertex('Index_01_L')
  const skins = model.skins.map(copySkin)
  skins[0].painted[painted] = 1
  skins[0].weights[tip*4] = .8; skins[0].joints[tip*4+1] = 0; skins[0].weights[tip*4+1] = .2
  const { project } = addFingerChains({ ...model, skins }, { ...options, digit: 'Index', paired: false })
  const skin = project.skins[0]
  assert.equal(project.bones.length, 24)
  assert.equal(influence(skin, tip, 0), influence(skins[0], tip, 0))
  assert.equal(influence(skin, painted, hand), 1)
  assert.equal(influence(skin, neighbor, hand), 1)
  assert.equal(influence(skins[0], tip, 23), 0)
  const actor = assemble(project)
  const point = (i: number) => actor.meshes[0].getVertexPosition(i, new Vector3())
  const rest = point(tip), other = point(neighbor)
  setLocal(actor.bones[21], { ...project.bones[21], rotation: rotation([-35,0,0]) })
  actor.root.updateMatrixWorld(true)
  assert.ok(point(tip).distanceTo(rest) > .02)
  assert.ok(point(neighbor).distanceTo(other) < 1e-6)
  actor.dispose()
  const remaining = addFingerChains(project, options)
  assert.equal(remaining.total, 27)
  assert.equal(remaining.project.bones.filter(b => b.name === 'Index_01_L').length, 1)
})

test('finger size and spread are adjustable without binding and bone limits are atomic', () => {
  const single: FingerOptions = { ...options, digit: 'Index', bind: false, paired: false }
  const a = addFingerChains(model, single).project
  const b = addFingerChains(model, { ...single, size: 50 }).project
  assert.equal(a.skins, model.skins)
  assert.ok(Math.abs(boneLength(a.bones, 21) - 2*boneLength(b.bones, 21)) < 1e-7)
  const c = addFingerChains(model, { ...single, spread: 140 }).project
  const end = (bones: typeof model.bones) => new Vector3().setFromMatrixPosition(worldMatrices(bones)[23])
  assert.ok(end(a.bones).distanceTo(end(c.bones)) > .01)
  const bones = model.bones.slice()
  while (bones.length < MAX_BONES - 1) bones.push({ ...bones[0], name: `Root_${bones.length}` })
  const full = { ...model, bones }
  assert.throws(() => addFingerChains(full, single), /Limit/)
  assert.throws(() => extendBone(full, hand, true), /Limit/)
  assert.equal(full.bones.length, MAX_BONES - 1)
})
