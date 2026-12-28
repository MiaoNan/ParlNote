import { expect, test } from '@playwright/test'

test('toolbar hints work on hover and keyboard focus', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  const preview = page.getByRole('switch', { name: 'Preview' })
  const tip = page.getByRole('tooltip')
  await preview.hover()
  await expect(tip).toContainText('Preview the revised text')
  await expect(tip.locator('kbd')).toHaveText('P')
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
  await preview.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(tip).toContainText('AI suggestions')
})

test('the bottom drawer reviews a local sample without changing the text until accepted', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  const open = page.getByRole('button', { name: 'AI suggestions' })
  await open.click()
  const panel = page.getByRole('dialog', { name: 'AI suggestions' })
  await expect(panel).toContainText('1 / 2')
  for (const width of [1366, 820, 640, 430, 390, 375, 320]) {
    await page.setViewportSize({ width, height: 800 })
    const box = (await panel.boundingBox())!
    expect(box.y + box.height).toBeCloseTo(800)
    expect(box.width).toEqual(width)
    const bounds = await page.evaluate(() => {
      const rect = (name: string) => document.querySelector(name)!.getBoundingClientRect()
      return [document.documentElement.scrollWidth, rect('.mode-T').top, rect('.mode-P').top, rect('.example').right, rect('.edit-history').left]
    })
    expect(bounds[0]).toBeLessThanOrEqual(width)
    expect(bounds[1], 'toolbar at ' + width).toEqual(bounds[2])
    expect(bounds[3]).toBeLessThanOrEqual(bounds[4])
  }
  await panel.getByText('Dismiss').click()
  await expect(panel).toContainText('1 / 1')
  await panel.getByText('Edit', { exact: true }).click()
  await panel.getByRole('textbox').fill('Un pique-nique au bord du Rhône a suivi.')
  await expect(page.locator('.notes')).not.toContainText('a suivi')
  await panel.getByText('Add reformulation').click()
  await expect(page.locator('.notes')).toContainText('a suivi')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.locator('.notes')).not.toContainText('a suivi')
  await page.getByRole('switch', { name: 'Preview' }).click()
  await expect(panel).toBeHidden()
})

test('recognition fixes, marked corrections and suggestions use the right offsets', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Je vais à le cinéma. J’habitais dans une petite fille. Nous allait au parc.')
  await page.getByRole('button', { name: 'AI suggestions' }).click()
  const panel = page.getByRole('dialog', { name: 'AI suggestions' })
  await expect(panel).toContainText('1 / 3')
  await panel.getByText('Mark correction').click()
  await panel.getByText('Confirm transcript fix').click()
  await panel.getByText('Mark correction').click()
  await expect(panel).toContainText('No pending')
  await expect(page.locator('.review del')).toHaveCount(2)
  await page.getByRole('switch', { name: 'Preview' }).click()
  await expect(page.locator('.review')).toHaveText('Je vais au cinéma. J’habitais dans une petite ville. Nous allions au parc.')
})
