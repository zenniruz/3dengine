import { Matrix4, Quaternion, Vector3 } from 'three'
import { MAX_SAMPLES, applyDelta, delta, limit, matrix, origin, quat, role, rotation, uniqueName, vec, worldMatrices } from './rig'
import type { HeldProp, Joint, Key, Motion, Point, Transform } from './rig'
import { holdPose } from './grip'
import type { PoseEdits } from './pose'

export function sample(keys: Key[] | undefined, frame: number): Transform {
  if (!keys?.length) return origin()
  if (frame <= keys[0].frame) return keys[0]
  let right = keys.length - 1, left = 1
  if (frame >= keys[right].frame) return keys[right]
  while (left < right) {
    const mid = (left + right) >>> 1
    if (keys[mid].frame < frame) left = mid + 1
    else right = mid
  }
  const a = keys[right - 1], b = keys[right]
  const t = (frame - a.frame) / (b.frame - a.frame)
  return {
    position: vec(a.position).lerp(vec(b.position), t).toArray(),
    rotation: quat(a.rotation).slerp(quat(b.rotation), t).normalize().toArray(),
    scale: vec(a.scale).lerp(vec(b.scale), t).toArray(),
  }
}
export function gripAt(prop: HeldProp, clip: Motion | undefined, frame: number): Transform {
  return clip?.propKeys?.length ? sample(clip.propKeys, frame) : prop.grip
}
export function setPropKey(clip: Motion, frame: number, value?: Transform): Motion {
  const keys = (clip.propKeys ?? []).filter(k => k.frame !== frame)
  if (value) keys.push({ ...value, frame })
  return { ...clip, propKeys: keys.length ? keys.sort((a,b) => a.frame - b.frame) : undefined }
}
export function shiftPropKey(clip: Motion, from: number, to: number): Motion {
  const key = clip.propKeys?.find(k => k.frame === from), destination = limit(Math.round(to), 0, clip.frames)
  return !key || destination === from ? clip : setPropKey(setPropKey(clip, from), destination, key)
}
// The timeline shows only the keys controlling the pose. An overridden arm
// rotation must not erase translation or scale animation from the source.
export function sampleTrack(clip: Motion, id: number, frame: number): Transform {
  const t = sample(clip.tracks[id], frame), layer = clip.layers?.[id]
  if (!layer?.original.length || layer.channels.length === 3) return t
  const base = sample(layer.original, frame)
  return {
    position: layer.channels.includes('position') ? t.position : base.position,
    rotation: layer.channels.includes('rotation') ? t.rotation : base.rotation,
    scale: layer.channels.includes('scale') ? t.scale : base.scale,
  }
}
export function poseAt(bones: Joint[], clip: Motion, frame: number) {
  return bones.map((b, i) => applyDelta(b, sampleTrack(clip, i, frame)))
}
// A plain animation player has no concept of layers. Sample their union at
// the original key times; every channel is linear or quaternion slerp.
export function resolvedKeys(clip: Motion, id: number): Key[] {
  const keys = clip.tracks[id] ?? [], layer = clip.layers?.[id]
  if (!layer?.original.length || layer.channels.length === 3) return keys
  const times = new Set([...keys, ...layer.original].map(k => k.frame))
  return [...times].sort((a,b) => a - b).map(frame => ({ ...sampleTrack(clip, id, frame), frame }))
}
export function restoreTracks(clip: Motion, ids: number[]): Motion {
  if (!ids.some(id => clip.layers?.[id])) return clip
  const layers = { ...clip.layers }, tracks = { ...clip.tracks }
  for (const id of ids) {
    if (!layers[id]) continue
    if (layers[id].original.length) tracks[id] = layers[id].original
    else delete tracks[id]
    delete layers[id]
  }
  return { ...clip, tracks, layers }
}
export function setKey(clip: Motion, id: number, frame: number, value?: Transform): Motion {
  const tracks = { ...clip.tracks }
  const keys = (tracks[id] || []).filter(k => k.frame !== frame)
  if (value) keys.push({ ...value, frame })
  if (keys.length) tracks[id] = keys.sort((a, b) => a.frame - b.frame)
  else if (clip.layers?.[id]) return restoreTracks(clip, [id])
  else delete tracks[id]
  return { ...clip, tracks }
}
export function keyPose(clip: Motion, bones: Joint[], frame: number, edits: PoseEdits, channel?: keyof Transform | 'all'): Motion {
  const tracks = { ...clip.tracks }, layers = { ...clip.layers }
  for (const [id, local] of edits) {
    const value = delta(bones[id], local)
    if (clip.poseMode && !layers[id]) {
      layers[id] = { original: tracks[id] ?? [], channels: [] }
      tracks[id] = []
    }
    if (layers[id]) {
      const channels = new Set(layers[id].channels)
      const before = sampleTrack(clip, id, frame)
      if (channel === 'all' || channel === 'position' || vec(value.position).distanceToSquared(vec(before.position)) > 1e-18) channels.add('position')
      if (channel === 'all' || channel === 'scale' || vec(value.scale).distanceToSquared(vec(before.scale)) > 1e-18) channels.add('scale')
      if (!channel || channel === 'all' || channel === 'rotation'
        || 1 - Math.abs(quat(value.rotation).dot(quat(before.rotation))) > 1e-10) channels.add('rotation')
      layers[id] = { ...layers[id], channels: [...channels] }
    }
    // A single key holds on either side of its time, even across a loop.
    // Only insert a rest key when the artist explicitly keys the rest pose.
    tracks[id] = [...(tracks[id] ?? []).filter(k => k.frame !== frame), { ...value, frame }].sort((a,b) => a.frame - b.frame)
  }
  return { ...clip, tracks, layers }
}
export function shiftKey(clip: Motion, id: number, from: number, to: number) {
  const key = clip.tracks[id]?.find(k => k.frame === from)
  const destination = limit(Math.round(to), 0, clip.frames)
  if (!key || from === destination) return clip
  // Moving the only key must not temporarily restore the underlying clip.
  return setKey(setKey(clip, id, destination, key), id, from)
}
export function retimeMotion(clip: Motion, name: string, frames: number): Motion {
  if (frames === clip.frames) return { ...clip, name }
  const retime = (keys: Key[]) => Array.from(new Map(keys.map(k => {
    const frame = Math.round(k.frame * frames / clip.frames)
    return [frame, { ...k, frame }]
  })).values())
  const tracks = Object.fromEntries(Object.entries(clip.tracks).map(([id, keys]) => [id, retime(keys)]))
  const layers = Object.fromEntries(Object.entries(clip.layers ?? {}).map(([id, layer]) =>
    [id, { ...layer, original: retime(layer.original) }]))
  return { ...clip, name, frames, tracks, layers, propKeys: clip.propKeys && retime(clip.propKeys) }
}
export function emptyMotion(clips: Motion[]): Motion {
  return { name: uniqueName('New clip', clips.map(c => c.name)), frames: 72, tracks: {}, poseMode: true }
}

