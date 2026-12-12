import { Vector3 } from 'three'
import { bounds, jointName, matrix, MAX_BONES, origin, quat, role, unpack, worldMatrices } from './rig'
import type { ChainLink, Joint, Project } from './rig'
import { bindChain, chainSurface } from './chainSkin'

export type ChainKind = ChainLink['kind']
export interface ChainOptions {
  kind: ChainKind
  parent: number
  joints: number
  strands: number
  length: number
  width: number
  back: number
  rise: number
  angle: number
  curve: number
  skin: 'none' | 'nearby' | 'surface'
  part: number
  radius: number
}
export interface ChainPlan {
  bones: Joint[]
  start: number
  tip: number
  strands: number
  centers: Vector3[]
  halfWidths: number[]
  unit: number
  name: string
}

export function chainDefaults(p: Project, selected: number, kind: ChainKind): ChainOptions {
  const cape = kind === 'Cape'
  const roles = p.bones.map(b => role(b.name))
  const choices = cape ? ['chest', 'neck', 'spine'] : ['hips']
  const parent = choices.map(r => roles.lastIndexOf(r)).find(i => i >= 0) ?? selected
  return {
    kind, parent, joints: cape ? 5 : 7, strands: cape ? 3 : 1,
    length: cape ? 61 : 50, width: 44, back: cape ? 9 : 5,
    rise: cape && roles[parent] === 'chest' ? 8 : 0,
    angle: cape ? 10 : 21, curve: cape ? 0 : 76,
    skin: 'none', part: p.parts.findIndex(part => part.name.toLowerCase().includes(kind.toLowerCase())), radius: 4,
  }
}

// One sampled guide drives the overlay, rest transforms and optional skin.
// Use character-height percentages in Y-up, +Z-forward bind space. The first
// pivot attaches behind the parent; its link to the body is not a bend joint.
export function planChains(p: Project, o: ChainOptions): ChainPlan {
  const cape = o.kind === 'Cape', strands = cape ? o.strands : 1
  if (!p.bones[o.parent] || !Number.isInteger(strands) || strands < (cape ? 2 : 1) || strands > 7
    || !Number.isInteger(o.joints) || o.joints < 3 || o.joints > 16 || !(o.length > 0) || !(o.width > 0)) {
    throw new Error('Choose a parent and a valid chain layout.')
  }
  const size = bounds(p.parts).getSize(new Vector3()), unit = (size.y || size.length()) / 100
  const parent = worldMatrices(p.bones)[o.parent], inverse = parent.clone().invert()
  const start = new Vector3().setFromMatrixPosition(parent).add(new Vector3(0, o.rise, -o.back).multiplyScalar(unit))
  const centers = [start], halfWidths = [unit * o.width * .31]
  for (let i = 1; i < o.joints; i++) {
    const t = (i - .5) / (o.joints - 1)
    const angle = (cape ? 90 - o.angle : o.angle + o.curve * (.5 - t)) * Math.PI / 180
    const direction = new Vector3(0, -Math.sin(angle), -Math.cos(angle))
    centers.push(centers[i - 1].clone().addScaledVector(direction, o.length * unit / (o.joints - 1)))
    halfWidths.push(unit * o.width * (.31 + .19 * i / (o.joints - 1)))
  }
  const names = [...p.bones, ...p.parts].map(b => b.name)
  const used = new Set(p.bones.map(b => b.chain?.group))
  let group = 0
  while (used.has(group)) group++
  // Reserve the prefix, not just the mesh name. Additional capes must
  // still end in _L / _R for the ordinary mirror tools.
  let name: string = o.kind
  for (let i = 2; names.some(n => n === name || n.startsWith(`${name}_`)); i++) name = `${o.kind}${i}`
  const bones = p.bones.slice()
  const orientation = quat(unpack(parent).rotation).invert().toArray()
  for (let strand = 0; strand < strands; strand++) {
    const side = cape ? 2 * strand / (strands - 1) - 1 : 0
    const rank = Math.ceil(Math.abs(strand - (strands - 1) / 2))
    const suffix = !cape ? '' : !side ? '_C' : `${rank > 1 ? `_${rank}` : ''}_${side > 0 ? 'L' : 'R'}`
    let prev = o.parent, basis = inverse
    for (const [link, center] of centers.entries()) {
      const pos = center.clone(); pos.x += side * halfWidths[link]
      const label = jointName(`${name}_${String(link + 1).padStart(2, '0')}${suffix}`, names)
      const joint: Joint = {
        ...origin(), name: label, parent: prev, position: pos.applyMatrix4(basis).toArray(),
        chain: { kind: o.kind, group, strand, link },
      }
      // Align all strands' rotation axes, including under a turned, scaled
      // imported torso. Convert each next point into its own parent space.
      if (!link) joint.rotation = orientation
      basis = matrix(joint).invert().multiply(basis)
      prev = bones.length; bones.push(joint); names.push(label)
    }
  }
  const tip = p.bones.length + (Math.floor(strands / 2) + 1) * o.joints - 1
  return { bones, tip, centers, halfWidths, strands, start: p.bones.length, unit, name }
}

export function addChains(p: Project, o: ChainOptions) {
  const plan = planChains(p, o)
  if (plan.bones.length > MAX_BONES) throw new Error(`Limit: ${MAX_BONES} bones. Reduce joints or strands.`)
  const project = { ...p, bones: plan.bones }
  let weighted = 0
  if (o.skin === 'nearby') {
    project.skins = p.skins.map((skin, i) => {
      if (o.part !== -1 && o.part !== i) return skin
      const result = bindChain(p.parts[i], skin, plan, o.radius * plan.unit)
      weighted += result.count
      return result.skin
    })
    if (!weighted) throw new Error('No unpainted vertices in reach. Check the mesh, placement and radius, or choose Bones only.')
  } else if (o.skin === 'surface') {
    const { part, skin } = chainSurface(plan)
    project.parts = [...p.parts, part]; project.skins = [...p.skins, skin]
    weighted = skin.painted.length
  }
  return { project, selected: plan.tip, weighted }
}
