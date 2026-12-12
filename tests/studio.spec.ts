import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { validateBytes } from 'gltf-validator'
import { BoxGeometry, Mesh, MeshStandardMaterial } from 'three'
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function edit(page: Page, label: string, value: number) {
  const field = page.getByLabel(label, { exact: true })
  await field.fill(String(value))
  await field.press('Enter')
}
async function download(page: Page, count: number) {
  await button(page, 'Export').click()
  const result = page.waitForEvent('download')
  await button(page, 'Download GLB').click()
  const file = await result
  const buffer = await readFile(await file.path())
  const report = await validateBytes(new Uint8Array(buffer))
  expect(report.issues.numErrors, JSON.stringify(report.issues.messages)).toBe(0)
  expect(report.issues.numWarnings).toBe(0)
  expect(report.info.animationCount).toBe(count)
  const json = JSON.parse(buffer.toString('utf8', 20, 20 + buffer.readUInt32LE(12)))
  return { json, input: { name: file.suggestedFilename(), mimeType: 'model/gltf-binary', buffer } }
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(page.getByLabel('Interactive character')).toBeVisible()
  await expect(page.locator('.gl-error')).toHaveCount(0)
})
test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([])
})

test('bind edits, preview and sparse keys survive an animated GLB round trip', async ({ page }) => {
  await edit(page, 'Position Y', 1.12)
  await button(page, 'Undo (Ctrl Z)').click()
  await expect(page.getByLabel('Position Y')).toHaveValue('1.005')
  await button(page, 'Redo (Ctrl Shift Z)').click()
  await button(page, 'Play (Space)').click()
  await expect(page.getByLabel('Current frame')).not.toHaveValue('0')
  await button(page, 'Pause (Space)').click()
  await button(page, 'Create clip').click()
  await page.getByRole('dialog').getByLabel('Name').fill('Pivot')
  await button(page, 'Save').click()
  await edit(page, 'Rotation Y', 10)
  await edit(page, 'Current frame', 24)
  await edit(page, 'Rotation Y', 50)
  await edit(page, 'Current frame', 12)
  await expect(page.getByLabel('Rotation Y')).toHaveValue('30.0')
  const { json, input } = await download(page, 10)
  expect(json.skins[0].joints).toHaveLength(21)
  expect(json.nodes.find((n: { name: string }) => n.name === 'Hips').translation[1]).toBeCloseTo(1.12)
  await button(page, 'Import').click()
  await page.getByLabel('Model files').setInputFiles(input)
  await button(page, 'Replace character').click()
  await expect(page.getByLabel('Position Y')).toHaveValue('1.120')
  await expect(page.getByLabel('Rotation Y')).toHaveValue('0.0')
  await button(page, 'Choose animation').click()
  await page.getByRole('menuitem', { name: 'Pivot' }).click()
  await expect(page.locator('.key')).toHaveCount(3) // Includes the padded endpoint.
  await edit(page, 'Current frame', 12)
  await expect(page.getByLabel('Rotation Y')).toHaveValue('30.0')
})

test('paint, edit the sampled weight, undo, redo and preserve it on rebind', async ({ page }) => {
  await button(page, 'Weights').click()
  await page.keyboard.press('b')
  const canvas = page.getByLabel('Interactive character')
  const rect = (await canvas.boundingBox())!
  const position = { x: rect.width * .5, y: rect.height * .30 }
  await canvas.click({ position })
  const influence = page.getByLabel('Selected bone weight')
  await expect(influence).toBeVisible()
  await edit(page, 'Selected bone weight', 60)
  await expect(influence).toHaveValue('60.0')
  await button(page, 'Undo (Ctrl Z)').click()
  await canvas.click({ position, modifiers: ['Alt'] })
  await expect(influence).not.toHaveValue('60.0')
  await button(page, 'Redo (Ctrl Shift Z)').click()
  await button(page, 'Auto-weights').click()
  await button(page, 'Calculate').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await canvas.click({ position, modifiers: ['Alt'] })
  await expect(influence).toHaveValue('60.0')
  const { json } = await download(page, 9)
  expect(json.meshes[0].primitives[0].attributes).not.toHaveProperty('_PAINT')
})