export { role } from './rig'

// Transfer animation in the source's *rest basis*, rather than copying Euler
// angles. Unmapped helpers keep their local rest transforms and inherit motion.
export function retarget(source: Joint[], target: Joint[], motion: Motion): Motion {
  if ((motion.frames + 1) * target.length > MAX_SAMPLES) throw new Error('Motion is too long for this skeleton.')
  const from = worldMatrices(source), to = worldMatrices(target)
  const rotations = (mats: typeof from) => mats.map(m => {
    const q = new Quaternion(); m.decompose(new Vector3(), q, new Vector3()); return q.normalize()
  })
  const sourceRest = rotations(from), targetRest = rotations(to)
  const roles = source.map(b => role(b.name))
  const map = target.map(b => {
    const exact = source.findIndex(j => j.name.toLowerCase() === b.name.toLowerCase())
    return exact >= 0 ? exact : roles.indexOf(role(b.name))
  })
  if (map.every(i => i < 0)) throw new Error('No matching bone names. Rename corresponding joints before importing motion.')
  const height = (mats: typeof from) => {
    const ys = mats.map(m => m.elements[13])
    return Math.max(...ys) - Math.min(...ys) || 1
  }
  const ratio = height(to) / height(from)
  const tracks: Motion['tracks'] = {}
  const translates = target.map(b => b.parent === -1 || role(b.name) === 'hips')
  for (let frame = 0; frame <= motion.frames; frame++) {
    const animated = worldMatrices(source, poseAt(source, motion, frame)), srcQ = rotations(animated)
    const mapped: { q: Quaternion; world: Matrix4 }[] = []
    const root = { q: new Quaternion(), world: new Matrix4() }
    function solve(i: number): typeof root {
      if (mapped[i]) return mapped[i]
      const b = target[i], j = map[i]
      const parent = b.parent < 0 ? root : solve(b.parent)
      if (j < 0) return mapped[i] = {
        q: parent.q.clone().multiply(quat(b.rotation)), world: parent.world.clone().multiply(matrix(b)),
      }
      const q = srcQ[j].clone().multiply(sourceRest[j].clone().invert()).multiply(targetRest[i])
      const local = parent.q.clone().invert().multiply(q)
      const k: Key = { ...origin(), frame, rotation: quat(b.rotation).invert().multiply(local).normalize().toArray() }
      if (translates[i]) {
        // Translate in world space, then undo the *animated target* parent. This
        // handles a rotated/scaled root above the hips without applying it twice.
        const shift = new Vector3().setFromMatrixPosition(animated[j]).sub(new Vector3().setFromMatrixPosition(from[j]))
        const position = new Vector3().setFromMatrixPosition(to[i]).addScaledVector(shift, ratio)
        k.position = position.applyMatrix4(parent.world.clone().invert()).sub(vec(b.position)).toArray()
      }
      ;(tracks[i] ??= []).push(k)
      return mapped[i] = { q, world: parent.world.clone().multiply(matrix(applyDelta(b, k))) }
    }
    target.forEach((_, i) => solve(i))
  }
  return { name: motion.name, frames: motion.frames, tracks, poseMode: true }
}

