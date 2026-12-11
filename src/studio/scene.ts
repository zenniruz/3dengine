import {
  Bone, BufferAttribute, Mesh, Scene, Skeleton, SkinnedMesh, Texture,
} from 'three'
import type { Object3D } from 'three'
import type { Part, Project, Skin, Transform } from './rig'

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

// Materials and image sources belong to the project, not a throwaway preview
// or export scene. Dispose them only when replacing the whole character.
export function disposeParts(parts: Part[]) {
  const materials = new Set(parts.flatMap(p => p.material))
  const textures = new Set<Texture>()
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value)
    material.dispose()
  }
  textures.forEach(t => t.dispose())
  for (const image of new Set([...textures].map(t => t.image))) {
    if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close()
  }
  parts.forEach(p => p.geometry.dispose())
}

/** Use the same bind-space representation in the renderer and clean export scene.
 * Never export an active preview pose, helpers, selection colors, grids or lights. */
export function assemble(project: Project) {
  const root = new Scene()
  const bones = project.bones.map(b => {
    const bone = new Bone()
    bone.name = b.name; setLocal(bone, b)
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
  const dispose = () => {
    skeleton?.dispose()
    meshes.forEach(m => m.geometry.dispose())
  }
  return { root, skeleton, bones, meshes, dispose }
}
