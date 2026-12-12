import {
  AnimationMixer, Bone, Box3, Float32BufferAttribute, InterpolateLinear, LoadingManager, PropertyBinding,
  LoopOnce, Matrix4, Mesh, MeshPhongMaterial, MeshStandardMaterial, Object3D, SkinnedMesh, Vector3,
} from 'three'
import type { AnimationClip, BufferGeometry, Material } from 'three'
import { bounds, counts, delta, emptySkin, FPS, jointName, MAX_BONES, MAX_SAMPLES, origin, quat, uniqueName, vec, worldLocal } from './rig'
import type { ChainLink, Joint, Key, Motion, Part, PoseLayer, Project, Skin, Transform } from './rig'
import { retarget, sample, sampleTrack } from './motion'
import { localOf } from './scene'
import { protectTorsoWeights } from './skin'

const modelFile = /\.(glb|gltf|fbx|obj)$/i
export interface Input { project: Project; notes: string[] }

/** A file set is a closed resource namespace. Do not let a glTF, MTL or FBX
 * resolve arbitrary HTTP(S) URLs or ../ paths against the hosting origin. */
export async function readFiles(files: File[], target?: Project | 'prop'): Promise<Input> {
  const primary = files.filter(f => modelFile.test(f.name))
  if (primary.length !== 1) throw new Error('Choose one GLB, glTF, FBX or OBJ file and all of its supporting files.')
  if (files.reduce((n, f) => n + f.size, 0) > 100 * 1024 ** 2) throw new Error('This file set exceeds the 100 MiB local import limit.')
  const file = primary[0], urls = new Map<string, string>()
  const embedded = new Set<string>()
  const manager = new LoadingManager()
  const notes: string[] = []
  const completed = new Promise<void>(resolve => { manager.onLoad = () => resolve() })
  let failed = false, missing = ''
  manager.onError = () => { failed = true }
  manager.setURLModifier(url => {
    if (/^data:/i.test(url)) return url
    if (/^blob:/i.test(url)) {
      // FBXLoader creates a temporary URL per embedded image.
      if (/\.fbx$/i.test(file.name)) embedded.add(url)
      return url
    }
    const name = decodeURIComponent(url.split(/[?#]/)[0].split(/[\\/]/).pop() ?? '')
    const sidecar = files.find(f => f.name.toLowerCase() === name.toLowerCase())
    if (!sidecar) { missing = `Missing dependency: ${name}. Select it with your model.`; throw new Error(missing) }
    if (!urls.has(name)) urls.set(name, URL.createObjectURL(sidecar))
    return urls.get(name)!
  })
  let cleanup: (() => void) | undefined
  try {
    let root: Object3D, clips: AnimationClip[]
    manager.itemStart('model')
    if (/\.obj$/i.test(file.name)) {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js')
      const { MTLLoader } = await import('three/addons/loaders/MTLLoader.js')
      const loader = new OBJLoader(manager)
      const mtl = files.find(f => /\.mtl$/i.test(f.name))
      if (mtl) loader.setMaterials(new MTLLoader(manager).parse(await mtl.text(), ''))
      else notes.push('No MTL supplied. OBJ will use a plain material.')
      root = loader.parse(await file.text()); clips = []
    } else if (/\.fbx$/i.test(file.name)) {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js')
      root = new FBXLoader(manager).parse(await file.arrayBuffer(), ''); clips = root.animations
      notes.push('Check FBX units, facing and materials before exporting.')
    } else {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
      const { DRACOLoader, DRACO_GLTF_CONFIG } = await import('three/addons/loaders/DRACOLoader.js')
      const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js')
      const draco = new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG)
      cleanup = () => draco.dispose()
      const loader = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder)
      const source = /\.gltf$/i.test(file.name) ? JSON.parse(await file.text()) : await file.arrayBuffer()
      if (!(source instanceof ArrayBuffer)) {
        for (const resource of [...(source.buffers ?? []), ...(source.images ?? [])]) {
          if (resource.uri) manager.resolveURL(resource.uri)
        }
      }
      const gltf = await loader.parseAsync(source, '')
      root = gltf.scene; clips = gltf.animations
    }
    // FBXLoader and OBJLoader return before embedded images are decoded.
    manager.itemEnd('model'); await completed
    if (missing) throw new Error(missing)
    if (failed) throw new Error('A texture or buffer failed to load. Check that all supporting files are included.')
    const name = file.name.replace(modelFile, '')
    if (target === 'prop') return { project: convert(root, [], name, notes, false, true), notes }
    const data = convert(root, clips, name, notes, !!target)
    if (!target) return { project: data, notes }
    if (!data.clips.length) throw new Error('No skeletal clips found in this file.')
    if (data.clips.reduce((n, c) => n + (c.frames + 1) * target.bones.length, 0) > MAX_SAMPLES) {
      throw new Error('Too many samples to map at once. Import shorter clips.')
    }
    const all = [...target.clips]
    for (const clip of data.clips) {
      const mapped = retarget(data.bones, target.bones, clip)
      all.push({ ...mapped, name: uniqueName(clip.name, all.map(c => c.name)) })
    }
    return { project: { ...target, clips: all }, notes }
  } finally {
    cleanup?.(); urls.forEach(url => URL.revokeObjectURL(url)); embedded.forEach(url => URL.revokeObjectURL(url))
  }
}

function standard(m: Material) {
  if (!(m instanceof MeshPhongMaterial)) return m
  return new MeshStandardMaterial({ name: m.name, color: m.color, map: m.map, emissive: m.emissive, emissiveIntensity: m.emissiveIntensity,
    emissiveMap: m.emissiveMap, normalMap: m.normalMap, alphaMap: m.alphaMap, opacity: m.opacity,
    transparent: m.transparent, vertexColors: m.vertexColors, side: m.side, roughness: .65 })
}
// Normal maps need a tangent basis. Keep authored data; otherwise generate
// per-vertex tangents for the common indexed + first-UV-set case. Degenerate UV
// triangles can yield a zero vector, which is not a valid glTF tangent.
function addTangents(geometry: BufferGeometry, material: Material | Material[]) {
  const { normal, tangent, uv } = geometry.attributes
  if (!geometry.index || tangent || !normal || !uv) return
  const materials = Array.isArray(material) ? material : [material]
  if (!materials.some(m => (m instanceof MeshStandardMaterial || m instanceof MeshPhongMaterial) && m.normalMap?.channel === 0)) return
  geometry.computeTangents()
  const attr = geometry.getAttribute('tangent'), t = new Vector3(), n = new Vector3()
  for (let i = 0; i < attr.count; i++) {
    if (t.fromBufferAttribute(attr, i).lengthSq() > .99) continue
    n.fromBufferAttribute(normal, i)
    t.set(1, 0, 0)
    if (Math.abs(n.x) > .9) t.set(0, 1, 0)
    t.addScaledVector(n, -t.dot(n)).normalize()
    attr.setXYZW(i, t.x, t.y, t.z, 1)
  }
}
function baked(mesh: Mesh, inverse?: Matrix4): BufferGeometry {
  const geometry = mesh.geometry.clone()
  const transform = inverse ? inverse.clone().multiply(mesh.matrixWorld) : mesh.matrixWorld
  geometry.applyMatrix4(transform)
  const pos = mesh.geometry.attributes.position, points = new Float32Array(pos.count * 3)
  const v = new Vector3()
  for (let i = 0; i < pos.count; i++) {
    if (mesh instanceof SkinnedMesh) mesh.getVertexPosition(i, v).applyMatrix4(transform)
    else v.fromBufferAttribute(pos, i).applyMatrix4(transform)
    if (!Number.isFinite(v.x + v.y + v.z)) throw new Error('The model contains invalid coordinates.')
    v.toArray(points, i * 3)
  }
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  for (const name of Object.keys(geometry.attributes)) {
    if (/^(?:skinIndex|skinWeight|joints_|weights_)\d*$/.test(name)) geometry.deleteAttribute(name)
  }
  geometry.computeBoundingBox(); geometry.computeBoundingSphere()
  if (!geometry.attributes.normal && !(mesh.material instanceof MeshStandardMaterial && mesh.material.flatShading)) geometry.computeVertexNormals()
  addTangents(geometry, mesh.material)
  return geometry
}
function importWeights(m: Mesh, nodes: Object3D[]): Skin {
  const count = m.geometry.attributes.position.count, skin = emptySkin(count)
  const { skinIndex, skinWeight } = m.geometry.attributes
  const map = m instanceof SkinnedMesh ? m.skeleton.bones.map(b => nodes.indexOf(b)) : []
  let parent = m.parent
  while (parent && !(parent instanceof Bone)) parent = parent.parent
  const fallback = Math.max(0, nodes.indexOf(parent as Bone))
  for (let i = 0; i < count; i++) {
    let sum = 0, used = 0
    if (skinIndex && skinWeight) for (let j = 0; j < 4; j++) {
      const index = map[skinIndex.getComponent(i, j)]
      const weight = skinWeight.getComponent(i, j)
      if (index >= 0 && weight > 0 && Number.isFinite(weight)) {
        let slot = 0
        while (slot < used && skin.joints[i * 4 + slot] !== index) slot++
        if (slot === used) used++
        skin.weights[i * 4 + slot] += weight; skin.joints[i * 4 + slot] = index
        sum += weight
      }
    }
    if (sum > 0) for (let j = 0; j < 4; j++) skin.weights[i * 4 + j] /= sum
    else { skin.joints[i * 4] = fallback; skin.weights[i * 4] = 1 }
  }
  return skin
}

// Only restore our tagged, rigid subtree. Other bone-parented meshes keep the
// normal character import path (including their fallback bone influence).
function attachment(root: Object3D, nodes: Object3D[], meshes: Mesh[]) {
  for (const node of [root, ...nodes]) for (const socket of node.children) {
    const tag = socket.userData.rigflowProp, grip = socket.children[0]
    if (![1,2].includes(tag?.version) || typeof tag.name !== 'string' || socket.children.length !== 1) continue
    if (!grip.matrixWorld.elements.every(Number.isFinite) || !grip.matrixWorld.determinant()
      || !grip.scale.toArray().every(n => n > 0)) continue
    const held = new Set<Mesh>()
    let rigid = true
    grip.traverse(o => {
      if (o instanceof Bone || o instanceof SkinnedMesh) rigid = false
      if (o instanceof Mesh && o.geometry.attributes.position) held.add(o)
    })
    if (rigid && held.size && held.size < meshes.length) return { bone: nodes.indexOf(node), socket, grip, held, name: tag.name as string, tag }
  }
}

// Grouping is optional editor metadata. The joints, weights and rotation
// tracks remain ordinary skeletal data even when the extras are stripped.
function chainLink(data: unknown): ChainLink | undefined {
  const tag = data as ChainLink & { version: number }
  if (tag?.version !== 1 || (tag.kind !== 'Tail' && tag.kind !== 'Cape')) return
  const { kind, group, strand, link } = tag
  if ([group, strand, link].every(i => Number.isInteger(i) && i >= 0 && i < MAX_BONES)) return { kind, group, strand, link }
}

export function convert(root: Object3D, clips: AnimationClip[], name: string, notes: string[], motionOnly = false, rigid = false): Project {
  const meshes: Mesh[] = [], nodes: Object3D[] = []
  root.updateMatrixWorld(true)
  root.traverse(o => {
    if (!rigid && o instanceof Bone) nodes.push(o)
    if (o instanceof Mesh && o.geometry.attributes.position) meshes.push(o)
  })
  // A clip-only glTF may have animated named transform nodes but no skin to
  // mark them as bones. Never infer a character rig from arbitrary mesh nodes.
  if (motionOnly && !nodes.length && !meshes.length) {
    root.traverse(o => { if (o !== root && o.name) nodes.push(o) })
  }
  if (nodes.length > MAX_BONES) throw new Error(`The armature exceeds ${MAX_BONES} joints. Export deform bones only.`)
  if (!meshes.length && !motionOnly) throw new Error('No triangle meshes found. Use Add motions for a clip-only file.')
  if (meshes.reduce((sum, m) => sum + m.geometry.attributes.position.count, 0) > 500_000) {
    throw new Error('Over 500k vertex entries. Simplify the model or try an indexed GLB first.')
  }
  let triangles = 0
  for (const { geometry: g } of meshes) {
    const count = g.attributes.position.count, entries = g.index?.count ?? count
    if (!count || entries % 3) throw new Error('Expected non-empty triangle meshes.')
    if (g.index) for (const id of g.index.array) if (id >= count) throw new Error('Out-of-range mesh index.')
    triangles += entries / 3
  }
  if (triangles > 1_000_000) throw new Error('Over one million triangles. Simplify the model first.')
  const names: string[] = []
  const bones = nodes.map(node => {
    let p = node.parent
    while (p && !nodes.includes(p)) p = p.parent
    const parent = p ? nodes.indexOf(p) : -1
    const safeName = jointName(node.name, names); names.push(safeName)
    const local = worldLocal(node.matrixWorld, nodes[parent]?.matrixWorld)
    if (!node.matrixWorld.elements.every(Number.isFinite) || !local.scale.every(n => Math.abs(n) > 1e-8)) {
      throw new Error('Invalid or zero-scale joint. Apply transforms in the source file.')
    }
    const chain = chainLink(node.userData.rigflowChain)
    return { name: safeName, parent, ...local, ...(chain && { chain }) }
  })
  function part(mesh: Mesh, inverse?: Matrix4): Part {
    const { material } = mesh
    const partName = jointName(mesh.name || 'Mesh', names); names.push(partName)
    return { name: partName, geometry: baked(mesh, inverse), material: Array.isArray(material) ? material.map(standard) : standard(material) }
  }
  const mount = motionOnly || !nodes.length ? undefined : attachment(root, nodes, meshes)
  const body = mount ? meshes.filter(m => !mount.held.has(m)) : meshes
  const parts = motionOnly ? [] : body.map(m => part(m))
  let prop: Project['prop']
  if (mount) {
    const inverse = mount.grip.matrixWorld.clone().invert()
    prop = { name: mount.name, bone: mount.bone, socket: localOf(mount.socket), grip: localOf(mount.grip),
      ...(mount.tag.version === 2 && Number.isInteger(mount.tag.pickedBone) && mount.tag.pickedBone >= -1 && mount.tag.pickedBone < bones.length && Array.isArray(mount.tag.pickedPoint) && mount.tag.pickedPoint.length === 3 && mount.tag.pickedPoint.every(Number.isFinite) && { pickedBone: mount.tag.pickedBone, pickedPoint: mount.tag.pickedPoint as [number,number,number] }),
      parts: [...mount.held].map(m => part(m, inverse)) }
    notes.push(`Held prop: ${mount.name} on ${bones[mount.bone]?.name ?? 'the scene'}.`)
  }
  if (!motionOnly && (!counts(parts).triangles || bounds(parts).getSize(new Vector3()).length() < 1e-8)) throw new Error('No usable geometry was found.')
  if (meshes.some(m => m.geometry.attributes.joints_1)) notes.push('Only the first four influences per vertex will be used and normalized.')
  if (meshes.some(m => m.morphTargetInfluences?.length)) notes.push('Morph animation is not editable. Only bone clips will be imported.')
  const skins = bones.length && !motionOnly ? body.map(m => importWeights(m, nodes)) : []
  if (skins.length) protectTorsoWeights(bones, parts, skins)
  const motions = readMotions(root, clips, nodes, bones, mount?.grip)
  if (clips.length && !motions.length) notes.push('No compatible bone tracks were found. Object animation is not included.')
  return { name, parts, bones, skins, clips: motions, prop }
}

function unchanged(a: Transform, b: Transform) {
  return vec(a.position).distanceToSquared(vec(b.position)) < 1e-12 && vec(a.scale).distanceToSquared(vec(b.scale)) < 1e-12
    && 1 - Math.abs(quat(a.rotation).dot(quat(b.rotation))) < 1e-9
}
// Bone order can change on export, so associate pose layers by joint name.
// Treat the extra data as optional: stale or malformed metadata must not
// change what an ordinary glTF player would show.
function recoverPoses(clip: Motion, bones: Joint[], data: unknown) {
  const meta = data as { version: number; frames: number; enabled: boolean; layers: unknown[] } | undefined
  if (meta?.version !== 1 || meta.frames !== clip.frames || typeof meta.enabled !== 'boolean'
    || !Array.isArray(meta.layers) || meta.layers.length > bones.length) return
  clip.poseMode = meta.enabled
  const validVector = (v: number[], size: number) => Array.isArray(v) && v.length === size && v.every(Number.isFinite)
  let remaining = MAX_SAMPLES
  for (const row of meta.layers) {
    const layer = row as PoseLayer & { bone: string; times: number[] }
    const id = bones.findIndex(b => b.name === layer?.bone), baked = clip.tracks[id]
    if (!baked || clip.layers?.[id] || !Array.isArray(layer.times) || !layer.times.length || layer.times.length > baked.length
      || !Array.isArray(layer.channels) || !layer.channels.length || layer.channels.length > 3
      || !layer.channels.every(c => c === 'position' || c === 'rotation' || c === 'scale')
      || !Array.isArray(layer.original) || layer.original.length > remaining) continue
    remaining -= layer.original.length
    if (!layer.original.every((k,i) => Number.isInteger(k?.frame) && k.frame >= 0 && k.frame <= clip.frames
      && (!i || k.frame > layer.original[i-1].frame) && validVector(k.position, 3) && validVector(k.scale, 3)
      && validVector(k.rotation, 4) && Math.abs(quat(k.rotation).lengthSq() - 1) < 1e-5)) continue
    const times = new Set(layer.times), keys = baked.filter(k => times.has(k.frame))
    if (keys.length !== layer.times.length) continue
    const channels = [...new Set(layer.channels)]
    // A channel still sampled from the original may not contain extra keys
    // between exported samples; otherwise it could alter interpolation.
    const bakedTimes = new Set(baked.map(k => k.frame))
    if (channels.length < 3 && layer.original.some(k => !bakedTimes.has(k.frame))) continue
    const layers = clip.layers ??= {}
    layers[id] = { original: layer.original, channels }
    clip.tracks[id] = keys
    if (!baked.every(k => unchanged(k, sampleTrack(clip, id, k.frame)))) {
      delete layers[id]; clip.tracks[id] = baked
    }
  }
}
// Retain sparse, editable keys on frame-aligned linear bone clips (including
// Rigflow GLBs). Bake arbitrary curves, off-frame samples and animated wrappers.
function alignedKeys(clip: AnimationClip, nodes: Object3D[]) {
  const keys = new Map<number, Set<number>>()
  for (const track of clip.tracks) {
    const binding = PropertyBinding.parseTrackName(track.name)
    const id = nodes.findIndex(n => n.name === binding.nodeName || n.uuid === binding.nodeName)
    if (id < 0 || !['position', 'scale', 'quaternion'].includes(binding.propertyName)
        || track.getInterpolation() !== InterpolateLinear) return null
    for (const time of track.times) {
      const f = time * FPS, frame = Math.round(f)
      if (Math.abs(f - frame) > .0005) return null
      if (!keys.has(frame)) keys.set(frame, new Set())
      keys.get(frame)!.add(id)
    }
  }
  return keys
}
// Remove duration padding only when the authored times would yield the
// very same curve. A third-party editor may have moved or inserted keys.
function recoverPropKeys(keys: Key[], times: unknown) {
  if (!Array.isArray(times) || !times.length || times.length > keys.length) return keys
  const frames = new Set(times), sparse = keys.filter(k => frames.has(k.frame))
  return sparse.length === times.length && keys.every(k => unchanged(k, sample(sparse, k.frame))) ? sparse : keys
}
function readMotions(root: Object3D, clips: AnimationClip[], nodes: Object3D[], bones: Joint[], grip?: Object3D) {
  const out: Motion[] = []
  if (!bones.length) return out
  let remaining = MAX_SAMPLES
  const targets = grip ? [...nodes, grip] : nodes
  const ids = bones.map((_, i) => i)
  const rest: Key = { ...origin(), frame: 0 }
  for (const clip of clips) {
    const frames = Math.max(1, Math.round(clip.duration * FPS))
    const aligned = alignedKeys(clip, targets)
    const bakeGrip = !aligned && grip && clip.tracks.some(track => {
      const { nodeName } = PropertyBinding.parseTrackName(track.name)
      return nodeName === grip.name || nodeName === grip.uuid
    })
    const bakeIds = bakeGrip ? [...ids, nodes.length] : ids
    remaining -= (aligned ? aligned.size : frames + 1) * targets.length
    if (!(remaining >= 0) || !Number.isFinite(frames)) {
      throw new Error('Too many animation samples for local editing. Import shorter clips.')
    }
    const mixer = new AnimationMixer(root)
    const action = mixer.clipAction(clip).setLoop(LoopOnce, 1)
    action.clampWhenFinished = true; action.play()
    const tracks: Motion['tracks'] = {}, propKeys: Key[] = []
    const times = aligned ? [...aligned.keys()].sort((a, b) => a - b) : Array.from({ length: frames + 1 }, (_, i) => i)
    for (const frame of times) {
      mixer.setTime(frame * clip.duration / frames); root.updateMatrixWorld(true)
      for (const i of aligned?.get(frame) ?? bakeIds) {
        if (grip && i === nodes.length) {
          const value = localOf(grip)
          if (!value.scale.every(n => n > 0) || ![...value.scale, ...value.position, ...value.rotation].every(Number.isFinite)) {
            throw new Error('Invalid prop transform. Check animation keys and use positive scale.')
          }
          value.rotation = quat(value.rotation).normalize().toArray()
          propKeys.push({ ...value, frame })
          continue
        }
        const pose = worldLocal(nodes[i].matrixWorld, nodes[bones[i].parent]?.matrixWorld)
        const k = { ...delta(bones[i], pose), frame }
        const row = tracks[i] ??= []
        if (!aligned && row.length > 1 && unchanged(k, row.at(-1)!) && unchanged(k, row.at(-2)!)) row.pop()
        row.push(k)
      }
    }
    if (!aligned) for (const [i, keys] of Object.entries(tracks)) {
      if (keys.every(k => unchanged(k, rest))) delete tracks[Number(i)]
    }
    mixer.stopAllAction(); mixer.uncacheRoot(root); root.updateMatrixWorld(true)
    if (Object.keys(tracks).length || propKeys.length) {
      const name = uniqueName(clip.name.split('|').pop() || 'Motion', out.map(c => c.name))
      const motion: Motion = { name, tracks, frames, poseMode: true,
        ...(clip.userData.rigflowPropEnabled === false && { propEnabled: false }) }
      if (aligned) recoverPoses(motion, bones, clip.userData.rigflowPoses)
      if (propKeys.length) motion.propKeys = aligned ? recoverPropKeys(propKeys, clip.userData.rigflowPropKeys) : propKeys
      out.push(motion)
    }
  }
  return out
}

/** Orient the unskinned working copy only. A skinned import retains its own bind space. */
export function orient(parts: Part[], up: 'Y' | 'Z', yaw: number, height?: number) {
  const turn = new Matrix4().makeRotationY(yaw * Math.PI / 180).multiply(new Matrix4().makeRotationX(up === 'Y' ? 0 : -Math.PI / 2))
  const result = parts.map(p => ({ ...p, geometry: p.geometry.clone().applyMatrix4(turn) }))
  const box: Box3 = bounds(result), c = box.getCenter(new Vector3())
  const scale = height ? height / (box.max.y - box.min.y || 1) : 1
  for (const part of result) part.geometry.translate(-c.x, -box.min.y, -c.z).scale(scale, scale, scale)
  return result
}
