import { Vector3 } from 'three'
import { bounds } from './rig'
import { segments } from './skin'
import type { Joint, Part, Skin } from './rig'
import type { Topology } from './skin'
import type { Work } from './skin.worker'

export function analyze(parts: Part[]) { return run<Topology>(parts) }
export function autoWeights(parts: Part[], bones: Joint[], previous?: Skin[]) {
  return run<Skin[]>(parts, bones, previous)
}
function run<T>(parts: Part[], bones?: Joint[], previous?: Skin[]): Promise<T> {
  const surfaces = parts.map(({ geometry }) => {
    const position = geometry.attributes.position
    const points = new Float32Array(position.count * 3)
    for (let i = 0; i < position.count; i++) {
      points[i * 3] = position.getX(i); points[i * 3 + 1] = position.getY(i); points[i * 3 + 2] = position.getZ(i)
    }
    return { points, indices: !bones && geometry.index ? new Uint32Array(geometry.index.array) : undefined }
  })
  const size = bounds(parts).getSize(new Vector3())
  const message: Work = { surfaces, segments: bones && segments(bones), height: size.y || size.length(), previous }
  const worker = new Worker(new URL('./skin.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<T>((resolve, reject) => {
    worker.onmessage = ({ data }) => resolve(data)
    worker.onerror = () => reject(new Error('Mesh processing failed. Try a smaller mesh.'))
    worker.postMessage(message, surfaces.map(s => s.points.buffer))
  }).finally(() => worker.terminate())
}
