import {
  Color, DirectionalLight, Group, HemisphereLight, Mesh, PlaneGeometry,
  ShaderMaterial, ShadowMaterial,
} from 'three'

// Everything on the stage is in studio units. A single scale factor adapts
// the lighting, shadow frustum and grid to arbitrary imported unit conventions.
export function stage() {
  const group = new Group()
  const ambient = new HemisphereLight(0xf5f7ff, 0xa2a9b8, 1.48)
  const key = new DirectionalLight(0xfff6e6, 2.33)
  key.position.set(2.6, 4.8, 2.2)
  key.castShadow = true
  Object.assign(key.shadow.camera, { left: -1.8, right: 1.8, top: 1.8, bottom: -1.8, near: .05, far: 12 })
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.mapSize.setScalar(1024); key.shadow.bias = -.00025; key.shadow.normalBias = .009
  key.shadow.radius = 4
  const rim = new DirectionalLight(0xc8e3ff, 2.6); rim.position.set(-2, 3, -2.5)
  const fill = new DirectionalLight(0xe0ecff, 1.05); fill.position.set(-2.6, 1.5, 2)
  group.add(ambient, key, key.target, rim, fill, rim.target, fill.target)
  const plane = new PlaneGeometry(48, 48)
  const grid = new Mesh(plane, new ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `varying vec2 p;
      void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `varying vec2 p;
      float gridLine(float unit) {
        vec2 cell = p / unit;
        vec2 d = abs(fract(cell - 0.5) - 0.5) / fwidth(cell);
        return 1.0 - min(min(d.x,d.y),1.0);
      }
      void main(){
        float fade = (1.0-smoothstep(1.0, 9.5, length(p)));
        float major = gridLine(1.0);
        float strength = max(gridLine(.20)*.15, major*.245);
        vec2 axes = 1.0-smoothstep(vec2(.1),vec2(1.3),abs(p)/fwidth(p));
        vec3 color = vec3(.59,.65,.74);
        color = mix(color,vec3(.41,.6,1.),axes.x);
        color = mix(color,vec3(1.,.36,.25),axes.y);
        gl_FragColor = vec4(color,fade*max(strength,.45*max(axes.x,axes.y)));
      }`,
  }))
  const shadow = new Mesh(plane, new ShadowMaterial({ color: new Color(0x030609), opacity: .32, depthWrite: false }))
  shadow.receiveShadow = true
  const contact = new Mesh(plane, new ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: grid.material.vertexShader,
    fragmentShader: `varying vec2 p;
      void main(){vec2 d=p*vec2(1.1,2.0);gl_FragColor = vec4(.008,.013,.023,.6*exp(-5.0*dot(d,d)));}`,
  }))
  for (const [i, object] of [grid, contact, shadow].entries()) {
    object.rotation.x = -Math.PI / 2; object.position.y = -.004; object.renderOrder = i - 5; group.add(object)
  }
  return { group, key, grid, shadow, contact, dispose: () => {
    plane.dispose(); grid.material.dispose(); shadow.material.dispose(); contact.material.dispose(); key.shadow.dispose()
  } }
}
