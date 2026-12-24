import { test, expect, type Locator, type Page } from '@playwright/test'

async function select(review: Locator, text: string) {
  await review.evaluate(async (el: HTMLElement, text) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node && (!node.textContent!.includes(text) || node.parentElement!.closest('[data-static]'))) node = walker.nextNode()
    if (!node) throw new Error('No such wording: ' + text)
    const start = node.textContent!.indexOf(text)
    el.focus()
    getSelection()!.setBaseAndExtent(node, start, node, start + text.length)
    // The browser reports a selection with the next frame.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, text)
}

// Typing over a selection reformulates, so a correction is typed at the caret.
async function correct(review: Locator, wrong: string, right: string) {
  await select(review, wrong)
  await review.page().keyboard.press('Delete')
  await review.page().keyboard.type(right)
}

// Where some plain wording sits on screen.
function spot(review: Locator, text: string) {
  return review.evaluate((el, text) => {
    const node = [...el.childNodes].find(node => node.nodeName === '#text' && node.textContent!.includes(text))!
    const range = document.createRange()
    range.setStart(node, node.textContent!.indexOf(text))
    range.setEnd(node, range.startOffset + text.length)
    const { x, y, right, height } = range.getBoundingClientRect()
    return { left: x + 1, right: right - 1, y: y + height / 2 }
  }, text)
}

async function drag(review: Locator, text: string) {
  const { left, right, y } = await spot(review, text)
  const { mouse } = review.page()
  await mouse.move(left, y)
  await mouse.down()
  await mouse.move(right, y, { steps: 10 })
  await mouse.up()
}

function windowOf(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Reformulation' })
  return { dialog, box: dialog.getByRole('textbox', { name: 'Reformulation text' }) }
}

async function reformulate(review: Locator, selected: string, typed: string) {
  await select(review, selected)
  await review.page().keyboard.type(typed)
  await review.page().keyboard.press('Enter')
}

test('manual transcript, review, teaching edits, restore and views', async ({ page }, info) => {
  await page.goto('/')
  const text = page.getByRole('textbox', { name: 'Transcript' })
  await expect(text).toBeEditable()
  await expect(page.getByRole('button', { name: 'Export PDF' })).toBeDisabled()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: info.outputPath('workspace.png') })
  await text.fill("Je vais à le cinéma. J'ai beaucoup aimé le film.")
  await page.getByText('Review text').click()
  const review = page.locator('.review')
  await expect(review).toBeEditable()
  await expect(text).toHaveCount(1)
  await correct(review, 'à le', 'au')
  await expect(page.locator('del')).toHaveText('à le')
  await expect(page.locator('ins')).toHaveText('au')
  await page.getByText('Original', { exact: true }).click()
  await expect(review).toHaveText("Je vais à le cinéma. J'ai beaucoup aimé le film.")
  await expect(review).not.toBeEditable()
  await page.getByText('Correct', { exact: true }).click()
  await expect(review.locator('ins')).toHaveText('au')
  await reformulate(review, "J'ai beaucoup aimé le film.", "Le film m'a beaucoup plu.")
  await expect(review.locator('.rewritten')).toHaveText("Le film m'a beaucoup plu.")
  await page.screenshot({ path: info.outputPath('review.png') })
  await page.getByLabel('Undo', { exact: true }).click()
  await expect(review.locator('.rewritten')).toHaveCount(0)
  await expect(review.locator('ins')).toHaveText('au')
  await page.getByText('Fix transcript', { exact: true }).click()
  await expect(text).toHaveValue("Je vais à le cinéma. J'ai beaucoup aimé le film.")
  await text.fill("Bonjour ! Je vais à le cinéma. J'ai beaucoup aimé le film.")
  await page.getByText('Review text').click()
  await expect(review.locator('ins')).toHaveText('au')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: info.outputPath('mobile.png') })
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390)
})

// Inject only the browser boundary. Recording, event handling and editing use the real UI.
async function fakeSpeech(page: Page) {
  await page.addInitScript(() => {
    class FakeRecognition {
      static async available() { return 'available' }
      processLocally = false
      lang = ''
      onresult!: (event: object) => void
      onstart!: () => void
      onend!: () => void
      onerror!: (event: object) => void
      start() {
        if (!this.processLocally || this.lang !== 'fr-FR') throw new Error('Unexpected speech settings')
        Object.assign(window, { fake: this })
        this.onstart()
      }
      stop() { this.onend() }
      abort() {}
      emit(texts: string[], interim = '') {
        const results = texts.map(transcript => ({ isFinal: true, 0: { transcript } }))
        if (interim) results.push({ isFinal: false, 0: { transcript: interim } })
        this.onresult({ resultIndex: 0, results })
      }
    }
    Object.assign(window, { SpeechRecognition: FakeRecognition })
  })
  await page.goto('/')
  await page.getByText('Start recording').click()
  await expect(page.getByText('Listening', { exact: true })).toBeVisible()
}

