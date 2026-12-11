import { BufferAttribute, Color, Vector3 } from 'three'
import type { BufferGeometry, Mesh } from 'three'
import { mirrorIndex, limit } from '../studio/rig'
import type { Brush, Joint, Skin } from '../studio/rig'
import { fallbackBone, influence, setInfluence } from '../studio/skin'

const palette = [0x253c85, 0x167cf5, 0x14d6cf, 0x6ee353, 0xffdb36, 0xfe6734, 0xee1932].map(c => new Color(c))
export function showHeat(meshes: Mesh[], skins: Skin[], bone: number) {
  const c = new Color()
  meshes.forEach((m, p) => {
    const g = m.geometry, size = g.attributes.position.count
    if (!g.getAttribute('paint')) g.setAttribute('paint', new BufferAttribute(new Float32Array(size * 3), 3))
    const paint = g.getAttribute('paint')
    for (let i = 0; i < size; i++) {
      const v = limit(influence(skins[p], i, bone), 0, 1) * (palette.length - 1)
      const k = Math.min(palette.length - 2, Math.floor(v))
      c.copy(palette[k]).lerp(palette[k + 1], v - k)
      paint.setXYZ(i, c.r, c.g, c.b)
    }
    paint.needsUpdate = true
    g.setAttribute('color', paint)
  })
}

// Smooth uses a snapshot for this dab so results are independent of vertex order.
// The radius is a world-space sphere (including matching seam vertices).
export function dab(geometry: BufferGeometry, skin: Skin, bones: Joint[], bone: number,
  hit: Vector3, radius: number, brush: Brush) {
  const pos = geometry.attributes.position, v = new Vector3()
  const targets: [number, Vector3][] = [[bone, hit]]
  if (brush.mirror) targets.push([mirrorIndex(bones, bone), hit.clone().setX(-hit.x)])
  for (const [id, center] of targets) {
    const selected = id === -1 ? bone : id
    const fallback = fallbackBone(bones, selected)
    const hits = new Map<number, number>()
    for (let i = 0; i < pos.count; i++) {
      const d = v.fromBufferAttribute(pos, i).distanceToSquared(center)
      if (d < radius * radius) hits.set(i, (1 - d / (radius * radius)) * brush.strength)
    }
    let target = brush.mode === 'Add' ? 1 : 0
    if (brush.mode === 'Smooth') {
      for (const i of hits.keys()) target += influence(skin, i, selected) / hits.size
    }
    for (const [i, amount] of hits) {
      const w = influence(skin, i, selected)
      setInfluence(skin, i, selected, w + (target - w) * amount, fallback)
    }
  }
}