export function isHoldClip(name: string) {
  return /^(Aim|Shoot|Reload)(?:_\d+)?$/i.test(name)
}
export function holdCurve(name: string, t: number) {
  const action = name.toLowerCase().replace(/_\d+$/, '')
  const pulses = [0, 1, .4, .15, .08, 0, 0], i = Math.min(5, Math.floor(6 * t))
  return {
    sway: action === 'aim' ? Math.sin(2 * Math.PI * t) : 0,
    pulse: action === 'shoot' ? pulses[i] + (pulses[i+1] - pulses[i]) * (6*t - i) : 0,
    fold: action === 'reload' ? Math.sin(Math.PI * t) : 0,
  }
}

// Fit newly generated studio clips to the destination rig. An explicit refit
// also samples all existing key times so the user's timing, authored offsets
// and scales survive; the other tracks are shared unchanged.
export function fitStudioHold(bones: Joint[], height: number, clip: Motion, prop?: HeldProp) {
  if (!isHoldClip(clip.name)) return clip
  const frames = new Set(Array.from({ length: 7 }, (_,i) => Math.round(i * clip.frames / 6)))
  if (prop) {
    for (const id of Object.keys(clip.tracks)) for (const key of resolvedKeys(clip, +id)) frames.add(key.frame)
    for (const key of clip.propKeys ?? []) frames.add(key.frame)
  }
  if (frames.size * bones.length > MAX_SAMPLES) throw new Error('Too many samples. Fit individual poses with Key hold pose instead.')
  const tracks: Motion['tracks'] = {}
  for (const frame of [...frames].sort((a,b) => a - b)) {
    const options = { ...holdCurve(clip.name, frame / clip.frames), prop: prop && { ...prop, grip: gripAt(prop, clip, frame) } }
    const edits = holdPose(bones, poseAt(bones, clip, frame), height, options)
    if (!edits.size) return clip
    for (const [id, value] of edits) (tracks[id] ??= []).push({ ...delta(bones[id], value), frame })
  }
  const reset = restoreTracks(clip, Object.keys(tracks).map(Number))
  return { ...reset, tracks: { ...reset.tracks, ...tracks } }
}