declare global {
  interface Window {
    fake: { emit(texts: string[], interim?: string): void; onend(): void; onerror(e: { error: string }): void }
  }
}

test('one live field keeps selection, scroll, undo and baseline across pause and stop', async ({ page }, info) => {
  await fakeSpeech(page)
  const input = page.getByRole('textbox')
  await expect(input).toHaveCount(1)
  const tail = 'Bonjour. '.repeat(120).trim()
  await page.evaluate(t => window.fake.emit(['Je vais à Paris.', t], 'Une autre'), tail)
  await expect(page.getByText('Une autre')).toBeVisible()
  await expect(input).toHaveValue('Je vais à Paris. ' + tail)
  await input.focus()
  await input.evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(10, 15))
  await page.keyboard.insertText('Bordeaux')
  await input.evaluate((t: HTMLTextAreaElement) => {
    t.setSelectionRange(10, 18, 'backward')
    t.scrollTop = 0
  })
  await page.evaluate(t => {
    window.fake.emit(['Je vais à Paris.', t], 'Je parle')
    window.fake.emit(['Je vais à Paris.', t, 'Salut.', 'Salut.'], 'Encore')
  }, tail)
  const content = 'Je vais à Bordeaux. ' + tail + ' Salut. Salut.'
  await expect(input).toHaveValue(content)
  await expect(windowOf(page).dialog).toHaveCount(0)
  await expect(page.getByText('Encore')).toBeVisible()
  await expect(input).toBeFocused()
  expect(await input.evaluate((t: HTMLTextAreaElement) =>
    [t.selectionStart, t.selectionEnd, t.selectionDirection, t.scrollTop])).toEqual([10, 18, 'backward', 0])
  await expect(page.locator('.stamp,.row,.intent,.views,del,ins')).toHaveCount(0)
  await input.press('Control+z')
  await expect(input).toHaveValue(content.replace('Bordeaux', 'Paris'))
  await input.press('Control+Shift+z')
  await expect(input).toHaveValue(content)
  await page.getByText('Pause', { exact: true }).click()
  await expect(page.getByText('Paused', { exact: true })).toBeVisible()
  await expect(input).toBeEditable()
  await input.fill(content + '\nOui.')
  await page.getByText('Resume').click()
  await page.evaluate(() => window.fake.emit(['Non.']))
  await expect(input).toHaveValue(content + '\nOui. Non.')
  await page.screenshot({ path: info.outputPath('dictation.png') })
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.locator('.review')).toContainText('Je vais à Bordeaux.')
  await expect(page.locator('del,ins')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toBeEditable()
  await expect(page.getByRole('button', { name: 'Correct', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('select a phrase across speech results and correct only the selection', async ({ page }, info) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Hier, je suis allé à', 'le marché.', 'Ensuite, je suis rentré.']))
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  const review = page.locator('.review')
  await expect(review).toHaveText('Hier, je suis allé à le marché. Ensuite, je suis rentré.')
  await drag(review, 'à le')
  await expect(page.getByRole('textbox')).toHaveCount(1)
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('à le')
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled()
  await page.keyboard.press('Backspace')
  await page.keyboard.type('au')
  await page.screenshot({ path: info.outputPath('selection.png') })
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
  await expect(page.getByRole('textbox')).toHaveCount(1)
  await select(review, 'Ensuite, je suis')
  await page.keyboard.type('Puis je suis')
  await expect(windowOf(page).box).toHaveValue('Puis je suis rentré.')
})

test('unexpected end and permission denial keep manual typing available', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.onend())
  await expect(page.getByRole('alert')).toContainText('Recognition ended')
  await page.getByText('Resume', { exact: true }).click()
  await page.evaluate(() => window.fake.onerror({ error: 'not-allowed' }))
  await expect(page.getByRole('alert')).toContainText('denied')
  await page.getByRole('textbox').fill('Voilà.')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.locator('.review')).toHaveText('Voilà.')
})

test('print all and educational edits only', async ({ page }, info) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  await expect(page.locator('.review')).toBeVisible()
  await page.screenshot({ path: info.outputPath('example.png') })
  await page.evaluate(() => document.fonts.ready)
  await page.pdf({ path: info.outputPath('handout.pdf'), preferCSSPageSize: true })
  await page.evaluate(() => {
    window.print = () => window.dispatchEvent(new Event('beforeprint'))
  })
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await page.getByText(/Educational edits only/).click()
  await page.getByRole('button', { name: 'Print', exact: true }).click()
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.print-only section')).toHaveCount(4)
  await expect(page.locator('.print-only .clean')).toHaveCount(3)
  await expect(page.locator('.print-only .alternative')).toHaveCount(1)
  await expect(page.locator('.app')).toBeHidden()
})

