import {
  Bone, BufferAttribute, Group, Mesh, Scene, Skeleton, SkinnedMesh, Texture,
} from 'three'
import type { Object3D } from 'three'
import { jointName } from './rig'
import type { HeldProp, Part, Project, Skin, Transform } from './rig'

export function setLocal(node: Object3D, t: Transform) {
  node.position.fromArray(t.position)
  node.quaternion.fromArray(t.rotation)
  node.scale.fromArray(t.scale)
}
export function localOf(node: Object3D): Transform {
  return { position: node.position.toArray(), rotation: node.quaternion.toArray(), scale: node.scale.toArray() }
}
export function setSkin(mesh: Mesh, skin: Skin) {
  // Keep WebGL buffers stable across paint strokes and undo/redo.
  function assign(name: string, array: Uint16Array | Float32Array) {
    const attr = mesh.geometry.getAttribute(name)
    if (attr instanceof BufferAttribute && attr.array.length === array.length) {
      if (attr.array !== array) { attr.array = array; attr.needsUpdate = true }
    } else mesh.geometry.setAttribute(name, new BufferAttribute(array, 4))
  }
  assign('skinIndex', skin.joints)
  assign('skinWeight', skin.weights)
}

// Materials can be shared by a reimported prop and character. Keep assets
// alive until neither the project nor its undo/redo history references them.
export function disposeParts(parts: Part[], keep: Part[] = []) {
  const materials = (list: Part[]) => new Set(list.flatMap(p => p.material))
  const textures = (list: Part[]) => new Set([...materials(list)].flatMap(m =>
    Object.values(m).filter((v): v is Texture => v instanceof Texture)))
  const retained = materials(keep), inUse = textures(keep)
  const images = new Set([...inUse].map(t => t.image))
  for (const m of materials(parts)) if (!retained.has(m)) m.dispose()
  const released = textures(parts)
  for (const t of released) if (!inUse.has(t)) t.dispose()
  for (const image of new Set([...released].map(t => t.image))) {
    if (!images.has(image) && typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close()
  }
  const geometries = new Set(keep.map(p => p.geometry))
  for (const part of parts) if (!geometries.has(part.geometry)) part.geometry.dispose()
}

/** Use the same bind-space representation in the renderer and clean export scene.
 * Never export an active preview pose, helpers, selection colors, grids or lights. */
export function assemble(project: Project) {
  const root = new Scene()
  const bones = project.bones.map(b => {
    const bone = new Bone()
    bone.name = b.name; setLocal(bone, b)
    if (b.chain) bone.userData.rigflowChain = { version: 1, ...b.chain }
    return bone
  })
  project.bones.forEach(({ parent }, i) => (bones[parent] ?? root).add(bones[i]))
  root.updateMatrixWorld(true)
  const skeleton = bones.length ? new Skeleton(bones) : null
  const meshes = project.parts.map((part, i) => {
    const geometry = part.geometry.clone()
    const m = skeleton ? new SkinnedMesh(geometry, part.material) : new Mesh(geometry, part.material)
    m.name = part.name
    if (m instanceof SkinnedMesh && skeleton) {
      setSkin(m, project.skins[i]); m.bind(skeleton)
      // Imported rest bounds may not contain an animated limb.
      m.frustumCulled = false
    }
    root.add(m)
    return m
  })
  // Use real transform nodes under the chosen bone. Any glTF player follows
  // the attachment, with no duplicated animation or special runtime logic.
  const socket = new Group(), grip = new Group()
  socket.add(grip)
  const propMeshes: Mesh[] = []
  let loaded: Part[] | undefined
  function setProp(prop?: HeldProp) {
    if (loaded !== prop?.parts) {
      propMeshes.forEach(m => m.geometry.dispose())
      propMeshes.length = 0; grip.clear(); socket.removeFromParent()
      loaded = prop?.parts
      if (prop) {
        const names = [...bones, ...meshes].map(o => o.name)
        socket.name = jointName('Rigflow_Socket', names); names.push(socket.name)
        socket.userData.rigflowProp = { version: 2, name: prop.name, pickedBone: prop.pickedBone ?? -1, pickedPoint: prop.pickedPoint ?? [0,0,0] }
        grip.name = jointName(prop.name, names); names.push(grip.name)
        for (const part of prop.parts) {
          const mesh = new Mesh(part.geometry.clone(), part.material)
          mesh.name = jointName(part.name, names); names.push(mesh.name)
          propMeshes.push(mesh); grip.add(mesh)
        }
      }
    }
    if (!prop) return
    const bone = prop.bone < 0 ? root : bones[prop.bone]
    if (socket.parent !== bone) bone.add(socket)
    setLocal(socket, prop.socket); setLocal(grip, prop.grip)
    // The pivot is an ordinary node transform in exported files. Import
    // bakes each mesh relative to the grip, including this translation.
    for (const mesh of propMeshes) mesh.position.fromArray(prop.meshOffset ?? [0, 0, 0])
  }
  setProp(project.prop)
  root.updateMatrixWorld(true)
  const dispose = () => {
    skeleton?.dispose()
    meshes.forEach(m => m.geometry.dispose())
    setProp(undefined)
  }
  return { root, skeleton, bones, meshes, socket, grip, propMeshes, setProp, dispose }
}
