import {
  DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, RedFormat, ShaderMaterial, Vector2, WebGLRenderTarget,
} from 'three'
import type { Camera, Scene, WebGLRenderer } from 'three'

export const propLayer = 1

// A single mask for all rigid parts gives an outline of the actual silhouette,
// including holes and hard edges. Never recolor the asset's materials: they
// may also be used by the character, undo history and export scene.
export function propHighlight() {
  const mask = new WebGLRenderTarget(1, 1, { format: RedFormat, depthBuffer: false, samples: 4 })
  const white = new MeshBasicMaterial({ side: DoubleSide, depthTest: false, toneMapped: false })
  const pixel = new Vector2()
  const material = new ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { mask: { value: mask.texture }, pixel: { value: pixel } },
    vertexShader: `varying vec2 at;
      void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `varying vec2 at;
      uniform sampler2D mask;
      uniform vec2 pixel;
      void main() {
        float here = texture2D(mask, at).r;
        float low = here, high = here;
        for (int i = 0; i < 8; i++) {
          float a = float(i) * .78539816;
          float neighbor = texture2D(mask, at + pixel * vec2(cos(a), sin(a))).r;
          low = min(low, neighbor);
          high = max(high, neighbor);
        }
        if (high == 0.) discard;
        // A dark outer keyline reads on pale meshes; a bright inner edge
        // reads on dark ones. Keep texture and lighting visible underneath.
        float edge = high - low;
        vec3 line = mix(vec3(.17,.08,.02), vec3(1.,.88,.28), here);
        gl_FragColor = vec4(mix(vec3(1.,.53,.05), line, edge), max(here * .38, edge));
      }`,
  })
  const quad = new Mesh(new PlaneGeometry(2, 2), material)
  quad.frustumCulled = false
  quad.renderOrder = 1 // Above regular geometry, below the transform gizmo.
  function prepare(renderer: WebGLRenderer, camera: Camera, root?: Scene) {
    quad.visible = !!root
    if (!root) return
    const { width, height } = renderer.domElement
    mask.setSize(width, height)
    const radius = 1.7 * renderer.getPixelRatio()
    pixel.set(radius / width, radius / height)
    const layers = camera.layers.mask, override = root.overrideMaterial
    try {
      camera.layers.set(propLayer); root.overrideMaterial = white
      renderer.setRenderTarget(mask); renderer.render(root, camera)
    } finally {
      renderer.setRenderTarget(null); root.overrideMaterial = override; camera.layers.mask = layers
    }
  }
  function dispose() { quad.geometry.dispose(); material.dispose(); white.dispose(); mask.dispose() }
  return { quad, prepare, dispose }
}