test('a long document prints rows outside the viewport', async ({ page }, info) => {
  await fakeSpeech(page)
  await page.evaluate(() => {
    const rows = Array.from({ length: 60 }, (_, i) => "Voici la phrase numéro " + (i + 1) + ".")
    window.fake.emit(rows)
  })
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.locator('.review')).toContainText('numéro 60.')
  await page.locator('.review').evaluate(el => { el.scrollTop = el.scrollHeight / 2 })
  await page.pdf({ path: info.outputPath('long.pdf'), preferCSSPageSize: true })
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  await expect(page.locator('.print-only section')).toHaveCount(60)
  await expect(page.locator('.print-only section').last()).toContainText('numéro 60.')
})

test('a missing local API cannot start a remote service', async ({ page }) => {
  await page.addInitScript(() => {
    class BrowserOnly {
      onstart!: () => void
      start() { this.onstart() }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: BrowserOnly })
  })
  await page.goto('/')
  await page.getByText('Start recording').click()
  await expect(page.getByRole('alert')).toContainText('On-device recognition is unavailable')
  await expect(page.getByLabel('Recognition mode')).toHaveValue('local')
  await page.getByLabel('Recognition mode').selectOption('browser')
  await expect(page.getByRole('note')).toContainText('Audio may be sent')
  await page.getByText('Start recording').click()
  await expect(page.getByText('Listening', { exact: true })).toBeVisible()
})

test('a local short-phrase pack requires explicit setup before listening', async ({ page }) => {
  await page.addInitScript(() => {
    class LocalOnly {
      static ready = false
      static async available(opts: { quality: string; processLocally: boolean }) {
        if (!opts.processLocally || opts.quality !== 'command') return 'unavailable'
        return LocalOnly.ready ? 'available' : 'downloadable'
      }
      static async install(opts: { quality: string; processLocally: boolean }) {
        LocalOnly.ready = opts.processLocally && opts.quality === 'command'
        return LocalOnly.ready
      }
      processLocally = false
      onstart!: () => void
      start() {
        if (!this.processLocally || !LocalOnly.ready) throw new Error('Local pack is required')
        this.onstart()
      }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: LocalOnly })
  })
  await page.goto('/')
  const field = page.getByRole('textbox')
  const top = (await field.boundingBox())!.y
  await page.getByText('Start recording').click()
  await expect(page.getByRole('alert')).toContainText('short phrases')
  await expect(page.getByLabel('Recognition mode')).toHaveValue('local')
  await page.getByRole('button', { name: 'Set up & start' }).click()
  await expect(page.getByText('Listening', { exact: true })).toBeVisible()
  await expect(page.locator('.basic-hint > span')).toContainText('Basic on-device')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect((await field.boundingBox())!.y).toBe(top)
  await field.fill('Bonjour.')
  expect((await field.boundingBox())!.y).toBe(top)
  await page.setViewportSize({ width: 390, height: 844 })
  const mobileTop = (await field.boundingBox())!.y
  await page.getByRole('button', { name: 'Recognition tip' }).click()
  await expect(page.locator('#recognition-tip')).toBeVisible()
  expect((await field.boundingBox())!.y).toBe(mobileTop)
  await page.keyboard.press('Escape')
  await field.fill('')
  expect((await field.boundingBox())!.y).toBe(mobileTop)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390)
})

async function correctedSentence(page: Page) {
  await page.goto('/')
  await page.getByRole('textbox').fill('Je vais à le cinéma.')
  await page.getByText('Review text').click()
  const review = page.locator('.review')
  await correct(review, 'à le', 'au')
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
  return review
}

test('tracked deletions are protected and removing a rewrite keeps the correction', async ({ page }) => {
  const review = await correctedSentence(page)
  await review.locator('del').evaluate(el => {
    const range = document.createRange()
    range.selectNode(el)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
  })
  await page.keyboard.press('Delete')
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
  await review.locator('ins').evaluate(el => getSelection()!.collapse(el.firstChild, 0))
  await page.keyboard.press('Backspace')
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
  await reformulate(review, 'cinéma', 'théâtre')
  await expect(review.locator('.rewritten')).toHaveText('Je vais au théâtre.')
  await review.locator('.rewritten').click()
  await windowOf(page).box.fill(' ')
  await page.keyboard.press('Enter')
  await expect(review.locator('.rewritten')).toHaveCount(0)
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
})

