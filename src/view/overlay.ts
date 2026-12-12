import { Vector3 } from 'three'
import type { Camera } from 'three'
import type { Joint, Landmarks } from '../studio/rig'
import { chainRoot } from '../studio/chainPose'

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
function string(ctx: CanvasRenderingContext2D, a: XY, b: XY, active: boolean, width: number, dashed = false) {
  if (dashed) ctx.setLineDash([3, 4])
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y)
  ctx.lineWidth = width + 1.5; ctx.strokeStyle = '#0b1d2bbb'; ctx.stroke()
  ctx.lineWidth = width; ctx.strokeStyle = active ? '#ffab5a' : '#79f5df'; ctx.stroke()
  if (dashed) ctx.setLineDash([])
}

export function drawPropLink(ctx: CanvasRenderingContext2D, pin: XY, end: XY | undefined, active: boolean, picking: boolean, snapped: boolean) {
  ctx.save(); ctx.lineCap = 'round'
  if (end) {
    string(ctx, pin, end, active, picking || active ? 1.8 : 1.35, !snapped)
    if (snapped) dot(ctx, end, 5.8, 'transparent', active ? '#ffab5a' : '#79f5df', 1.2)
  }
  if (picking) {
    dot(ctx, pin, 10, '#22130988', '#28190d', 3.5)
    dot(ctx, pin, 10, 'transparent', '#fff3d6', 1.8)
  }
  dot(ctx, pin, picking ? 5.8 : active ? 4 : 3.2, active ? '#ff9e4a' : '#a1fff1', '#122437', 1.4)
  ctx.restore()
}

export function drawBones(ctx: CanvasRenderingContext2D, points: ReturnType<typeof projectToCanvas>[], bones: Joint[], selected: number, hover: number, labels: boolean, pins?: Landmarks, preview = Infinity) {
  ctx.lineJoin = 'round'; ctx.lineCap = 'round'
  const group = bones[selected]?.chain?.group, opacity = ctx.globalAlpha
  const alpha = (i: number) => {
    const fade = preview !== Infinity ? i < preview : group !== undefined && bones[i].chain?.group !== group
    return fade && i !== hover ? opacity * .35 : opacity
  }
  for (let i = 0; i < bones.length; i++) {
    const a = points[bones[i].parent], b = points[i]
    if (!a?.visible || !b.visible) continue
    ctx.globalAlpha = alpha(i)
    const active = selected === i || i >= preview
    // Secondary rigs read as strands, not wedges. Keep the centerline on
    // the actual link so selection and the visible guide agree at any zoom.
    if (bones[i].chain) {
      const anchor = chainRoot(bones, i)
      const width = anchor ? 1 : selected === i || hover === i ? 2 : 1.35
      string(ctx, a, b, active || hover === i, width, anchor)
      continue
    }
    const d = distance(a, b)
    if (d < 7) continue
    const x = (b.x - a.x) / d, y = (b.y - a.y) / d
    const w = Math.min(5, d * .096), l = d * .23
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(a.x + x*l - y*w,a.y + y*l + x*w)
    ctx.lineTo(b.x,b.y); ctx.lineTo(a.x + x*l + y*w,a.y + y*l - x*w); ctx.closePath()
    ctx.lineWidth = 3.6; ctx.strokeStyle = '#0b203083'; ctx.stroke()
    ctx.lineWidth = 1.35; ctx.strokeStyle = active ? '#ffad58' : '#8fddff'; ctx.stroke()
    ctx.fillStyle = active ? '#ff8623ce' : '#46b8fa90'; ctx.fill()
  }
  for (const [i, pt] of points.entries()) {
    if (!pt.visible) continue
    ctx.globalAlpha = alpha(i)
    const active = i === selected || pins?.has(i), hot = i === hover
    if (bones[i].chain) {
      // Small knots keep dense chains readable. The pointer hit radius is
      // intentionally unchanged; only the active/hovered handle grows.
      const anchor = chainRoot(bones, i)
      const color = active ? '#ff913f' : hot || i >= preview ? '#ffc27e' : '#a1fff1'
      if (active || hot) dot(ctx, pt, 7.5, '#ff93462b', '#ff9346', 1.35)
      if (anchor && !active && !hot) dot(ctx, pt, 3.3, '#13242e', color, 1.4)
      else dot(ctx, pt, active || hot ? 4 : 2.45, color, active ? '#50250e' : '#0c3142', 1.2)
    } else {
      if (active || hot) dot(ctx, pt, 10.5, '#ff934640', '#ff9346', 1.7)
      dot(ctx, pt, active ? 5.4 : hot ? 5 : 4.3, active ? '#ff913f' : '#b7eaff', active ? '#50250e' : '#163048', 1.7)
    }
    if (labels || hot) {
      ctx.font = '500 11px "Inter Variable", sans-serif';ctx.textAlign = 'left';ctx.textBaseline = 'middle'
      const name = bones[i].name, w = ctx.measureText(name).width
      ctx.fillStyle = '#10141cec';ctx.beginPath();ctx.roundRect(pt.x + 13, pt.y - 10, w + 14, 20, 4);ctx.fill()
      ctx.fillStyle = active ? '#ffa260' : '#e3eef5';ctx.fillText(name, pt.x + 20, pt.y + 1)
    }
  }
}

// Bracket the projected corners of the prop's local box, not the joint it
// follows. This remains visible through a hand or a foreground mesh.
export function drawProp(ctx: CanvasRenderingContext2D, corners: XY[], selected: boolean) {
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y)
  const x0 = Math.min(...xs) - 5, x1 = Math.max(...xs) + 5
  const y0 = Math.min(...ys) - 5, y1 = Math.max(...ys) + 5
  const arm = Math.min(12, (x1 - x0) / 3, (y1 - y0) / 3)
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath()
  for (const x of [x0, x1]) for (const y of [y0, y1]) {
    ctx.moveTo(x + (x === x0 ? arm : -arm), y); ctx.lineTo(x, y); ctx.lineTo(x, y + (y === y0 ? arm : -arm))
  }
  ctx.strokeStyle = '#18191fb0'; ctx.lineWidth = 4; ctx.stroke()
  ctx.strokeStyle = selected ? '#ff9b52' : '#ffdabf'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore()
}