test('local OBJ, MTL and image go through review, guided rigging, worker and GLB validation', async ({ page }) => {
  // A synthetic UV-mapped fixture made at runtime: no external model downloads.
  const mesh = new Mesh(new BoxGeometry(1, 2, .4, 5, 12, 2), new MeshStandardMaterial({ name: 'Swatch' }))
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 8
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#168c95'; ctx.fillRect(0, 0, 8, 8)
    return canvas.toDataURL().split(',')[1]
  })
  const obj = `mtllib model.mtl\n${new OBJExporter().parse(mesh)}`
  await button(page, 'Import').click()
  await page.getByLabel('Model files').setInputFiles([
    { name: 'model.obj', mimeType: 'text/plain', buffer: Buffer.from(obj) },
    { name: 'model.mtl', mimeType: 'text/plain', buffer: Buffer.from('newmtl Swatch\nmap_Kd swatch.png\n') },
    { name: 'swatch.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') },
  ])
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Review import')
  await button(page, 'Replace character').click()
  await page.getByLabel('Scene panel').getByText('Auto-rig').click()
  await button(page, 'A-pose').click()
  await button(page, 'Generate rig').click()
  await expect(page.getByText('21 bones')).toBeVisible()
  await button(page, 'Add bone').click()
  await page.getByLabel('New bone parent').selectOption('-1')
  await page.getByRole('dialog').getByRole('button', { name: 'Add bone' }).click()
  const { json } = await download(page, 9)
  expect(json.skins[0].joints).toHaveLength(22) // Independent roots still share an ancestor.
  expect(json.images[0].mimeType).toBe('image/png')
  expect(json.meshes[0].primitives[0].attributes).toHaveProperty('TEXCOORD_0')
})

// Locate the actual selected (orange) joint dot. This also lets us check the
// displayed skeleton before mouse-up, not just numeric values after a drag.
async function jointDot(page: Page) {
  return page.locator('canvas.overlay-canvas').evaluate(async element => {
    await new Promise(requestAnimationFrame)
    const c = element as HTMLCanvasElement, rect = c.getBoundingClientRect()
    const pixels = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    let x = 0, y = 0, n = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] !== 255 || pixels[i+1] !== 145 || pixels[i+2] !== 63) continue
      x += (i/4) % c.width; y += Math.floor(i/4 / c.width); n++
    }
    if (!n) throw new Error('No selected joint in the viewport')
    return { x: rect.left + x/n * rect.width/c.width, y: rect.top + y/n * rect.height/c.height }
  })
}

test('Animate solves drags, clamps the live Move gizmo, and undoes a whole mirrored pose at once', async ({ page }) => {
  await button(page, 'Animate').click()
  await button(page, 'New clip').click()
  await button(page, 'Save').click()
  await button(page, 'Hierarchy').click()
  await page.getByLabel('Scene panel').getByTitle('Hand_L').click()
  await expect(page.getByRole('switch', { name: 'Lock bone lengths' })).toBeChecked()
  await expect(button(page, 'Scale (R)')).toBeDisabled()
  await expect(page.getByLabel('Target X')).toHaveValue('0.800')
  await page.keyboard.press('r')
  await expect(button(page, 'Select (Q)')).toHaveAttribute('aria-pressed', 'true')
  const { x, y } = await jointDot(page)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 48, y - 60, { steps: 3 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('.key')).toHaveCount(0)
  expect((await jointDot(page)).x).toBeCloseTo(x, 0)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 48, y - 60, { steps: 3 })
  await page.mouse.up()
  await expect(page.locator('.key')).toHaveCount(3)
  await expect(page.getByLabel('Target Y')).not.toHaveValue('0.974')
  await button(page, 'Undo (Ctrl Z)').click()
  await expect(page.locator('.key')).toHaveCount(0)
  await expect(page.getByLabel('Target Y')).toHaveValue('0.974')
  await page.getByRole('switch', { name: 'Mirror editing' }).click()
  await button(page, 'Move (W)').click()
  await jointDot(page)
  await page.mouse.move(x + 42, y)
  await page.mouse.down()
  await page.mouse.move(x + 195, y, { steps: 4 })
  const live = await jointDot(page)
  expect(live.x).toBeGreaterThan(x + 10)
  expect(live.x).toBeLessThan(x + 75) // A raw translation would move 153px.
  await page.mouse.up()
  await expect(page.locator('.key')).toHaveCount(6)
  expect((await jointDot(page)).x).toBeCloseTo(live.x, -1)
  await edit(page, 'Target Z', 20)
  expect(+await page.getByLabel('Target Z').inputValue()).toBeLessThan(.72)
  await button(page, 'Undo (Ctrl Z)').click()
  await button(page, 'Undo (Ctrl Z)').click()
  await expect(page.locator('.key')).toHaveCount(0)
  await button(page, 'Redo (Ctrl Shift Z)').click()
  await expect(page.locator('.key')).toHaveCount(6)
  await button(page, 'Rig').click()
  await expect(page.getByLabel('Position X')).toHaveValue('0.238')
  await expect(button(page, 'Scale (R)')).toBeEnabled()
})