test('finish, edit and navigate keep separate documents and undo histories', async ({ page }, info) => {
  const review = await correctedSentence(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(button('Previous page')).toBeDisabled()
  await expect(button('Corrected')).toHaveCount(0)
  await expect(button('Reformulate')).toHaveCount(0)
  await reformulate(review, 'cinéma', 'théâtre')
  await button('Finish').click()
  await expect(review).not.toBeEditable()
  await expect(review.locator('ins')).toHaveText('au')
  await expect(review.locator('.rewritten')).toHaveText('Je vais au théâtre.')
  await expect(button('Start recording')).toBeDisabled()
  await expect(button('Undo')).toBeDisabled()
  await page.keyboard.press('Control+z')
  await page.screenshot({ path: info.outputPath('finished.png') })
  await button('Next page').click()
  await expect(page.getByRole('textbox')).toHaveValue('')
  await expect(button('Undo')).toBeDisabled()
  await page.getByRole('textbox').fill('Deuxième réponse.')
  await button('Previous page').click()
  await expect(review).not.toBeEditable()
  await expect(review.locator('.rewritten')).toHaveText('Je vais au théâtre.')
  await button('Edit').click()
  await expect(review).toBeEditable()
  await expect(button('Correct')).toHaveAttribute('aria-pressed', 'true')
  await button('Undo').click()
  await expect(review.locator('.rewritten')).toHaveCount(0)
  await button('Redo').click()
  await button('Next page').click()
  await expect(page.getByRole('textbox')).toHaveValue('Deuxième réponse.')
  await page.evaluate(() => { window.print = () => window.dispatchEvent(new Event('beforeprint')) })
  await button('Export PDF').click()
  await button('Print').click()
  await expect(page.locator('.print-question h2')).toHaveText(['Question 1', 'Question 2'])
  await expect(page.locator('.print-only .clean')).toContainText('Je vais au cinéma.')
  await expect(page.locator('.print-only .alternative')).toContainText('Je vais au théâtre.')
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await button('Export PDF').click()
  await page.getByLabel('Questions to export').selectOption('current')
  await button('Print').click()
  await expect(page.locator('.print-question h2')).toHaveText(['Question 2'])
})

test('navigation waits for the last speech result and keeps it on its question', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.'])
    Object.assign(window.fake, { stop() {
      setTimeout(() => {
        window.fake.emit(['Bonjour.', 'Au revoir.'])
        window.fake.onend()
      }, 50)
    } })
  })
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveValue('')
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(page.locator('.review')).toHaveText('Bonjour. Au revoir.')
})

test('backspacing a middle rewrite away keeps its correction and both adjacent sentences', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('textbox').fill('Bonjour. Je vais à le cinéma. Et toi ?')
  await page.getByText('Review text').click()
  const review = page.locator('.review')
  await correct(review, 'à le', 'au')
  await reformulate(review, 'cinéma', 'théâtre')
  await expect(review).toHaveText('Bonjour. Je vais à leau cinéma. ReformulationJe vais au théâtre.Et toi ?')
  await review.locator('.rewritten').click()
  for (const _ of 'Je vais au théâtre.') await page.keyboard.press('Backspace')
  await expect(windowOf(page).box).toHaveValue('')
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(review).toHaveText('Bonjour. Je vais à leau cinéma. Et toi ?')
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
})

