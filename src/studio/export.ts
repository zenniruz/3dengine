import { AnimationClip, Group, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three'
import { FPS, applyDelta } from './rig'
import type { Joint, Key, Motion, Project, Transform } from './rig'
import { assemble } from './scene'
import { resolvedKeys } from './motion'

export type Format = 'glb' | 'gltf' | 'fbx'
export type Include = 'all' | 'current' | 'none'
export function toClip(bones: Joint[], clip: Motion, gripName?: string) {
  function channels(name: string, keys: Key[], rest?: Transform) {
    if (!keys.length) return []
    const samples = keys.map(k => ({ t: k.frame / FPS, ...(rest ? applyDelta(rest, k) : k) }))
    // Include endpoints even for sparse tracks: glTF derives duration from keys.
    if (samples[0].t !== 0) samples.unshift({ ...samples[0], t: 0 })
    if (samples.at(-1)!.t < clip.frames / FPS) samples.push({ ...samples.at(-1)!, t: clip.frames / FPS })
    const times = samples.map(k => k.t)
    return [
      new VectorKeyframeTrack(`${name}.position`, times, samples.flatMap(k => k.position)),
      new QuaternionKeyframeTrack(`${name}.quaternion`, times, samples.flatMap(k => k.rotation)),
      new VectorKeyframeTrack(`${name}.scale`, times, samples.flatMap(k => k.scale)),
    ]
  }
  const tracks = Object.keys(clip.tracks).flatMap(id => channels(bones[+id].name, resolvedKeys(clip, +id), bones[+id]))
  if (gripName && clip.propKeys) tracks.push(...channels(gripName, clip.propKeys))
  const animation = new AnimationClip(clip.name, clip.frames / FPS, tracks)
  // The glTF channels above play on their own. Optional animation extras let
  // Rigflow separate the author's sparse keys from the original motion again.
  const layers = Object.entries(clip.layers ?? {}).map(([id, layer]) => ({
    ...layer, bone: bones[+id].name, times: clip.tracks[+id].map(k => k.frame),
  }))
  if (clip.poseMode !== undefined || layers.length) {
    animation.userData.rigflowPoses = { version: 1, frames: clip.frames, enabled: !!clip.poseMode, layers }
  }
  if (gripName && clip.propKeys) animation.userData.rigflowPropKeys = clip.propKeys.map(k => k.frame)
  if (clip.propEnabled === false) animation.userData.rigflowPropEnabled = false
  return animation
}
export async function exportFile(project: Project, format: Format, include: Include, index: number) {
  const selection = include === 'none' ? [] : include === 'all' ? project.clips : project.clips.slice(index, index + 1)
  const character = assemble(project)
  try {
    const animations = selection.map(c => toClip(project.bones, c, project.prop && character.grip.name)).filter(c => c.tracks.length)
    if (include === 'current' && !animations.length) throw new Error('Add a key to this clip before exporting it.')
    if (format === 'fbx') {
      const { FBXExporter } = await import('@comfyorg/fbx-exporter-three')
      const bytes = await new FBXExporter().parseAsync(character.root, {
        preset: 'blender', includeAnimations: !!animations.length, animations, embedTextures: true, fps: FPS,
      })
      return new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' })
    }
    const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
    const exporter = new GLTFExporter()
    const roots = character.bones.filter(b => b.parent === character.root)
    if (roots.length > 1) {
      // glTF skin joints must have one common ancestor. A plain transform node
      // unifies independent root bones without changing any skin indices.
      const armature = new Group()
      character.root.add(armature); armature.add(...roots)
    }
    if (roots.length > 1 || roots[0] !== character.bones[0]) {
      // Three r187 assumes skeleton.bones[0] is the root. After reparenting
      // this may be false. Let glTF infer it from the hierarchy instead.
      exporter.register(writer => ({ afterParse() {
        const { json } = writer as typeof writer & { json: { skins?: { skeleton?: number }[] } }
        for (const skin of json.skins ?? []) delete skin.skeleton
      } }))
    }
    const data = await exporter.parseAsync(character.root, { binary: format === 'glb', animations })
    if (data instanceof ArrayBuffer) return new Blob([data], { type: 'model/gltf-binary' })
    return new Blob([JSON.stringify(data)], { type: 'model/gltf+json' })
  } finally {
    character.dispose()
  }
}
export function download(blob: Blob, file: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = file.replace(/[\\/:*?"<>|]/g, '_')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}