// Original pose curves for the demo and proportion-based A/T template. Each is
// stored as ordinary editable keys rather than an opaque procedural controller.
export function motionLibrary(bones: Joint[], height: number): Motion[] {
  const list: Motion[] = []
  let clip: Motion
  function start(name: string, frames: number) {
    clip = { name, frames, tracks: {}, poseMode: true }
    list.push(clip)
  }
  function key(name: string, at: number, angles: Point, y = 0, z = 0) {
    const i = bones.findIndex(b => b.name === name)
    if (i < 0) return
    const k: Key = { ...origin(), frame: Math.round(at * clip.frames), rotation: rotation(angles), position: [0, y * height, z * height] }
    ;(clip.tracks[i] ??= []).push(k)
  }
  const sides = [['L', 1], ['R', -1]] as const
  const armAngle = (side: string) => {
    const lower = bones.find(b => b.name === 'Forearm_' + side)
    return lower ? Math.atan2(Math.abs(lower.position[0]), -lower.position[1]) * 180 / Math.PI : 35
  }
  start('Idle', 72)
  for (const [i, n] of [0, .65, 1, .28, 0].entries()) {
    const t = i / 4
    key('Hips', t, [0, 1.4 * n, 0], n * .005)
    key('Chest', t, [-3 * n, 0, .6 * n])
    for (const [s, sign] of sides) key(`UpperArm_${s}`, t, [-2 * n, 0, sign * n * 2])
  }
  for (const [i, n] of [0, 1, .45, 0].entries()) key('Spine', i / 3, [2 * n, -n * 2, 0])
  for (const [i, n] of [0, .3, 1, -.4, .1, 0].entries()) key('Head', i / 5, [1.8 * n, 7 * n, -1.2 * n])
  for (const fast of [false, true]) {
    start(fast ? 'Run' : 'Walk', fast ? 18 : 32)
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, phase = 2 * Math.PI * t, c = Math.cos(phase), a = Math.sin(phase)
      key('Hips', t, [0, -7 * c, a * 2], fast ? .018 * Math.cos(phase * 2) - .015 : -.014 * c * c)
      key('Spine', t, [fast ? 16 : 4, 13 * c, -a * 2])
      key('Head', t, [fast ? -12 : -3, -6 * c, 0])
      for (const [s, sign] of sides) {
        const step = c * sign, lift = Math.max(0, -a * sign), bend = (fast ? 84 : 46) * lift + 5
        const swing = -(fast ? 42 : 26) * step - 5 - lift * 12
        key(`Thigh_${s}`, t, [swing, 0, -sign * 2])
        key(`Shin_${s}`, t, [bend, 0, 0])
        key(`Foot_${s}`, t, [-swing - bend + lift * 14, 0, 0])
        key(`UpperArm_${s}`, t, [(fast ? 45 : 23) * step + 12, 0, -sign * (armAngle(s) - 12)])
        key(`Forearm_${s}`, t, [fast ? -68 : -23 - lift * 13, 0, -sign * 5])
      }
    }
  }
  for (const name of ['Jump', 'Crouch', 'Aim', 'Shoot', 'Reload', 'Death']) {
    start(name, name === 'Shoot' ? 12 : name === 'Death' ? 42 : 36)
    const action = isHoldClip(name)
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, jump = name === 'Jump', fall = name === 'Death'
      const squat = name === 'Crouch' ? [0, .45, 1, 1, 1, .45, 0][i] : jump ? [0, .62, .2, .4, .2, .62, 0][i] : 0
      const air = jump ? [0, 0, .20, .27, .20, 0, 0][i] : 0
      const drop = fall ? Math.pow(Math.min(1, t * 1.35), 1.7) : 0
      const { pulse, fold, sway } = holdCurve(name, t)
      key('Hips', t, [-drop * 88, 0, -drop * 5], air - squat * .142 - drop * .42 + .003 * sway, -.075 * squat - drop * .23)
      key('Spine', t, [squat * 29 - pulse * 5 + fold * 13 + 1.5 * sway, action ? -5 + 2 * sway : 0, 0])
      key('Head', t, [-squat * 22 + fold * 24 - drop * 9, action ? 5 : 0, 0])
      for (const [s, sign] of sides) {
        key(`Thigh_${s}`, t, [-58 * squat - drop * 7 + air * sign * 65, 0, sign * squat * 7])
        key(`Shin_${s}`, t, [96 * squat + drop * 9, 0, 0])
        key(`Foot_${s}`, t, [-38 * squat + air * 48 + drop * 20, 0, 0])
        if (action) continue
        key(`UpperArm_${s}`, t, [-squat * 42 - air * 320, 0, -sign * (armAngle(s) - 11 - drop * 31)])
        key(`Forearm_${s}`, t, [-12 - squat * 19, 0, -sign * 7])
      }
    }
  }
  return list.map(c => fitStudioHold(bones, height, c))
}