test('finish during recording stops listening, then edit restores teaching controls', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Je parle français.']))
  const review = page.locator('.review')
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(review).toHaveText('Je parle français.')
  await expect(review).not.toBeEditable()
  await expect(page.getByText('Listening', { exact: true })).toHaveCount(0)
  await page.evaluate(() => window.fake.emit(['Je parle français.', 'Suite.']))
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(review).toBeEditable()
  await expect(review).toHaveText('Je parle français.')
  await expect(page.getByRole('button', { name: 'Correct', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

const film = "J'ai beaucoup aimé le film."

async function reviewed(page: Page, text = 'Bonjour. ' + film + ' Et toi ?') {
  await page.goto('/')
  await page.getByRole('textbox').fill(text)
  await page.getByText('Review text').click()
  return page.locator('.review')
}

test('typing over a selection opens a window, and saving it is one undo step', async ({ page }, info) => {
  const review = await reviewed(page)
  const { dialog, box } = windowOf(page)
  const wording = await review.textContent()
  await select(review, 'beaucoup aimé')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Select text and type to reformulate.')).toBeVisible()
  await page.keyboard.type('adoré')
  await expect(box).toBeFocused()
  await expect(box).toHaveValue("J'ai adoré le film.")
  await expect(box).toHaveAttribute('lang', 'fr')
  await expect(review).toHaveText(wording!)
  const highlighted = () => page.evaluate(() => [...CSS.highlights.get('reformulating') ?? []].map(String))
  expect(await highlighted()).toEqual([film])
  expect(await review.evaluate(el => getComputedStyle(el, '::highlight(reformulating)').backgroundColor)).toBe('rgb(220, 217, 255)')
  await page.screenshot({ path: info.outputPath('window.png') })
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  expect(await highlighted()).toEqual([])
  const alternative = review.locator('.rewritten')
  await expect(alternative).toHaveText("J'ai adoré le film.")
  await expect(review.locator('del,ins')).toHaveCount(0)
  await expect(review).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect(alternative).toHaveCount(0)
  await page.keyboard.press('Control+Shift+z')
  await expect(alternative).toHaveText("J'ai adoré le film.")
  await page.keyboard.type(' Vraiment.')
  await expect(review).toContainText('le film.Vraiment. Et toi ?')
  await expect(alternative).toHaveText("J'ai adoré le film.")
  await select(review, 'toi')
  await page.keyboard.type('vous')
  expect(await highlighted()).toEqual(['Vraiment. Et toi ?'])
})

test('deleting, cutting or breaking a selection stays a correction', async ({ page }) => {
  const review = await reviewed(page)
  for (const key of ['Delete', 'Control+x', 'Enter']) {
    await select(review, 'beaucoup')
    await page.keyboard.press(key)
    await expect(review.locator('del')).toContainText('beaucoup')
    await expect(windowOf(page).dialog).toHaveCount(0)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(review.locator('del')).toHaveCount(0)
  }
  // A spelling suggestion replaces a selection too.
  await select(review, 'beaucoup')
  await review.evaluate(el => el.dispatchEvent(new InputEvent('beforeinput',
    { inputType: 'insertReplacementText', data: 'vraiment', bubbles: true, cancelable: true })))
  await expect(windowOf(page).dialog).toHaveCount(0)
})

test('pasted text, a dead key and the accent menu keep their accents', async ({ page, context }) => {
  const review = await reviewed(page)
  const { dialog, box } = windowOf(page)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => navigator.clipboard.writeText('été\r\nravi par'))
  await select(review, 'beaucoup aimé')
  await page.keyboard.press('Control+v')
  await expect(box).toHaveValue("J'ai été\nravi par le film.")
  await page.keyboard.press('Escape')

  const keys = await context.newCDPSession(page)
  const compose = (text: string, range = {}) =>
    keys.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length, ...range })
  await select(review, 'beaucoup aimé')
  await compose('^')
  await expect(dialog).toHaveCount(0)
  await keys.send('Input.insertText', { text: 'ê' })
  await page.keyboard.type('tre')
  await expect(box).toHaveValue("J'ai être le film.")
  await expect(review.locator('del,ins')).toHaveCount(0)
  await expect(review).toContainText(film)
  await compose('´')
  await box.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await box.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  await keys.send('Input.insertText', { text: 'é' })
  await expect(box).toHaveValue("J'ai êtreé le film.")
  await page.keyboard.press('Escape')

  await select(review, 'beaucoup aimé')
  await compose('^')
  await compose('')
  await expect(dialog).toHaveCount(0)
  await expect(review).toHaveText('Bonjour. ' + film + ' Et toi ?')
  await page.keyboard.type(' hier')
  await expect(review).toContainText("J'ai beaucoup aimé hier le film.")
  await page.getByRole('button', { name: 'Undo' }).click({ clickCount: 5 })
  await expect(review).toHaveText('Bonjour. ' + film + ' Et toi ?')

  // The space between two sentences belongs to neither, so this corrects.
  await select(review, ' ')
  await compose('^')
  await keys.send('Input.insertText', { text: 'ê' })
  await expect(dialog).toHaveCount(0)
  await expect(review.locator('ins')).toContainText('ê')
  await page.getByRole('button', { name: 'Undo' }).click()

  // Holding a key on a Mac: the letter before the caret is selected and replaced.
  await select(review, ' toi')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type(' e')
  const end = await review.evaluate(el => {
    const range = getSelection()!.getRangeAt(0).cloneRange()
    range.setStart(el, 0)
    return range.toString().length
  })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await compose('è', { replacementStart: end - 1, replacementEnd: end })
  await keys.send('Input.insertText', { text: 'è' })
  await expect(dialog).toHaveCount(0)
  await expect(review.locator('ins')).toHaveText('è')
  await select(review, 'è')
  await page.keyboard.type('ê')
  await expect(box).toHaveValue('Et toi ê ?')
})

test('Done, clicking away and Tab save the window, and Escape discards it', async ({ page }) => {
  const review = await reviewed(page)
  const { dialog, box } = windowOf(page)
  const alternative = review.locator('.rewritten')
  const attempt = async (typed: string, finish: () => Promise<unknown>) => {
    await select(review, 'beaucoup aimé')
    await page.keyboard.type(typed)
    await finish()
    await expect(dialog).toHaveCount(0)
  }
  await attempt('adoré', () => page.keyboard.press('Escape'))
  await expect(alternative).toHaveCount(0)
  await expect(review).toBeFocused()
  await attempt('adoré', () => dialog.getByRole('button', { name: 'Done' }).click())
  await expect(alternative).toHaveText("J'ai adoré le film.")
  await expect(review).toBeFocused()
  await attempt('vu', () => page.getByRole('heading', { name: 'Transcript' }).click())
  await expect(alternative).toHaveText("J'ai vu le film.")
  await expect(review).not.toBeFocused()
  await attempt('revu', async () => {
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeFocused()
    await page.keyboard.press('Tab')
  })
  await expect(alternative).toHaveText("J'ai revu le film.")
  await attempt('détesté', () => page.keyboard.press('Shift+Tab'))
  await expect(alternative).toHaveText("J'ai détesté le film.")
  await expect(review).toBeFocused()

  await select(review, 'beaucoup aimé')
  await page.keyboard.type('aimé')
  await dialog.getByText('Enter to save').click()
  // Another browser window takes the focus but leaves the box active.
  await box.dispatchEvent('focusout')
  await page.keyboard.type(' un peu')
  await expect(box).toHaveValue("J'ai aimé un peu le film.")
})

test('a click in the transcript saves the window and lands where it was aimed', async ({ page }) => {
  const review = await reviewed(page, 'Un. Deux.\n\n\n\n\n\n\nTrois ans. Et toi ?')
  const { dialog, box } = windowOf(page)
  await reformulate(review, 'toi', 'vous')
  const aim = async (text: string, button: 'left' | 'right') => {
    const { left, y } = await spot(review, text)
    await page.mouse.click(left, y, { button })
  }
  await select(review, 'Un')
  await page.keyboard.type('Uni')
  await aim('ans.', 'left')
  await expect(review.locator('.rewritten')).toHaveText(['Uni.', 'Et vous ?'])
  await page.keyboard.type('beaux ')
  await expect(review.locator('ins')).toHaveText('beaux')
  await expect(review).toContainText('Trois beaux ans.')
  await select(review, 'Un')
  await page.keyboard.type('Une')
  await aim('ans.', 'right')
  await expect(review.locator('.rewritten')).toHaveText(['Une.', 'Et vous ?'])
  await page.keyboard.type('longs ')
  await expect(review).toContainText('Trois beaux longs ans.')
  await select(review, 'Deux')
  await page.keyboard.type('2')
  await review.getByRole('button', { name: 'Et vous ?' }).click()
  await expect(review.locator('.rewritten')).toHaveText(['Une.', '2.', 'Et vous ?'])
  await expect(box).toHaveValue('Et vous ?')
  await page.keyboard.type(' Bien ?')
  await review.getByRole('button', { name: 'Une.' }).click({ button: 'right' })
  await expect(review.locator('.rewritten')).toHaveText(['Une.', '2.', 'Et vous ? Bien ?'])
  await expect(dialog).toHaveCount(0)
  // A click from a script moves no focus.
  await review.getByRole('button', { name: 'Une.' }).click()
  await page.keyboard.type(' Voilà.')
  await review.getByRole('button', { name: '2.' }).dispatchEvent('click')
  await expect(box).toHaveValue('2.')
  await expect(box).toBeFocused()
  await expect(review.locator('.rewritten')).toHaveText(['Une. Voilà.', '2.', 'Et vous ? Bien ?'])
})

test('a selection dragged while the window is open is reformulated next', async ({ page }) => {
  const review = await reviewed(page, film + '\n\n\n\n\n\nHier, je suis allé au marché.\nQuestion facile. Oui.')
  const { box } = windowOf(page)
  await drag(review, 'facile')
  await page.keyboard.type('dure')
  await drag(review, 'beaucoup aimé')
  await page.keyboard.type('adoré')
  await expect(box).toHaveValue("J'ai adoré le film.")
  // Saving that one moves the lines below it, but not from under the pointer.
  await drag(review, 'au marché')
  await page.keyboard.type('à la gare')
  await expect(box).toHaveValue('Hier, je suis allé à la gare.')
  await page.keyboard.press('Enter')
  await expect(review.locator('.rewritten')).toHaveText(["J'ai adoré le film.", 'Hier, je suis allé à la gare.', 'Question dure.'])
  await expect(review.locator('del,ins')).toHaveCount(0)
})

test('a key held down to open or close the window does nothing more', async ({ page }) => {
  const review = await reviewed(page)
  const { dialog, box } = windowOf(page)
  const hold = async (key: string) => {
    for (let i = 0; i < 3; i++) await page.keyboard.down(key)
    await page.keyboard.up(key)
  }
  const saved = 'Bonjour. ' + film + " ReformulationJ'ai ooo le film.Et toi ?"
  await select(review, 'beaucoup aimé')
  await hold('o')
  await expect(box).toHaveValue("J'ai ooo le film.")
  await hold('Enter')
  await expect(dialog).toHaveCount(0)
  expect(await review.textContent()).toBe(saved)
  for (const key of ['Enter', 'Space']) {
    await review.focus()
    await page.keyboard.press('Tab')
    await hold(key)
    await expect(box).toHaveValue("J'ai ooo le film.")
    await page.keyboard.press('Tab')
    await hold('Enter')
    await expect(dialog).toHaveCount(0)
    expect(await review.textContent()).toBe(saved)
  }
  await select(review, 'toi')
  await page.keyboard.press('ArrowRight')
  await hold('o')
  await expect(review.locator('ins')).toHaveText('toiooo')
})

test('a saved alternative opens from the mouse and the keyboard, and only where it can change', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  const review = page.locator('.review')
  const { dialog, box } = windowOf(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const line = review.locator('.alternative')
  await line.click()
  await expect(box).toHaveValue("Le film m'a beaucoup plu.")
  await page.keyboard.type(' Et toi ?')
  await page.keyboard.press('Enter')
  await expect(line).toContainText("Le film m'a beaucoup plu. Et toi ?")
  await button('Undo').click()
  for (const key of ['Enter', 'Space']) {
    await review.focus()
    await page.keyboard.press('Tab')
    await expect(line).toBeFocused()
    await page.keyboard.press(key)
    await expect(box).toHaveValue("Le film m'a beaucoup plu.")
    // Nothing changed, so there is nothing to undo and the redo stays.
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
  }
  await button('Redo').click()
  await expect(line).toContainText('Et toi ?')
  await line.click()
  await box.fill('')
  await button('Done').click()
  await expect(line).toHaveCount(0)
  await button('Undo').click()
  await button('Finish').click()
  await line.click()
  await review.press('Tab')
  await expect(line).not.toBeFocused()
  await expect(dialog).toHaveCount(0)
})

test('undo in the window is its own and stops at the text it opened with', async ({ page }) => {
  const review = await reviewed(page)
  const { box } = windowOf(page)
  await select(review, 'toi')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type(' alors')
  await select(review, 'beaucoup aimé')
  await page.keyboard.type('ado')
  for (let i = 0; i < 6; i++) await page.keyboard.press('Control+z')
  await expect(box).toHaveValue("J'ai a le film.")
  await expect(box).toBeFocused()
  await expect(review.locator('ins')).toHaveText('alors')
  for (let i = 0; i < 6; i++) await page.keyboard.press('Control+Shift+z')
  await expect(box).toHaveValue("J'ai ado le film.")
})

// Recording starts or fails late, once the browser decides.
async function slowSpeech(page: Page) {
  await page.addInitScript(() => {
    class SlowRecognition {
      static available() {
        return new Promise((resolve, reject) => Object.assign(window, {
          decide: (allowed: boolean) => allowed ? resolve('available') : reject(new Error('No microphone.')),
        }))
      }
      processLocally = false
      onstart!: () => void
      onend!: () => void
      start() { this.onstart() }
      stop() { this.onend() }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: SlowRecognition })
  })
  return (allowed: boolean) => page.evaluate(allowed =>
    (window as unknown as { decide(allowed: boolean): void }).decide(allowed), allowed)
}

