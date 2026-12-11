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