test('attach a second model, edit and switch its grip, play and reopen without replacing the character', async ({ page }) => {
  const box = new Mesh(new BoxGeometry(30, 12, 16).translate(100, 100, 0), new MeshStandardMaterial())
  const obj = { name: 'Case.obj', mimeType: 'text/plain', buffer: Buffer.from(new OBJExporter().parse(box)) }
  await button(page, 'Animate').click()
  await page.getByTitle('Aim', { exact: true }).click()
  await edit(page, 'Current frame', 6)
  const keys = await page.locator('.key').count()
  await button(page, 'Add prop').click()
  await expect(page.getByLabel('Attachment bone')).toHaveValue('12')
  await page.getByLabel('Prop files').setInputFiles(obj)
  await expect(page.getByLabel('Inspector').getByText('Case')).toBeVisible()
  await expect(page.getByLabel('Current frame')).toHaveValue('6')
  await expect(page.locator('.clip-item')).toHaveCount(9)
  await expect(button(page, 'Scale (R)')).toBeEnabled()
  await edit(page, 'Grip offset Z', .045)
  await edit(page, 'Grip rotation X', 20)
  await edit(page, 'Grip scale X', 1.2)
  await expect(page.getByLabel('Grip scale Y')).toHaveValue('1.20')
  await page.getByLabel('Attach prop to').selectOption({ label: 'Hand_L' })
  await button(page, 'Play (Space)').click()
  await expect(page.getByLabel('Current frame')).not.toHaveValue('6')
  await button(page, 'Pause (Space)').click()
  await expect(page.locator('.key')).toHaveCount(keys)
  await expect(page.getByLabel('Grip offset Z')).toHaveValue('0.045')
  const { json, input } = await download(page, 9)
  const nodes = json.nodes
  const hand = nodes.find((n: {name: string}) => n.name === 'Hand_L')
  const mount = nodes[hand.children[0]], grip = nodes[mount.children[0]]
  expect(mount.extras.rigflowProp.name).toBe('Case')
  expect(nodes[grip.children[0]].skin).toBeUndefined()
  expect(grip.translation[2]).toBeCloseTo(.045)
  expect(grip.scale).toEqual([1.2, 1.2, 1.2])
  expect(json.skins[0].joints).toHaveLength(21)
  await button(page, 'Import').click()
  await page.getByLabel('Model files').setInputFiles(input)
  await button(page, 'Replace character').click()
  await button(page, 'Animate').click()
  await button(page, 'Held prop').click()
  await expect(page.getByLabel('Grip rotation X')).toHaveValue('20.0')
  await expect(page.getByLabel('Grip scale Z')).toHaveValue('1.20')
  await expect(page.getByLabel('Attach prop to').locator('option:checked')).toHaveText('Hand_L')
  await button(page, 'Remove prop').click()
  await expect(button(page, 'Add prop')).toBeVisible()
  await button(page, 'Undo (Ctrl Z)').click()
  await expect(page.getByLabel('Grip offset Z')).toHaveValue('0.045')
  await button(page, 'Replace prop').click()
  await button(page, 'Try demo camera').click()
  await button(page, 'Key hold pose').click()
  await expect(page.getByTitle('Hand_L · Frame 0', { exact: true })).toHaveCount(1)
  await button(page, 'View Aim').click()
  await expect(button(page, 'Choose animation')).toHaveText('Aim')
  await button(page, 'Fit clip').click()
  await button(page, 'Fit hands').click()
  await expect(page.getByRole('status')).toContainText('Hands fitted to Field camera throughout Aim')
})
