import { Vector3 } from 'three'
import type { Camera } from 'three'
import type { Joint, Landmarks } from '../studio/rig'

export type XY = { x: number; y: number }
export type ViewName = 'Perspective' | 'Front' | 'Back' | 'Right' | 'Left' | 'Top' | 'Bottom'
export const directions: Record<ViewName, [number, number, number]> = {
  Perspective: [.276, .117, 1], Front: [0,0,1], Back: [0,0,-1], Right: [1,0,0], Left: [-1,0,0], Top: [0,1,0], Bottom: [0,-1,0],
}
const axisData = [
  ['Left', 'Right', '#ed666a', 'X'], ['Bottom', 'Top', '#81d58b', 'Y'], ['Back', 'Front', '#619efa', 'Z'],
] as const
export function distance(a: XY, b: XY) { return Math.hypot(a.x - b.x, a.y - b.y) }
export function projectToCanvas(point: Vector3, camera: Camera, width: number, height: number) {
  const v = point.clone().project(camera)
  return { x: (v.x + 1) * width / 2, y: (1 - v.y) * height / 2, visible: Math.abs(v.z) <= 1 }
}
function dot(ctx: CanvasRenderingContext2D, at: XY, radius: number, fill: string, stroke: string, line = 1.4) {
  ctx.fillStyle = fill; ctx.strokeStyle = stroke; ctx.lineWidth = line
  ctx.beginPath(); ctx.arc(at.x, at.y, radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
}
export function drawAxes(ctx: CanvasRenderingContext2D, camera: Camera, width: number) {
  const center = { x: width - 57, y: 60 }, inverse = camera.quaternion.clone().invert()
  const axes = axisData.flatMap(([neg, pos, color, label]) => [neg, pos].map((name, i) => {
    const d = new Vector3(...directions[name]).applyQuaternion(inverse)
    return { name, x: center.x + d.x * 32, y: center.y - d.y * 32, z: d.z, color, label: i ? label : '' }
  })).sort((a, b) => a.z - b.z)
  ctx.font = 'bold 10px "Inter Variable", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  for (const axis of axes) {
    ctx.beginPath(); ctx.moveTo(center.x, center.y); ctx.lineTo(axis.x, axis.y)
    ctx.strokeStyle = axis.color + (axis.label ? 'ff' : '7c'); ctx.lineWidth = 1.6; ctx.stroke()
    dot(ctx, axis, axis.label ? 9 : 4, axis.label ? axis.color : '#30343d', axis.color)
    ctx.fillStyle = '#161e2b'; ctx.fillText(axis.label, axis.x, axis.y + .7)
  }
  return axes.reverse()
}
export function drawBones(ctx: CanvasRenderingContext2D, points: ReturnType<typeof projectToCanvas>[], bones: Joint[], selected: number, hover: number, labels: boolean, pins?: Landmarks) {
  ctx.lineJoin = 'round'; ctx.lineCap = 'round'
  for (let i = 0; i < bones.length; i++) {
    const a = points[bones[i].parent], b = points[i]
    if (!a?.visible || !b.visible) continue
    const d = distance(a, b)
    if (d < 7) continue
    const x = (b.x - a.x) / d, y = (b.y - a.y) / d
    const w = Math.min(5, d * .096), l = d * .23
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(a.x + x*l - y*w,a.y + y*l + x*w)
    ctx.lineTo(b.x,b.y); ctx.lineTo(a.x + x*l + y*w,a.y + y*l - x*w); ctx.closePath()
    ctx.lineWidth = 3.6; ctx.strokeStyle = '#0b203083'; ctx.stroke()
    const active = selected === i
    ctx.lineWidth = 1.35; ctx.strokeStyle = active ? '#ffad58' : '#8fddff'; ctx.stroke()
    ctx.fillStyle = active ? '#ff8623ce' : '#46b8fa90'; ctx.fill()
  }
  for (const [i, pt] of points.entries()) {
    if (!pt.visible) continue
    const active = i === selected || pins?.has(i), hot = i === hover
    if (active || hot) dot(ctx, pt, 10.5, '#ff934640', '#ff9346', 1.7)
    dot(ctx, pt, active ? 5.4 : hot ? 5 : 4.3, active ? '#ff913f' : '#b7eaff', active ? '#50250e' : '#163048', 1.7)
    if (labels || hot) {
      ctx.font = '500 11px "Inter Variable", sans-serif';ctx.textAlign = 'left';ctx.textBaseline = 'middle'
      const name = bones[i].name, w = ctx.measureText(name).width
      ctx.fillStyle = '#10141cec';ctx.beginPath();ctx.roundRect(pt.x + 13, pt.y - 10, w + 14, 20, 4);ctx.fill()
      ctx.fillStyle = active ? '#ffa260' : '#e3eef5';ctx.fillText(name, pt.x + 20, pt.y + 1)
    }
  }
}
