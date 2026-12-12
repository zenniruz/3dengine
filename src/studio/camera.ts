import { CylinderGeometry, MeshStandardMaterial } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { Part, Point } from './rig'

/** A small instant camera to try the grip without needing an asset file. */
export function demoCamera(): Part[] {
  const parts: Part[] = []
  const enamel = new MeshStandardMaterial({ color: 0xffa020, roughness: .34 })
  const rubber = new MeshStandardMaterial({ color: 0x162130, roughness: .66 })
  const metal = new MeshStandardMaterial({ color: 0xd8dfdf, metalness: .32, roughness: .32 })
  const glass = new MeshStandardMaterial({ color: 0x05476a, roughness: .16, emissive: 0x06334c })
  const light = new MeshStandardMaterial({ color: 0x90fcff, emissive: 0x20caff })
  function box(material: MeshStandardMaterial, position: Point, size: Point) {
    const geometry = new RoundedBoxGeometry(...size, 2, .04).translate(...position)
    parts.push({ name: `Case_${parts.length}`, material, geometry })
  }
  function lens(material: MeshStandardMaterial, radius: number, depth: number, z: number) {
    const geometry = new CylinderGeometry(radius, radius, depth, 40).rotateX(Math.PI / 2).translate(0, -.025, z)
    parts.push({ name: `Lens_${parts.length}`, material, geometry })
  }
  box(enamel, [0, 0, 0], [1, .59, .36])
  for (const side of [-1, 1]) box(rubber, [side * .428, -.039, .01], [.154, .465, .38])
  box(rubber, [0, .313, 0], [.36, .105, .29])
  box(metal, [0, .315, .106], [.265, .068, .115])
  box(rubber, [-.334, .196, .18], [.15, .113, .04])
  box(light, [-.334, .196, .195], [.098, .065, .03])
  box(metal, [.341, .299, 0], [.129, .06, .125])
  box(rubber, [0, 0, -.186], [.61, .434, .046])
  box(glass, [0, 0, -.205], [.555, .38, .024])
  lens(rubber, .255, .09, .221)
  lens(metal, .232, .06, .28)
  lens(rubber, .211, .14, .35)
  lens(light, .172, .022, .42)
  lens(rubber, .148, .028, .43)
  lens(glass, .105, .02, .44)
  box(light, [-.032, .014, .45], [.048, .031, .01])
  return parts
}
