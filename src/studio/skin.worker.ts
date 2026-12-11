import { bind, topology } from './skin'
import type { Segment, Surface } from './skin'
import type { Skin } from './rig'

export type Work = { surfaces: Surface[]; height: number; segments?: Segment[]; previous?: Skin[] }
self.onmessage = ({ data }: MessageEvent<Work>) => {
  const { surfaces, height, segments, previous } = data
  if (!segments) {
    self.postMessage(topology(surfaces, height * 1e-6))
    return
  }
  const result = surfaces.map((s, i) => bind(s.points, segments, height, previous?.[i]))
  self.postMessage(result, { transfer: result.flatMap(s => [s.weights.buffer, s.joints.buffer, s.painted.buffer]) })
}