test('leaving the review with the window open keeps what was typed', async ({ page }) => {
  const decide = await slowSpeech(page)
  await page.addInitScript(() => { window.print = () => window.dispatchEvent(new Event('beforeprint')) })
  const review = await reviewed(page)
  const { dialog } = windowOf(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const alternative = review.locator('.rewritten')
  const printed = page.locator('.print-only .alternative')
  const write = async (typed: string) => {
    await select(review, 'beaucoup aimé')
    await page.keyboard.type(typed)
    await expect(dialog).toBeVisible()
  }
  await write('adoré')
  await button('Finish').click()
  await expect(review).not.toBeEditable()
  await expect(alternative).toHaveText("J'ai adoré le film.")
  await button('Edit').click()
  await write('vu')
  await button('Next page').click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await button('Previous page').click()
  await expect(alternative).toHaveText("J'ai vu le film.")
  await write('revu')
  await button('Original').click()
  await expect(dialog).toHaveCount(0)
  await button('Corrections').click()
  await expect(alternative).toHaveText("J'ai revu le film.")
  await write('raté')
  await button('Undo').click()
  await expect(alternative).toHaveText("J'ai revu le film.")
  await button('Redo').click()
  await expect(alternative).toHaveText("J'ai raté le film.")
  await write('filmé')
  await button('Export PDF').click()
  await button('Print').click()
  await expect(printed).toContainText("J'ai filmé le film.")
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await write('fini')
  await page.keyboard.press('Control+p')
  await page.evaluate(() => window.print())
  await expect(printed).toContainText("J'ai fini le film.")
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await button('Start recording').click()
  await write('commencé')
  // Behind another tab, the page hears of no focus change.
  await page.evaluate(() => addEventListener('focusout', event => event.stopImmediatePropagation(), true))
  await decide(true)
  await expect(page.getByText('Listening', { exact: true })).toBeVisible()
  await button('Stop').click()
  await expect(alternative).toHaveText("J'ai commencé le film.")
})

test('recording that starts late leaves the focus on Stop', async ({ page }) => {
  const decide = await slowSpeech(page)
  await reviewed(page)
  await page.getByRole('button', { name: 'Start recording' }).press('Enter')
  await page.keyboard.press('Tab')
  await decide(true)
  await expect(page.getByText('Listening', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.review')).toBeVisible()
})

test('the window stays beside its sentence and inside a small screen', async ({ page }, info) => {
  const decide = await slowSpeech(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const review = await reviewed(page, Array.from({ length: 40 }, (_, i) => 'Voici la phrase numéro ' + (i + 1) + '.').join(' '))
  const { dialog, box } = windowOf(page)
  const place = () => page.evaluate(() => {
    const { top, bottom } = ([...CSS.highlights.get('reformulating')!][0] as Range).getBoundingClientRect()
    const window = document.querySelector('[role=dialog][aria-label=Reformulation]')!.getBoundingClientRect()
    return { above: top - window.bottom, below: window.top - bottom, left: window.left, right: window.right }
  })
  const field = (await review.boundingBox())!
  await select(review, 'numéro 5')
  await page.keyboard.type('cinq')
  expect((await place()).below).toBeCloseTo(8, 0)
  await page.screenshot({ path: info.outputPath('mobile-window.png') })
  await review.evaluate(el => { el.scrollTop = 60 })
  await expect.poll(async () => (await place()).below).toBeCloseTo(8, 0)
  await page.keyboard.press('Escape')
  await review.evaluate(el => { el.scrollTop = 0 })
  await select(review, 'numéro 15')
  await page.keyboard.type('quinze')
  expect((await place()).above).toBeCloseTo(8, 0)
  await box.press('Shift+Enter')
  await box.press('Shift+Enter')
  await box.press('Shift+Enter')
  expect((await place()).above).toBeCloseTo(8, 0)
  const { left, right } = await place()
  expect(left).toBeGreaterThanOrEqual(0)
  expect(right).toBeLessThanOrEqual(390)
  await page.setViewportSize({ width: 390, height: 640 })
  await expect.poll(async () => {
    const { y, height } = (await dialog.boundingBox())!
    return y >= 0 && y + height <= 640
  }).toBe(true)
  await page.setViewportSize({ width: 900, height: 844 })
  await expect.poll(async () => (await place()).below).toBeCloseTo(8, 0)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await review.boundingBox()).toEqual(field)
  // The sentence can scroll out of the field, but the window stays at its edge.
  await review.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(async () => (await dialog.boundingBox())!.y).toBeCloseTo(field.y + 8, 0)
  await review.press('Control+a')
  await page.keyboard.type('Z')
  await expect(box).toHaveValue('Z')
  await box.fill('Long.\n'.repeat(30))
  const { y, height } = (await dialog.boundingBox())!
  expect(y).toBeGreaterThanOrEqual(0)
  expect(y + height).toBeLessThanOrEqual(844)
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => [scrollX, scrollY, document.documentElement.scrollWidth])).toEqual([0, 0, 390])
  // A notice above the transcript pushes it down.
  await page.getByRole('button', { name: 'Start recording' }).click()
  await select(review, 'numéro 5')
  await review.evaluate(el => { el.scrollTop = 0 })
  await page.keyboard.type('cinq')
  await decide(false)
  await expect(page.getByRole('alert')).toBeVisible()
  expect((await review.boundingBox())!.y).toBeGreaterThan(field.y)
  await expect.poll(async () => (await place()).below).toBeCloseTo(8, 0)
})
