import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, MeshStandardMaterial, Vector3 } from 'three'
import { emptySkin, limit } from './rig'
import type { Part, Skin } from './rig'
import { copySkin } from './skin'
import type { ChainPlan } from './chains'

// Blend along a tail or bilinearly across adjacent cape strands. Each pivot
// controls the section just beyond it. At the edge of a local bind, feather
// back to the original skin, then normalize the four strongest influences.
function weight(skin: Skin, v: number, plan: ChainPlan, row: number, column: number, amount = 1) {
  const start = 4 * v, rows = plan.centers.length
  const values: [number, number][] = []
  const y = Math.max(0, row - .5), x = Math.floor(column)
  for (const c of [x, x + 1]) for (const r of [Math.floor(y), Math.floor(y) + 1]) {
    const w = (1 - Math.abs(y - r)) * (1 - Math.abs(column - c)) * amount
    if (w > 1e-6) values.push([plan.start + c * rows + r, w])
  }
  if (amount < 1) for (let j = start; j < start + 4; j++) {
    if (skin.weights[j]) values.push([skin.joints[j], skin.weights[j] * (1 - amount)])
  }
  values.sort((a,b) => b[1] - a[1]).splice(4)
  const total = values.reduce((sum, pair) => sum + pair[1], 0)
  for (let j = 0; j < 4; j++) {
    skin.joints[start + j] = values[j]?.[0] ?? 0
    skin.weights[start + j] = (values[j]?.[1] ?? 0) / total
  }
}

export function bindChain(part: Part, source: Skin, plan: ChainPlan, radius: number) {
  const { centers, halfWidths, strands } = plan
  const sections = centers.slice(1).map((b,i) => {
    const a = centers[i], axis = b.clone().sub(a)
    return { a, axis, lengthSq: axis.lengthSq() }
  })
  const pos = part.geometry.attributes.position, p = new Vector3(), offset = new Vector3()
  let skin = source, count = 0
  for (let i = 0; i < pos.count; i++) {
    if (source.painted[i]) continue
    p.fromBufferAttribute(pos, i)
    let best = radius * radius, row = -1, column = 0
    for (let j = 0; j < sections.length; j++) {
      const { a, axis, lengthSq } = sections[j]
      offset.copy(p).sub(a)
      const t = limit(offset.dot(axis) / lengthSq, 0, 1)
      offset.addScaledVector(axis, -t)
      // Distance to the ruled sheet, not just to its central strand.
      const width = halfWidths[j] * (1 - t) + halfWidths[j + 1] * t
      const side = strands === 1 ? 0 : limit(offset.x / width, -1, 1)
      offset.x -= side * width
      const d = offset.lengthSq()
      if (d >= best) continue
      best = d; row = j + t; column = (side + 1) * .5 * (strands - 1)
    }
    if (row < 0) continue
    const t = limit((1 - Math.sqrt(best) / radius) * 3, 0, 1)
    const amount = t * t * (3 - 2 * t)
    if (amount < .001) continue
    if (!count) skin = copySkin(source)
    weight(skin, i, plan, row, column, amount)
    count++
  }
  return { skin, count }
}

// An optional fitted surface for characters without the corresponding mesh.
// This is a regular weighted character part, not a render-only preview.
export function chainSurface(plan: ChainPlan) {
  const { centers, halfWidths, strands, unit } = plan, cape = strands > 1
  const steps = (centers.length - 1) * 8, cols = cape ? 49 : 20
  const skin = emptySkin((steps + 1) * cols)
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  const xAxis = new Vector3(1, 0, 0), trim = new Color(0xff9448), base = new Color(cape ? 0xba3427 : 0x384553)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, row = i / 8, j = Math.min(Math.floor(row), centers.length - 2)
    const center = centers[j].clone().lerp(centers[j+1], row - j)
    const width = halfWidths[j] + (halfWidths[j+1] - halfWidths[j]) * (row - j)
    const up = xAxis.clone().cross(centers[j+1].clone().sub(centers[j])).normalize()
    const radius = unit * (3.2 - 2.77 * t ** 1.3)
    for (let k = 0; k < cols; k++) {
      const v = i * cols + k, u = k / (cols - 1), p = center.clone()
      if (cape) {
        p.x += (2 * u - 1) * width
        p.z -= unit * (1 - Math.cos(u * 12 * Math.PI)) * (.4 + .7 * t)
      } else {
        const angle = k * 2 * Math.PI / cols
        p.addScaledVector(xAxis, Math.cos(angle) * radius).addScaledVector(up, Math.sin(angle) * radius)
      }
      positions.push(p.x, p.y, p.z)
      const stripe = cape ? k === 1 || k === cols - 2 || i === steps - 1 : i % 8 === 1 || i > steps - 3
      colors.push(...(stripe ? trim : base).toArray())
      weight(skin, v, plan, row, u * (strands - 1))
      if (i === steps || (cape && k === cols - 1)) continue
      const next = i * cols + (k + 1) % cols
      if (cape) indices.push(v, next, v + cols, next, next + cols, v + cols)
      else indices.push(v, v + cols, next, next, v + cols, next + cols)
    }
  }
  if (!cape) for (let k = 1; k < cols - 1; k++) {
    const end = steps * cols
    indices.push(0, k, k + 1, end, end + k + 1, end + k)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices); geometry.computeVertexNormals()
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: .74, side: DoubleSide })
  return { part: { name: plan.name, geometry, material }, skin }
}
