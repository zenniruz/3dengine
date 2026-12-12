import {
  BufferGeometry, Color, CylinderGeometry, Euler, Float32BufferAttribute, Matrix4,
  MeshStandardMaterial, Quaternion, SphereGeometry, Vector3,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { emptySkin, origin, vec } from './rig'
import type { Joint, Point, Project } from './rig'
import { motionLibrary } from './motion'
import { characterHeight } from './grip'

// Atlas is built in bind space. Every plate belongs to an actual editable joint;
// merging here keeps the hundreds of small mechanical details to two draw calls.
const ivory = 0xe9eceb, porcelain = 0xf7f8f3, silver = 0xabb4bf, steel = 0x515c69
const graphite = 0x222a34, dark = 0x121924, rubber = 0x303944, black = 0x080e18
const orange = 0xff6213, ember = 0xd43d06, light = 0x78edff
const pi = Math.PI
const O: Point = [0, 0, 0]

type Ring = [number, number, number, number?, number?] // y, width, depth, z and x offsets
function hull(rings: Ring[], power: number) {
  const pos: number[] = [], ix: number[] = []
  const round = (n: number) => Math.sign(n) * Math.abs(n) ** power
  const steps = 20
  for (const [y, w, d, z = 0, x = 0] of rings) {
    for (let i = 0; i < steps; i++) {
      const a = i * 2 * pi / steps
      pos.push(x + w * .5 * round(Math.sin(a)), y, z + d * .5 * round(Math.cos(a)))
    }
  }
  const top = steps * (rings.length - 1)
  for (let j = 0; j < top; j += steps) {
    for (let i = 0; i < steps; i++) {
      const a = j + i, b = j + (i + 1) % steps
      ix.push(a, b, a + steps, b, b + steps, a + steps)
    }
  }
  for (let i = 1; i < steps - 1; i++) ix.push(0, i + 1, i, top, top + i, top + i + 1)
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals()
  return g
}
function batch() {
  return { positions: [] as number[], normals: [] as number[], colors: [] as number[], indices: [] as number[], ids: [] as number[] }
}
export function atlas(): Project {
  const batches = [batch(), batch()]
  const bones: Joint[] = [], points: Vector3[] = []
  function joint(name: string, parent: number, x: number, y: number, z = 0) {
    points.push(new Vector3(x, y, z))
    bones.push({ name, parent, ...origin(), position: new Vector3(x, y, z).sub(points[parent] ?? new Vector3()).toArray() })
    return points.length - 1
  }
  const hips = joint('Hips', -1, 0, 1.005), spine = joint('Spine', hips, 0, 1.175)
  const chest = joint('Chest', spine, 0, 1.402), neck = joint('Neck', chest, 0, 1.633), head = joint('Head', neck, 0, 1.755, .018)
  const sides = [['L', 1], ['R', -1]] as const
  const arms = sides.map(([s, k]) => {
    const shoulder = joint('Shoulder_' + s, chest, k * .145, 1.53)
    const arm = joint('UpperArm_' + s, shoulder, k * .348, 1.52)
    const elbow = joint('Forearm_' + s, arm, k * .562, 1.233, -.018)
    const hand = joint('Hand_' + s, elbow, k * .80, .974, .033)
    return { k, shoulder, arm, elbow, hand }
  })
  const legs = sides.map(([s, k]) => {
    const thigh = joint('Thigh_' + s, hips, k * .144, .957)
    const shin = joint('Shin_' + s, thigh, k * .186, .56, .043)
    const foot = joint('Foot_' + s, shin, k * .22, .157)
    const toe = joint('Toe_' + s, foot, k * .22, .066, .162)
    return { k, thigh, shin, foot, toe }
  })
  let current = 0
  const frame = new Matrix4()
  function at(id: number, end?: number) {
    current = id
    const q = new Quaternion()
    if (end !== undefined) q.setFromUnitVectors(new Vector3(0, -1, 0), points[end].clone().sub(points[id]).normalize())
    frame.compose(points[id], q, new Vector3(1, 1, 1))
  }
  function add(g: BufferGeometry, color: number, p: Point = O, angles: Point = O, scale: Point = [1, 1, 1]) {
    const a = batches[color === light ? 1 : 0], c = new Color(color)
    const local = new Matrix4().compose(vec(p), new Quaternion().setFromEuler(new Euler(...angles)), vec(scale))
    g.applyMatrix4(local.premultiply(frame))
    const first = a.ids.length
    const { position, normal } = g.attributes
    for (let i = 0; i < position.count; i++) {
      a.positions.push(position.getX(i), position.getY(i), position.getZ(i))
      a.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      a.colors.push(c.r, c.g, c.b); a.ids.push(current)
    }
    for (let i = 0; i < (g.index?.count ?? position.count); i++) a.indices.push(first + (g.index?.getX(i) ?? i))
    g.dispose()
  }
  function box(color: number, pos: Point, size: Point, r = .006, angles: Point = O) {
    add(new RoundedBoxGeometry(...size, 1, r), color, pos, angles)
  }
  function ball(color: number, pos: Point, size: Point) {
    add(new SphereGeometry(1, 16, 10), color, pos, O, size)
  }
  function ring(color: number, pos: Point, r: number, len: number, axis: 'x' | 'y' | 'z' = 'y', bottom = r) {
    add(new CylinderGeometry(r, bottom, len, 20), color, pos, axis === 'x' ? [0, 0, pi / 2] : axis === 'z' ? [pi / 2, 0, 0] : O)
  }
  const shell = (color: number, rows: Ring[], curve = .63) => add(hull(rows, curve), color)
  function hub(pos: Point, sign: number, radius: number) {
    const [x, y, z] = pos
    ring(black, pos, radius, .024, 'x')
    ring(steel, [x + .013 * sign, y, z], radius * .81, .012, 'x')
    ring(dark, [x + .021 * sign, y, z], radius * .60, .006, 'x')
    ring(orange, [x + .026 * sign, y, z], radius * .32, .006, 'x')
  }

  // Ribbed waist, pelvic fairings, split chest and a small power core.
  at(hips)
  shell(graphite, [[-.126,.232,.2],[-.106,.335,.238],[.005,.432,.297],[.08,.38,.263]], .58)
  shell(ivory, [[-.124,.16,.125,.069],[-.088,.228,.18,.071],[-.01,.321,.196,.06],[.033,.307,.18,.06]], .5)
  shell(steel, [[.025,.393,.278],[.032,.409,.297],[.07,.409,.294],[.077,.382,.27]], .51)
  box(graphite,[0,.044,.153],[.14,.065,.032],.012)
  box(orange,[0,.047,.172],[.094,.035,.016])
  for (const [, s] of sides) {
    box(ivory,[s*.194,-.015,0],[.094,.161,.248],.026,[0,0,s*.19])
    box(steel,[s*.166,-.04,.113],[.051,.095,.027],.009,[0,0,-s*.25])
  }
  at(spine)
  shell(dark,[[-.114,.286,.245],[.05,.334,.27],[.18,.421,.284]])
  for(let i=0;i<4;i++) {
    const y = -.082 + .046*i
    shell(i===2?steel:rubber,[[y,.305+i*.017,.256],[y+.012,.319+i*.017,.264],[y+.035,.306+i*.017,.258]],.74)
    box(graphite,[0,y+.017,.127],[.12,.027,.027],.006)
  }
  for (const [,s] of sides) {
    box(silver,[s*.161,.004,.072],[.07,.16,.105],.02,[.05,s*.46,-s*.14])
    box(orange,[s*.148,.031,.124],[.024,.105,.021],.004,[0,s*.46,-s*.14])
  }
  at(chest)
  shell(graphite,[[-.172,.369,.27],[-.08,.461,.316],[.095,.563,.293],[.158,.424,.27],[.18,.32,.249]])
  shell(silver,[[-.166,.355,.215,.045],[-.143,.416,.243,.045],[-.095,.456,.247,.046],[-.09,.441,.238,.046]])
  shell(ivory,[[-.11,.427,.211,.064],[-.077,.473,.257,.051],[.024,.551,.292,.032],[.135,.496,.283,.021],[.172,.376,.23,.013]],.62)
  for (const [,s] of sides) {
    box(rubber,[s*.141,.052,.136],[.249,.209,.106],.039,[-.12,s*.13,s*.165])
    box(porcelain,[s*.147,.067,.152],[.254,.192,.094],.039,[-.12,s*.13,s*.165])
    box(orange,[s*.232,.087,.192],[.036,.106,.009],.004,[-.12,s*.2,s*.165])
    for(let j=0;j<3;j++) box(graphite,[s*(.112+.022*j),-.005+j*.003,.202-j*.002],[.012,.038,.006],.002,[-.12,s*.13,-s*.34])
    box(steel,[s*.243,-.067,.047],[.073,.117,.177],.023,[0,0,-s*.32])
    box(graphite,[s*.161,.055,-.157],[.155,.265,.114],.023,[-.04,0,-s*.052])
    box(orange,[s*.159,.10,-.213],[.11,.12,.034],.01)
  }
  box(graphite,[0,.033,.193],[.113,.133,.038],.017,[-.116,0,0])
  ring(steel,[0,.04,.214],.042,.012,'z'); ring(black,[0,.04,.221],.035,.012,'z')
  ring(light,[0,.04,.228],.022,.004,'z')
  for(let i=0;i<3;i++) box(graphite,[0,-.063-i*.017,.184],[.117-i*.014,.009,.005],.002)
  ring(dark,[0,.173,0],.165,.04); ring(silver,[0,.184,0],.148,.028)
  at(neck)
  ring(black,O,.102,.166)
  for(let j=0;j<4;j++) ring(j===2?orange:steel,[0,-.038+.029*j,0],.111,.014)
  // Helmet: dark wrap-around face shield with a high-contrast optical strip.
  at(head)
  shell(graphite,[[-.059,.143,.22,.029],[-.043,.221,.272,.016],[.047,.31,.314],[.166,.305,.301],[.218,.223,.245],[.239,.108,.165]],.79)
  shell(ivory,[[.061,.314,.277,-.024],[.126,.341,.335,-.005],[.176,.323,.317,-.001],[.221,.263,.265,-.003],[.245,.162,.19,-.013],[.249,.1,.139,-.014]],.73)
  shell(black,[[-.008,.194,.109,.118],[.029,.273,.151,.10],[.086,.31,.17,.095],[.149,.323,.184,.08],[.158,.312,.17,.078]],.56)
  shell(dark,[[.039,.257,.063,.144],[.068,.287,.074,.142],[.114,.303,.078,.143],[.138,.285,.075,.14]],.61)
  box(black,[0,.09,.181],[.239,.047,.016],.006)
  box(light,[0,.09,.192],[.177,.014,.005],.002)
  shell(silver,[[-.074,.11,.083,.098],[-.046,.171,.098,.1],[-.017,.208,.11,.098],[.007,.163,.088,.103]],.45)
  for(const [,s] of sides){
    box(porcelain,[s*.113,.003,.087],[.052,.132,.13],.017,[-.16,s*.16,-s*.54])
    ring(graphite,[s*.154,.075,.001],.073,.046,'x')
    ring(orange,[s*.18,.076,.001],.064,.022,'x')
    ring(rubber,[s*.193,.077,.001],.041,.011,'x')
    box(orange,[s*.101,.193,.112],[.028,.088,.044],.011,[-.61,0,-s*.18])
  }
  for(let i=0;i<3;i++)box(graphite,[0,-.019-.011*i,.155-.003*i],[.102-i*.013,.006,.008],.002)

  for(const { k, shoulder, arm, elbow, hand } of arms) {
    at(shoulder); ring(graphite,[k*.127,-.006,0],.095,.142,'x')
    at(arm, elbow)
    ball(rubber,O,[.12,.123,.116])
    ring(graphite,[0,-.182,0],.099,.213,'y',.076)
    shell(ivory,[[-.287,.129,.153],[-.27,.169,.18],[-.142,.197,.205],[-.095,.175,.18]])
    shell(orange,[[-.162,.196,.207],[-.132,.211,.217],[-.116,.194,.207]])
    box(steel,[k*.069,-.225,.056],[.036,.09,.065],.011,[0,k*.32,0])
    // Broad shoulder caps, asymmetric rescue-orange paint, inset panel gap.
    at(arm)
    box(graphite,[k*.02,.014,0],[.265,.218,.29],.059,[0,0,-k*.18])
    box(k===1?orange:ivory,[k*.021,.049,.007],[.274,.206,.302],.057,[0,0,-k*.24])
    box(k===1?ember:silver,[k*.116,.005,.007],[.079,.11,.274],.026,[0,0,-k*.32])
    box(k===1?ivory:orange,[k*.043,.047,.159],[.102,.033,.009],.004,[0,0,-k*.24])
    box(k===1?ivory:orange,[k*.043,.047,.16],[.032,.103,.008],.003,[0,0,-k*.24])
    at(elbow, hand)
    ball(dark,O,[.087,.089,.085]);hub([k*.074,0,0],k,.071)
    ring(steel,[0,-.095,0],.068,.121)
    shell(graphite,[[-.329,.128,.14],[-.296,.172,.174],[-.104,.221,.219],[-.068,.203,.221]])
    shell(ivory,[[-.304,.151,.167],[-.274,.184,.191],[-.122,.227,.238],[-.088,.211,.225]],.53)
    shell(orange,[[-.275,.186,.195],[-.237,.201,.209]],.52)
    box(silver,[0,-.176,.111],[.092,.122,.027],.011,[.113,0,0])
    box(graphite,[0,-.172,.129],[.059,.084,.014],.006,[.113,0,0])
    for(let j=0;j<3;j++)box(j===0?light:steel,[0,-.149-.017*j,.139-j*.002],[.04,.008,.006],.002,[.113,0,0])
    ring(graphite,[0,-.334,0],.076,.06);ring(steel,[0,-.34,0],.078,.012)
    at(hand);frame.multiply(new Matrix4().makeRotationZ(k*.47))
    box(rubber,[0,-.072,0],[.137,.147,.098],.027)
    box(ivory,[0,-.063,-.045],[.127,.099,.042],.016)
    for(let j=0;j<4;j++) {
      const x=k*(j-1.5)*.034, h=[.075,.089,.085,.068][j]
      box(graphite,[x,-.143,.005],[.031,h,.048],.009,[-.22,0,k*.05])
      box(steel,[x,-.174+.004*Math.abs(j-1),.017],[.031,.038,.043],.008,[-.52,0,0])
      box(black,[x,-.181+.006*Math.abs(j-1),.043],[.031,.034,.043],.01,[-.89,0,0])
    }
    box(steel,[-k*.072,-.074,.045],[.056,.102,.06],.018,[-.47,0,-k*.33])
    box(dark,[-k*.066,-.115,.079],[.051,.059,.052],.019,[-.66,0,k*.38])
  }
  for (const { k, thigh, shin, foot, toe } of legs) {
    at(thigh, shin)
    ball(dark,O,[.105,.123,.113]);ring(steel,[0,-.195,0],.094,.311)
    shell(graphite,[[-.335,.168,.172],[-.308,.197,.205],[-.102,.226,.228],[-.06,.198,.197]])
    shell(ivory,[[-.313,.175,.17,.008],[-.287,.208,.22,.012],[-.116,.245,.256,.007],[-.075,.228,.229],[-.058,.176,.182]],.62)
    box(porcelain,[0,-.175,.109],[.145,.177,.058],.021,[.1,0,0])
    box(silver,[k*.108,-.193,-.014],[.049,.187,.144],.021,[0,0,-k*.092])
    box(graphite,[k*.135,-.203,-.007],[.013,.115,.092],.006,[0,0,-k*.092])
    box(orange,[k*.14,-.186,.017],[.015,.075,.038],.004,[0,0,-k*.092])
    ring(dark,[0,-.358,0],.073,.073);ring(steel,[0,-.344,0],.081,.016)
    at(shin, foot)
    ball(rubber,O,[.101,.105,.111]);hub([k*.093,0,0],k,.07)
    box(dark,[0,.011,.077],[.166,.166,.097],.035)
    box(k===-1?orange:ivory,[0,.002,.112],[.147,.135,.081],.032,[-.12,0,0])
    box(steel,[0,-.034,.153],[.079,.013,.006],.003)
    ring(steel,[0,-.219,0],.074,.346)
    shell(graphite,[[-.366,.139,.157],[-.322,.165,.178],[-.133,.218,.246,-.018],[-.071,.182,.198]])
    shell(ivory,[[-.353,.166,.161,.009],[-.319,.179,.178,.009],[-.169,.228,.246,-.008],[-.103,.211,.229,-.006],[-.083,.173,.18]],.63)
    shell(orange,[[-.315,.185,.187,.009],[-.278,.198,.205,.004]])
    box(porcelain,[0,-.193,.097],[.114,.189,.053],.021,[.14,0,0])
    box(steel,[k*.084,-.193,.069],[.018,.137,.032],.009,[.11,k*.56,-k*.09])
    for(let j=0;j<3;j++) box(rubber,[0,-.141-.017*j,.134-.002*j],[.069,.008,.007],.003,[.14,0,0])
    ring(graphite,[0,-.38,0],.085,.049)
    at(foot)
    hub([k*.084,0,0],k,.066)
    box(black,[0,-.13,.041],[.228,.054,.318],.022)
    box(steel,[0,-.095,.04],[.22,.08,.305],.02)
    box(ivory,[0,-.069,.039],[.21,.117,.257],.034,[.04,0,0])
    box(dark,[0,-.019,.074],[.135,.085,.166],.02,[.46,0,0])
    box(orange,[0,-.012,.119],[.163,.028,.069],.008,[.44,0,0])
    at(toe)
    box(black,[0,-.037,.052],[.225,.056,.167],.019)
    box(silver,[0,-.014,.052],[.22,.052,.156],.016)
    box(ivory,[0,.021,.046],[.217,.084,.162],.025,[.125,0,0])
    box(graphite,[0,.006,.128],[.093,.017,.009],.003)
  }
  const parts = batches.map((b, i) => {
    const geometry = new BufferGeometry()
    geometry.setIndex(b.indices)
    geometry.setAttribute('position', new Float32BufferAttribute(b.positions, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(b.normals, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(b.colors, 3))
    const material = new MeshStandardMaterial({ vertexColors: true, roughness: .44, metalness: .18, emissive: i ? 0x3cdeff : 0 })
    material.name = i ? 'Optics' : 'Ceramic'
    return { name: i ? 'Lights' : 'Armor', geometry, material }
  })
  const skins = batches.map(b => {
    const skin = emptySkin(b.ids.length)
    b.ids.forEach((id, i) => { skin.joints[4 * i] = id; skin.weights[4 * i] = 1 })
    return skin
  })
  return { name: 'Atlas-01', parts, skins, bones, clips: motionLibrary(bones, characterHeight(parts)) }
}
