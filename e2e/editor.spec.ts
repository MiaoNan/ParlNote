import { configure, mockGemini } from './gemini'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

async function navigationKey(page: Page, key: 'Control+Home' | 'Home' | 'End') {
  if (!await page.evaluate(() => navigator.platform.startsWith('Mac'))) return key
  return { 'Control+Home': 'Meta+ArrowUp', Home: 'Meta+ArrowLeft', End: 'Meta+ArrowRight' }[key]
}

// Track changes, Preview and Show markup are switches.
const tracking = (page: Page) => page.getByRole('switch', { name: 'Track changes' })
const previewing = (page: Page) => page.getByRole('switch', { name: 'Preview' })
const markup = (page: Page) => page.getByRole('switch', { name: 'Show markup' })
const correctionHint = (page: Page) => page.getByText('Mark corrections · Select text to reformulate.')

async function select(review: Locator, text: string) {
  await review.evaluate(async (el: HTMLElement, text) => {
    const nodes: { node: Text; start: number; end: number }[] = []
    let length = 0
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (node.parentElement!.closest('[data-static]')) continue
      const content = node.textContent!
      nodes.push({ node, start: length, end: length + content.length })
      length += content.length
    }
    const at = nodes.map(n => n.node.textContent!).join('').indexOf(text)
    if (at < 0) throw new Error('No such wording: ' + text)
    const locate = (offset: number, opening = false) => {
      const hit = nodes.find(n => (opening ? offset < n.end : offset <= n.end))!
      return [hit.node, offset - hit.start] as const
    }
    el.focus()
    getSelection()!.setBaseAndExtent(...locate(at, true), ...locate(at + text.length))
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
  await tracking(page).check()
  const review = page.locator('.review')
  await expect(review).toBeEditable()
  await expect(text).toHaveCount(1)
  await correct(review, 'à le', 'au')
  await expect(page.locator('del')).toHaveText('à le')
  await expect(page.locator('ins')).toHaveText('au')
  await previewing(page).check()
  await expect(review).toHaveText("Je vais au cinéma. J'ai beaucoup aimé le film.")
  await expect(review.locator('del,ins')).toHaveCount(0)
  await expect(review).not.toBeEditable()
  await markup(page).check()
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
  await expect(review).not.toBeEditable()
  await previewing(page).uncheck()
  await expect(review).toBeEditable()
  await expect(review.locator('ins')).toHaveText('au')
  await reformulate(review, "J'ai beaucoup aimé le film.", "Le film m'a beaucoup plu.")
  await expect(page.locator('.notes .rewritten')).toHaveText("Le film m'a beaucoup plu.")
  await page.screenshot({ path: info.outputPath('review.png') })
  await page.getByLabel('Undo', { exact: true }).click()
  await expect(page.locator('.notes .rewritten')).toHaveCount(0)
  await expect(review.locator('ins')).toHaveText('au')
  await tracking(page).uncheck()
  await expect(text).toHaveValue("Je vais à le cinéma. J'ai beaucoup aimé le film.")
  await text.fill("Bonjour ! Je vais à le cinéma. J'ai beaucoup aimé le film.")
  await tracking(page).check()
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
  await page.getByLabel('Recognition mode').selectOption('local')
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
}

// The real dialog copies the page right after beforeprint. Keep the text it would copy.
async function fakePrint(page: Page) {
  await page.evaluate(() => {
    window.handouts = []
    window.print = () => {
      window.dispatchEvent(new Event('beforeprint'))
      window.handouts.push(document.querySelector('.print-only')?.textContent ?? '')
    }
  })
}

const handouts = (page: Page) => page.evaluate(() => window.handouts)
const recorder = (page: Page) => page.locator('.recording > button')

declare global {
  interface Window {
    fake: {
      emit(texts: string[], interim?: string): void
      onstart(): void
      onend(): void
      onerror(e: { error: string }): void
    }
    handouts: string[]
    proceed(value: unknown): void
    setup: { available(): Promise<string>; install(): Promise<boolean>; settle(status: string): void; starts: number }
  }
}

// Each test decides how the capability check and the pack setup turn out.
async function fakeSetup(page: Page) {
  await page.addInitScript(() => {
    class FakeSetup {
      static available() { return window.setup.available() }
      static install() { return window.setup.install() }
      processLocally = false
      onstart!: () => void
      start() {
        window.setup.starts++
        this.onstart()
      }
      abort() {}
    }
    Object.assign(window, {
      SpeechRecognition: FakeSetup,
      setup: { available: async () => 'available', install: async () => true, starts: 0 },
    })
  })
  await page.goto('/')
  await page.getByLabel('Recognition mode').selectOption('local')
}

const record = (page: Page) => page.locator('.recording .primary')
const incomplete = 'The last phrase may be incomplete.'

test('one live field keeps selection, scroll, undo and baseline across pause and resume', async ({ page }, info) => {
  await fakeSpeech(page)
  const input = page.getByRole('textbox', { name: 'Transcript' })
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
  await expect(page.locator('.stamp,.row,.intent,[aria-label="Show markup"],del,ins')).toHaveCount(0)
  await input.press('Control+z')
  await expect(input).toHaveValue(content.replace('Bordeaux', 'Paris'))
  await input.press('Control+Shift+z')
  await expect(input).toHaveValue(content)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.locator('textarea.manuscript')).toHaveValue(content)
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.locator('.review')).toHaveCount(0)
  await input.fill(content + '\nOui.')
  await page.evaluate(() => window.fake.emit(['Non.']))
  // The field shows a line break twice, the document has it once.
  await expect(input).toHaveValue(content + '\n\nOui. Non.')
  await page.screenshot({ path: info.outputPath('dictation.png') })
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(input).toHaveValue(content + "\n\nOui. Non.")
  await expect(page.locator('del,ins')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toBeEditable()
  await expect(tracking(page)).not.toBeChecked()
})

test('a dictated phrase deleted by the teacher does not come back with the next one', async ({ page }) => {
  await fakeSpeech(page)
  const input = page.getByRole('textbox', { name: 'Transcript' })
  await page.evaluate(() => window.fake.emit(['Mauvaise phrase.']))
  await expect(input).toHaveValue('Mauvaise phrase.')
  await input.fill('')
  await page.evaluate(() => window.fake.emit(['Mauvaise phrase.', 'Bonjour.']))
  await expect(input).toHaveValue('Bonjour.')
})

test('an early phrase stays editable while speech arrives in 1,000 sentences', async ({ page }) => {
  await fakeSpeech(page)
  const heard = Array.from({ length: 1000 }, (_, i) => `Voici la phrase numéro ${i + 1}.`)
  heard[1] = 'Je vais à Paris.'
  heard[2] = 'On va à le marché.'
  const emit = (texts: string[], interim: string) =>
    page.evaluate(([texts, interim]) => window.fake.emit(texts, interim), [texts, interim] as const)
  const said = [heard.join(' '), 'Merci.', 'Salut.', 'Salut.']
  await emit(said.slice(0, 1), 'Et')
  const input = page.getByRole('textbox', { name: 'Transcript' })
  await expect(input).toHaveValue(said[0])
  await input.evaluate((t: HTMLTextAreaElement) => {
    const start = t.value.indexOf('Paris')
    t.focus()
    t.setSelectionRange(start, start + 5)
  })
  await emit(said.slice(0, 2), 'Et puis')
  await expect(input).toHaveValue(said.slice(0, 2).join(' '))
  await page.keyboard.insertText('Bordeaux')
  const state = () => input.evaluate((t: HTMLTextAreaElement) =>
    [t.value.slice(t.selectionStart, t.selectionEnd), t.selectionDirection, t.scrollTop, document.activeElement === t])
  await input.evaluate((t: HTMLTextAreaElement) => {
    const end = t.selectionEnd
    t.setSelectionRange(end - 8, end, 'backward')
    t.scrollTop = 30
  })
  await emit(said.slice(0, 3), 'Encore')
  await emit(said, 'Encore une')
  await expect(page.getByText('Encore une')).toBeVisible()
  const fixed = said.join(' ').replace('Paris', 'Bordeaux')
  await expect(input).toHaveValue(fixed)
  expect(await state()).toEqual(['Bordeaux', 'backward', 30, true])
  await page.keyboard.press('Control+z')
  await expect(input).toHaveValue(said.join(' '))
  await page.keyboard.press('Control+Shift+z')
  await expect(input).toHaveValue(fixed)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await tracking(page).check()
  const review = page.locator('.review')
  await expect(review).toHaveText(fixed)
  await correct(review, 'à le', 'au')
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
  await expect(review).toContainText('numéro 1000. Merci. Salut. Salut.')
})

test('pausing and resuming a long transcript stays in place, and offers its end when that is out of sight', async ({ page }) => {
  await fakeSpeech(page)
  const pause = page.getByRole('button', { name: 'Pause', exact: true })
  const start = page.getByRole('button', { name: /^(Start recording|Resume)$/ })
  const input = page.locator('textarea.manuscript')
  const jump = page.getByRole('button', { name: 'Jump to latest' })
  await page.evaluate(() => window.fake.emit(['Bonjour.']))
  await pause.click()
  await start.click()
  await expect(input).toHaveValue('Bonjour.')
  await expect(jump).toHaveCount(0)
  await page.evaluate(() => window.fake.emit(['Encore une phrase. '.repeat(200)]))
  const surface = input
  const left = (field: Locator) => field.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)
  expect(await left(input)).toBeLessThan(1)
  await pause.click()
  expect(await left(surface)).toBeLessThan(1)
  await start.click()
  expect(await left(input)).toBeLessThan(1)
  await expect(jump).toHaveCount(0)
  await pause.click()
  await surface.evaluate(el => { el.scrollTop = 500 })
  await start.click()
  await expect(jump).toBeVisible()
  expect(await input.evaluate(el => el.scrollTop)).toBeCloseTo(500, -1)
  await jump.click()
  await expect(jump).toHaveCount(0)
  await pause.click()
  await surface.evaluate(el => { el.scrollTop = 0 })
  await start.click()
  await expect(jump).toBeVisible()
  await input.press('ControlOrMeta+a')
  await page.keyboard.type('Oui.')
  await expect(input).toHaveValue('Oui.')
  await expect(jump).toHaveCount(0)
})

test('switching Track changes or Preview keeps the place in a long transcript', async ({ page }) => {
  await page.goto('/')
  const input = page.locator('textarea.manuscript')
  const surface = page.locator('.review-surface')
  const top = (field: Locator) => field.evaluate(el => el.scrollTop)
  await input.fill(Array.from({ length: 80 }, (_, i) => `Voici la phrase numéro ${i + 1}.`).join(' '))
  await input.evaluate(el => { el.scrollTop = 300 })
  await tracking(page).check()
  expect(await top(surface)).toBeCloseTo(300, -1)
  await previewing(page).check()
  expect(await top(surface)).toBeCloseTo(300, -1)
  await previewing(page).uncheck()
  await tracking(page).uncheck()
  expect(await top(input)).toBeCloseTo(300, -1)
  await previewing(page).check()
  expect(await top(surface)).toBeCloseTo(300, -1)
})

test('the caret stays at its word when Track changes is switched', async ({ page }) => {
  const review = await reviewed(page, 'Je vais à le cinéma. Il est tard.')
  const input = page.locator('textarea.manuscript')
  await correct(review, 'à le', 'au')
  await select(review, 'est tard')
  await page.keyboard.press('ArrowLeft')
  await tracking(page).click()
  await expect(input).toBeFocused()
  await page.keyboard.type('X')
  await expect(input).toHaveValue('Je vais à le cinéma. Il Xest tard.')
  await tracking(page).click()
  await expect(review).toBeFocused()
  await page.keyboard.type('Y')
  await expect(review.locator('ins').last()).toContainText('XY')
  await expect(page.getByText('Question 1', { exact: true })).toBeVisible()
})

// Outside the transcript, the next letters would be shortcuts, such as N for a new page.
test('after a click on Undo or an undo that empties the page, the next letters are text', async ({ page }) => {
  await fakeSpeech(page)
  const input = page.locator('textarea.manuscript')
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await input.click()
  await page.keyboard.type('Une')
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.keyboard.type(' nuit')
  await expect(input).toHaveValue('Un nuit')
  // A click that opens the preview and one that ends it.
  await previewing(page).click()
  await expect(page.locator('.review')).toHaveText('Un nuit')
  await previewing(page).click()
  await page.keyboard.type(' noire')
  await expect(input).toHaveValue('Un nuit noire')
  await input.fill('')
  await page.keyboard.type('Un')
  const undo = (await page.getByRole('button', { name: 'Undo' }).boundingBox())!
  for (let i = 0; i < 30; i++) await page.mouse.click(undo.x + 10, undo.y + 10)
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled()
  await page.keyboard.type('Un nuit')
  await expect(input).toHaveValue('Un nuit')

  await tracking(page).check()
  await page.locator('.review').click()
  for (const _ of 'Un nuit.') await page.keyboard.press('ControlOrMeta+z')
  await expect(input).toBeFocused()
  await page.keyboard.type('Rien')
  await expect(input).toHaveValue('Rien')
  await expect(page.getByText('Question 1', { exact: true })).toBeVisible()
  await expect(recorder(page)).toHaveAccessibleName('Resume')
})

test('Undo puts the caret where the text changes and brings it into view', async ({ page }) => {
  await page.goto('/')
  const input = page.locator('textarea.manuscript')
  await input.fill('Je suis allé au marché.')
  await input.evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(12, 12) })
  for (const _ of ' hier') await page.keyboard.press('x')
  for (const _ of ' hier') await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.type(' hier')
  await expect(input).toHaveValue('Je suis allé hier au marché.')
  await input.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.type(' Oui')
  await expect(input).toHaveValue('Je suis allé hier au marché. Oui')

  await tracking(page).check()
  const review = page.locator('.review')
  await select(review, 'au marché')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('X')
  await page.keyboard.press(await navigationKey(page, 'End'))
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.type('Y')
  await expect(review.locator('ins')).toHaveText('Yau')

  await tracking(page).uncheck()
  await input.fill('Voici une phrase. '.repeat(120))
  await input.evaluate((el: HTMLTextAreaElement) => { el.setSelectionRange(5, 5) })
  await page.keyboard.type('X')
  await input.evaluate((el: HTMLTextAreaElement) => { el.setSelectionRange(el.value.length, el.value.length); el.scrollTop = el.scrollHeight })
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => input.evaluate(el => el.scrollTop)).toBeLessThan(40)

  // What is in view already stays where it is, also below an empty line.
  await input.fill(Array.from({ length: 15 }, (_, i) => `Ligne ${i + 1}.`).join('\n\n'))
  await tracking(page).check()
  await select(review, 'Ligne 9.')
  await page.keyboard.press('ArrowLeft')
  const surface = page.locator('.review-surface')
  await surface.evaluate(el => {
    el.scrollTop += getSelection()!.getRangeAt(0).getBoundingClientRect().top - el.getBoundingClientRect().top - 100
  })
  const top = await surface.evaluate(el => el.scrollTop)
  expect(top).toBeGreaterThan(50)
  await page.keyboard.type('X')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(review.locator('ins')).toHaveCount(0)
  expect(await surface.evaluate(el => el.scrollTop)).toBe(top)
})

test('Escape leaves the question and keeps it, and Undo there never changes the transcript', async ({ page }) => {
  await page.goto('/')
  const question = page.getByRole('textbox', { name: 'Question prompt' })
  const input = page.locator('textarea.manuscript')
  await input.click()
  await page.keyboard.type('Oui')
  await question.click()
  await page.keyboard.type('Où')
  await page.keyboard.press('Escape')
  await expect(question).not.toBeFocused()
  await expect(question).toHaveValue('Où')

  await question.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' va')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(question).not.toHaveValue('')
  for (let i = 0; i < 6; i++) await page.keyboard.press('ControlOrMeta+z')
  await expect(question).toHaveValue('')
  await expect(question).toBeFocused()
  await expect(input).toHaveValue('Oui')
})

test('shortcuts work after choosing in a menu and in the question of the preview', async ({ page }) => {
  await fakeSpeech(page)
  await page.reload()
  const language = page.getByLabel('Recognition language')
  await language.focus()
  await language.selectOption('en-US')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByText('Question 1', { exact: true })).toBeVisible()
  await language.selectOption('fr-FR')
  await language.focus()
  await page.keyboard.press('r')
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await page.evaluate(() => window.fake.emit(['Bonjour.']))
  await page.keyboard.press('r')
  await previewing(page).check()
  await page.getByRole('textbox', { name: 'Question prompt' }).click()
  await page.keyboard.press('t')
  await expect(markup(page)).toBeChecked()
})

test('turning the wheel over the question or a short transcript moves the page', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 560 })
  await page.goto('/')
  for (const field of ['#question-text', 'textarea.manuscript']) {
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.locator(field).hover()
    await page.mouse.wheel(0, 120)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(20)
  }
})

test('turning a page from the keyboard keeps the focus on its arrow', async ({ page }) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  for (const answer of ['Un.', 'Deux.', 'Trois.']) {
    await page.locator('textarea.manuscript').fill(answer)
    if (answer !== 'Trois.') await button('New page').click()
  }
  await button('Previous page').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await expect(button('Previous page')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Question 1', { exact: true })).toBeVisible()
})

for (const width of [1366, 820, 390]) {
  test(`a notice that recording has ended does not move the switches at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await fakeSpeech(page)
    await page.evaluate(() => window.fake.emit(['Bonjour.']))
    const places = () => page.evaluate(() => ['.mode-toggle', '.writing'].map(name =>
      Math.round(document.querySelector(name)!.getBoundingClientRect().top)))
    const start = await places()
    await page.evaluate(() => window.fake.onend())
    await expect(page.getByRole('alert')).toHaveText('Recognition ended. Continue when you’re ready.')
    await expect(tracking(page)).toBeChecked()
    expect(await places()).toEqual(start)
    // The hint about marks comes back with the first edit.
    const hint = correctionHint(page)
    await expect(hint).toBeHidden()
    await page.locator('.review').press('End')
    await page.keyboard.type(' Oui')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(hint).toBeVisible()
    expect(await places()).toEqual(start)
  })
}

test('the words being recognized stay on screen until Pause has turned them into text', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => {
    Object.assign(window.fake, { stop() {} })
    window.fake.emit(['Bonjour.'], 'je vais')
  })
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pausing…')
  await expect(page.locator('.live')).toHaveText('je vais')
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.', 'Je vais bien.'])
    window.fake.onend()
  })
  await expect(page.locator('.live')).toHaveCount(0)
  await expect(page.locator('textarea.manuscript')).toHaveValue('Bonjour. Je vais bien.')
})

test('undoing Clear example brings back its marks', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').dblclick()
  const marks = page.locator('.review ins, .notes .alternative')
  await expect(marks).toHaveCount(5)
  await page.getByRole('button', { name: 'Clear example' }).dblclick()
  await expect(page.locator('textarea.manuscript')).toHaveValue('')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(marks).toHaveCount(5)
  await expect(tracking(page)).toBeChecked()
  // Undo of a word in the question brings back no text, so nothing to mark either.
  await page.getByRole('button', { name: 'Clear example' }).click()
  await page.getByRole('textbox', { name: 'Question prompt' }).click()
  await page.keyboard.type('x')
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.locator('textarea.manuscript').click()
  await page.keyboard.type('Bonjour')
  await expect(page.locator('textarea.manuscript')).toHaveValue('Bonjour')
  await expect(tracking(page)).not.toBeChecked()
  await page.getByRole('button', { name: 'New Session' }).click()
  await page.getByText('Try example').click()

  await tracking(page).uncheck()
  await page.locator('textarea.manuscript').press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('textarea.manuscript')).not.toHaveValue('')
  await expect(tracking(page)).not.toBeChecked()
})

test('a click on Undo or a switch keeps the word that is being composed, and the phrases after it', async ({ page, context }) => {
  await fakeSpeech(page)
  const input = page.locator('textarea.manuscript')
  const keys = await context.newCDPSession(page)
  const compose = (text: string) => keys.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  await page.evaluate(() => window.fake.emit(['Bonjour.']))
  await input.press(await navigationKey(page, 'End'))
  await page.keyboard.type(' Oui')
  await compose('^')
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.evaluate(() => window.fake.emit(['Bonjour.', 'Merci.']))
  await expect(input).toHaveValue('Bonjour. Oui Merci.')

  await recorder(page).click()
  await expect(tracking(page)).not.toBeChecked()
  await input.press(await navigationKey(page, 'End'))
  await compose(' bi')
  await tracking(page).click()
  await expect(page.locator('.review')).toHaveText('Bonjour. Oui Merci. bi')
  await compose('en')
  await tracking(page).click()
  await tracking(page).click()
  await expect(page.locator('.review ins')).toHaveText('bien')
})

test('words dragged between the transcript and the question arrive where they are dropped', async ({ page }) => {
  await page.goto('/')
  const input = page.locator('textarea.manuscript')
  const question = page.getByRole('textbox', { name: 'Question prompt' })
  await question.fill('Pourquoi ?')
  await input.fill('Un.\nDeux.\nTrois.')
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    if (await page.evaluate(() => navigator.platform.startsWith('Mac'))) await page.waitForTimeout(550)
    await page.mouse.move(from.x + 8, from.y - 4, { steps: 3 })
    await page.mouse.move(to.x, to.y, { steps: 5 })
    await page.mouse.up()
  }
  // From the empty line above it to its end.
  const line = await input.evaluate((el: HTMLTextAreaElement) => {
    el.focus()
    el.setSelectionRange(4, 10)
    const { left, top } = el.getBoundingClientRect()
    const { paddingLeft, paddingTop, lineHeight } = getComputedStyle(el)
    return { x: left + parseFloat(paddingLeft) + 15, y: top + parseFloat(paddingTop) + 2.5 * parseFloat(lineHeight) }
  })
  const box = (await question.boundingBox())!
  await drag(line, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
  await expect(question).toHaveValue(/Deux\./)
  await expect(input).toHaveValue('Un.Trois.')

  await question.fill('Bonsoir')
  await input.fill('Un deux trois quatre.')
  await input.press(await navigationKey(page, 'Control+Home'))
  await page.keyboard.press('Escape')
  await tracking(page).click()
  // Select the characters explicitly. Dragging a double-clicked word lets
  // Chrome on macOS insert a space at the drop point, changing the correction.
  await question.evaluate((el: HTMLTextAreaElement) => {
    el.focus()
    el.setSelectionRange(0, el.value.length)
  })
  const review = page.locator('.review')
  const { left, y } = await spot(review, 'trois')
  await drag({ x: box.x + 24, y: box.y + 24 }, { x: left, y })
  await expect(review.locator('ins')).toHaveText('Bonsoirtrois')
  await expect(review.locator('del')).toHaveText('trois')
  await previewing(page).check()
  await expect(review).toHaveText('Un deux Bonsoirtrois quatre.')
})

test('saving a reformulation leaves the text where it is', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit([Array.from({ length: 80 }, (_, i) => `Phrase ${i + 1}, très courte.`).join(' ')]))
  await recorder(page).click()
  await tracking(page).check()
  await reformulate(page.locator('.review'), 'Phrase 5', 'Numéro')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  // The caret follows the new phrase to the end.
  await page.evaluate(() => window.fake.emit(['Encore une.']))
  await recorder(page).click()
  await tracking(page).check()
  const surface = page.locator('.review-surface')
  await surface.evaluate(el => { el.scrollTop = 0 })
  await page.locator('.alternative').click()
  await page.keyboard.type(' cinq')
  await page.keyboard.press('Enter')
  await expect(page.locator('.alternative')).toContainText('cinq')
  expect(await surface.evaluate(el => el.scrollTop)).toBe(0)
})

test('a teacher who is typing can still read why recording has ended', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Bonjour.']))
  const input = page.locator('textarea.manuscript')
  await input.press(await navigationKey(page, 'End'))
  await page.keyboard.type(' Ou')
  await page.evaluate(() => window.fake.onend())
  await page.keyboard.type('i, merci.')
  await expect(input).toHaveValue('Bonjour. Oui, merci.')
  await expect(page.getByRole('alert')).toHaveText('Recognition ended. Continue when you’re ready.')
  await tracking(page).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('jump to latest follows the size of the window', async ({ page }) => {
  await page.goto('/')
  const input = page.locator('textarea.manuscript')
  const jump = page.getByRole('button', { name: 'Jump to latest' })
  await input.fill('Oui.\n'.repeat(8))
  await tracking(page).check()
  await tracking(page).uncheck()
  await expect(jump).toBeVisible()
  await page.setViewportSize({ width: 1366, height: 1300 })
  await expect(jump).toHaveCount(0)
  await page.setViewportSize({ width: 1366, height: 900 })
  await expect(jump).toBeVisible()
})

test('select a phrase across speech results and correct only the selection', async ({ page }, info) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Hier, je suis allé à', 'le marché.', 'Ensuite, je suis rentré.']))
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await tracking(page).check()
  const review = page.locator('.review')
  await expect(review).toHaveText('Hier, je suis allé à le marché. Ensuite, je suis rentré.')
  await drag(review, 'à le')
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveCount(1)
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('à le')
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled()
  await page.keyboard.press('Backspace')
  await page.keyboard.type('au')
  await page.screenshot({ path: info.outputPath('selection.png') })
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveCount(1)
  await select(review, 'Ensuite, je suis')
  await page.keyboard.type('Puis je suis')
  await expect(windowOf(page).box).toHaveValue('Puis je suis')
})

test('a key that lands before a new phrase is drawn keeps both', async ({ page }) => {
  await fakeSpeech(page)
  const input = page.getByRole('textbox', { name: 'Transcript' })
  await page.evaluate(() => window.fake.emit(['Je vais à Pari.']))
  await input.focus()
  await input.evaluate((t: HTMLTextAreaElement) => {
    t.setSelectionRange(14, 14)
    // One task, so the key follows the phrase as closely as it can.
    window.fake.emit(['Je vais à Pari.', 'Oui.', 'Oui.'])
    document.execCommand('insertText', false, 's')
  })
  await expect(input).toHaveValue('Je vais à Paris. Oui. Oui.')
  expect(await input.evaluate((t: HTMLTextAreaElement) => [t.selectionStart, t.selectionEnd])).toEqual([15, 15])
  await input.press('Control+z')
  await expect(input).toHaveValue('Je vais à Pari. Oui. Oui.')
  await input.press('Control+Shift+z')
  await expect(input).toHaveValue('Je vais à Paris. Oui. Oui.')
})

test('unexpected end and permission denial keep manual typing available', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.onend())
  await expect(page.getByRole('alert')).toContainText('Recognition ended')
  await page.getByRole('button', { name: 'Resume' }).click()
  await page.evaluate(() => {
    window.fake.onerror({ error: 'not-allowed' })
    window.fake.onend()
  })
  await expect(page.getByRole('alert')).toContainText('denied')
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Voilà.')
  // The switch ends the interruption first and turns on a moment later, which check() does not wait for.
  await tracking(page).click()
  await expect(tracking(page)).toBeChecked()
  await expect(page.locator('.review')).toHaveText('Voilà.')
})

// Without the focus, the next letters would be shortcuts, such as N for a new page.
for (const paused of [false, true]) {
  test(`typing goes on in the transcript when recognition ends ${paused ? 'after Pause' : 'by itself'}`, async ({ page }) => {
    await fakeSpeech(page)
    const input = page.getByRole('textbox', { name: 'Transcript' })
    await page.evaluate(() => {
      Object.assign(window.fake, { stop() {} })
      window.fake.emit(['Bonjour.'])
    })
    await expect(input).toHaveValue('Bonjour.')
    if (paused) await recorder(page).click()
    await input.press('End')
    await page.keyboard.type(' Bo')
    await page.evaluate(() => window.fake.onend())
    await expect(recorder(page)).toHaveAccessibleName('Resume')
    await expect(input).toBeFocused()
    await page.keyboard.type('n courage.')
    await expect(page.getByText('Question 1', { exact: true })).toBeVisible()
    await expect(input).toHaveValue('Bonjour. Bon courage.')
  })
}

for (const end of ['paused', 'interrupted']) {
  test(`an answer typed after a recording without words is not a correction when it was ${end}`, async ({ page }) => {
    await fakeSpeech(page)
    await page.getByRole('textbox', { name: 'Question prompt' }).fill('Où allez-vous ?')
    if (end === 'paused') await recorder(page).click()
    else await page.evaluate(() => window.fake.onend())
    await expect(recorder(page)).toHaveAccessibleName('Resume')
    await expect(tracking(page)).toHaveCount(0)
    await page.getByRole('textbox', { name: 'Transcript' }).click()
    await page.keyboard.type('Je vais à Paris.')
    await expect(page.locator('textarea.manuscript')).toHaveValue('Je vais à Paris.')
    // After an interruption the switch turns on a moment later.
    await tracking(page).click()
    await expect(page.locator('.review')).toHaveText('Je vais à Paris.')
    await expect(page.locator('del, ins')).toHaveCount(0)
  })
}

test('one recording button at a time in every phase', async ({ page }) => {
  await page.addInitScript(() => {
    class Manual {
      static ready = false
      static async available() { return Manual.ready ? 'available' : 'downloadable' }
      static install() {
        Manual.ready = true
        return new Promise(resolve => { window.proceed = resolve })
      }
      processLocally = false
      start() { Object.assign(window, { fake: this }) }
      stop() {}
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: Manual })
  })
  await page.goto('/')
  await page.getByLabel('Recognition mode').selectOption('local')
  const button = recorder(page)
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Bonjour.')
  await expect(button).toHaveAccessibleName('Start recording')
  await button.click()
  await expect(button).toHaveAccessibleName('Installing…')
  await expect(page.locator('.basic-hint')).toHaveText('Downloading speech model…')
  await expect(button).toBeDisabled()
  await page.evaluate(() => window.proceed(true))
  await expect(button).toHaveAccessibleName('Starting… Click to cancel')
  await expect(page.locator('.basic-hint')).toBeEmpty()
  await expect(button).toBeEnabled()
  await button.click()
  await expect(button).toHaveAccessibleName('Pausing…')
  await expect(button).toBeDisabled()
  await page.evaluate(() => window.fake.onstart())
  await expect(button).toHaveAccessibleName('Pausing…')
  await page.evaluate(() => window.fake.onend())
  await expect(button).toHaveAccessibleName('Start recording')
  await expect(tracking(page)).not.toBeChecked()
  await button.click()
  await page.evaluate(() => window.fake.onend())
  await expect(button).toHaveAccessibleName('Start recording')
  await expect(page.getByRole('alert')).toHaveText('Recognition ended. Continue when you’re ready.')
  await button.click()
  await page.evaluate(() => window.fake.onerror({ error: 'aborted' }))
  await expect(button).toHaveAccessibleName('Start recording')
  await expect(page.getByRole('alert')).toHaveText('Recognition was interrupted. Continue when you’re ready.')
  await button.click()
  await expect(button).toHaveAccessibleName('Starting… Click to cancel')
  await page.evaluate(() => window.fake.onstart())
  await expect(button).toHaveAccessibleName('Pause')
  await expect(tracking(page)).toHaveCount(0)
  await page.evaluate(() => window.fake.onend())
  await expect(page.getByRole('alert')).toHaveText('Recognition ended. Continue when you’re ready.')
  await expect(button).toHaveAccessibleName('Resume')
  await button.click()
  await page.evaluate(() => window.fake.onstart())
  await button.click()
  await expect(button).toHaveAccessibleName('Pausing…')
  await page.evaluate(() => window.fake.onend())
  await expect(button).toHaveAccessibleName('Resume')
  await expect(tracking(page)).not.toBeChecked()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a double click on the recording button counts once', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.'])
    Object.getPrototypeOf(window.fake).start = function () { window.fake = this }
  })
  await recorder(page).dblclick()
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await expect(tracking(page)).not.toBeChecked()
  await recorder(page).dblclick()
  await expect(recorder(page)).toHaveAccessibleName('Starting… Click to cancel')
  await page.evaluate(() => window.fake.onstart())
  await expect(recorder(page)).toHaveAccessibleName('Pause')
})

test('a finished pause does not cut off the next recording', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await recorder(page).click()
  await recorder(page).click()
  await page.clock.runFor(4000)
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(page.getByLabel('Recording time')).toHaveText('00:04')
})

test('canceling during the capability check keeps the microphone off', async ({ page }) => {
  await page.addInitScript(() => {
    class Slow {
      static available() { return new Promise(resolve => { window.proceed = resolve }) }
      processLocally = false
      start() { Object.assign(window, { fake: this }) }
    }
    Object.assign(window, { SpeechRecognition: Slow })
  })
  await page.goto('/')
  await page.getByLabel('Recognition mode').selectOption('local')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Starting… Click to cancel')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Start recording')
  await page.evaluate(() => window.proceed('available'))
  expect(await page.evaluate(() => 'fake' in window)).toBe(false)
  await expect(recorder(page)).toHaveAccessibleName('Start recording')
})

test('a recorded question offers Resume after navigation and new speech settings', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Bonjour.']))
  await recorder(page).click()
  await expect(page.locator('textarea.manuscript')).toHaveValue('Bonjour.')
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await page.getByLabel('Recognition language').selectOption('fr-CA')
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await page.getByLabel('Recognition mode').selectOption('browser')
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await page.getByRole('button', { name: 'New page' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Start recording')
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await page.getByLabel('Recognition language').selectOption('fr-FR')
  await page.getByLabel('Recognition mode').selectOption('local')
  await recorder(page).click()
  await expect(page.locator('.review')).toHaveCount(0)
  await page.evaluate(() => window.fake.emit(['Salut.']))
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Bonjour. Salut.')
  await expect(previewing(page)).toBeDisabled()
  await recorder(page).click()
  await previewing(page).check()
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(previewing(page)).not.toBeChecked()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toBeEditable()
})

test('an interrupted question can be left, resumed, exported, reviewed and previewed', async ({ page }) => {
  await fakeSpeech(page)
  await fakePrint(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  // New page does nothing on a blank last question, so the blank one here comes after another.
  await page.evaluate(() => window.fake.emit(['Oui.']))
  await button('New page').click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await recorder(page).click()
  await page.evaluate(() => window.fake.onend())
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await expect(tracking(page)).toHaveCount(0)
  await button('Previous page').click()
  await expect(page.getByText('Question 1', { exact: true })).toBeVisible()
  await button('Next page').click()
  await button('Resume').click()
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.'])
    window.fake.onerror({ error: 'network' })
  })
  await expect(page.getByRole('alert')).toContainText('connection lost')
  await button('Export PDF').click()
  await expect.poll(() => handouts(page)).toEqual([expect.stringContaining('Bonjour.')])
  await expect(page.locator('.review')).toHaveText('Bonjour.')
  await button('New page').click()
  await expect(page.getByText('Question 3', { exact: true })).toBeVisible()
  await button('Previous page').click()
  await expect(page.locator('.review')).toHaveText('Bonjour.')
  await button('Resume').click()
  await page.evaluate(() => window.fake.onend())
  await expect(page.getByRole('alert')).toContainText('Recognition ended')
  await tracking(page).uncheck()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Bonjour.')
  await tracking(page).click()
  await expect(tracking(page)).toBeChecked()
  await expect(page.locator('.review')).toBeEditable()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await button('Resume').click()
  await page.evaluate(() => window.fake.onend())
  await expect(page.getByRole('alert')).toContainText('Recognition ended')
  await previewing(page).click()
  await expect(previewing(page)).toBeChecked()
  await expect(page.locator('.review')).toHaveText('Bonjour.')
  await expect(page.locator('.review')).not.toBeEditable()
  await previewing(page).uncheck()
  await expect(page.locator('.review')).toBeEditable()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('export while recording waits for the last words and prints them once', async ({ page }) => {
  await fakeSpeech(page)
  await fakePrint(page)
  const button = page.getByRole('button', { name: 'Export PDF' })
  await page.evaluate(() => {
    Object.assign(window.fake, { stop() {} })
    window.fake.emit([], 'Bon')
  })
  await expect(page.getByText('Bon', { exact: true })).toBeVisible()
  await expect(button).toBeDisabled()
  await expect(button).toHaveAttribute('data-tip', /Save as PDF/)
  await page.evaluate(() => window.fake.emit(['Bonjour.'], 'Une hypothèse'))
  await button.click()
  await expect(recorder(page)).toHaveAccessibleName('Pausing…')
  await expect(button).toBeDisabled()
  expect(await handouts(page)).toEqual([])
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.', 'Au revoir.'])
    window.fake.onend()
  })
  await expect(page.locator('textarea.manuscript')).toHaveValue('Bonjour. Au revoir.')
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await expect.poll(() => handouts(page)).toHaveLength(1)
  const [printed] = await handouts(page)
  expect(printed).toContain('Bonjour.')
  expect(printed).toContain('Au revoir.')
  expect(printed).not.toContain('hypothèse')
  await button.click()
  await expect.poll(() => handouts(page)).toHaveLength(2)
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(await handouts(page)).toHaveLength(2)
})

test('an accent being composed survives an interruption and never holds back the last words', async ({ page }) => {
  await fakeSpeech(page)
  await fakePrint(page)
  const text = page.getByRole('textbox', { name: 'Transcript' })
  const keyboard = await page.context().newCDPSession(page)
  const compose = () => keyboard.send('Input.imeSetComposition', { text: '^', selectionStart: 1, selectionEnd: 1 })
  await text.focus()
  await compose()
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.'])
    window.fake.onend()
  })
  await expect(page.getByRole('alert')).toContainText('Recognition ended')
  await expect(text).toHaveValue('^')
  await keyboard.send('Input.insertText', { text: 'Ô' })
  await expect(text).toHaveValue('Ô Bonjour.')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await page.evaluate(() => Object.assign(window.fake, { stop() {} }))
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await text.focus()
  await compose()
  await page.evaluate(() => {
    window.fake.emit(['Au revoir.'])
    window.fake.onend()
  })
  await expect(page.locator('textarea.manuscript')).toHaveValue('Ô Bonjour. Au revoir.')
  await expect.poll(() => handouts(page)).toEqual([expect.stringContaining('Au revoir.')])
})

test('export gives up on a recognizer that never ends', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await fakePrint(page)
  await page.evaluate(() => {
    Object.assign(window.fake, { stop() {} })
    window.fake.emit(['Bonjour.'], 'Au')
  })
  await page.clock.runFor(3000)
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await page.clock.runFor(4000)
  await expect(page.getByRole('alert')).toContainText('did not finish in time')
  await expect.poll(() => handouts(page)).toEqual([expect.stringContaining('Bonjour.')])
  await page.evaluate(() => window.fake.emit(['Bonjour.', 'Au revoir.']))
  await expect(page.locator('textarea.manuscript')).toHaveValue('Bonjour.')
  await expect(page.getByLabel('Recording time')).toHaveText('00:03')
})

test('export while recording never prints a blank handout or question', async ({ page }) => {
  await fakeSpeech(page)
  await fakePrint(page)
  await page.evaluate(() => {
    Object.assign(window.fake, { stop() {} })
    window.fake.emit(['Bonjour.'])
  })
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill(' ')
  await page.evaluate(() => window.fake.onend())
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(await handouts(page)).toEqual([])
  // A blank question gets no page after it, so this one is cleared again later.
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Première réponse.')
  await page.getByRole('button', { name: 'New page' }).click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Deuxième réponse.')
  await page.getByRole('button', { name: 'Previous page' }).click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill(' ')
  await page.getByRole('button', { name: 'New page' }).click()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('')
  await recorder(page).click()
  await page.evaluate(() => window.fake.emit([], 'Une hypothèse'))
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await expect.poll(() => handouts(page)).toEqual([expect.stringContaining('Deuxième réponse.')])
  await expect(page.locator('.print-question h2')).toHaveText(['Question 2'])
  await expect(recorder(page)).toHaveAccessibleName('Resume')
})

test('export prints the full handout, the same as the browser shortcut', async ({ page }, info) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  await expect(page.locator('.review')).toBeVisible()
  await page.screenshot({ path: info.outputPath('example.png') })
  await page.evaluate(() => document.fonts.ready)
  await page.pdf({ path: info.outputPath('handout.pdf'), preferCSSPageSize: true })
  await fakePrint(page)
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await page.emulateMedia({ media: 'print' })
  const section = page.locator('.print-only section')
  await expect(page.locator('.print-prompt')).toContainText('Racontez un week-end passé avec des amis.')
  await expect(section.locator('h3')).toHaveText(['Annotated transcript', 'Final version'])
  await expect(section.first().locator('del')).toHaveText(["j'ai", 'à le'])
  await expect(section.first().locator('ins')).toHaveText(['je suis', 'de ', 'au'])
  await expect(section.first().locator('.alternative')).toHaveText([
    'Samedi matin, j’ai fait un tour au marché du quartier.', "Le film m'a beaucoup plu."])
  await expect(section.last().locator('.sentence')).toHaveText("Le week-end dernier, je suis allé à Lyon avec des amis. "
    + "Samedi matin, j’ai fait un tour au marché du quartier. J'ai acheté beaucoup de fruits et du fromage. "
    + "Ensuite, on a pique-niqué au bord du Rhône. Le soir, on est allés au cinéma. Le film m'a beaucoup plu. "
    + "Mais mon meilleur souvenir, c’est le pique-nique : on a passé deux heures à rire et à raconter nos souvenirs d’école.")
  await expect(page.locator('.print-only')).toBeVisible()
  await expect(page.locator('.app')).toBeHidden()
  const content = await page.locator('.print-question').innerHTML()
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await expect(page.locator('.print-only')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  expect(await page.locator('.print-question').innerHTML()).toBe(content)
})

test('a long document prints rows outside the viewport', async ({ page }, info) => {
  await fakeSpeech(page)
  const rows = Array.from({ length: 60 }, (_, i) => `Voici la phrase numéro ${i + 1}.`)
  await page.evaluate(rows => window.fake.emit(rows), rows)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await tracking(page).check()
  await expect(page.locator('.review')).toContainText('numéro 60.')
  await page.locator('.review-surface').evaluate(el => { el.scrollTop = el.scrollHeight / 2 })
  await page.pdf({ path: info.outputPath('long.pdf'), preferCSSPageSize: true })
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  await expect(page.locator('.print-only section .sentence')).toHaveText([rows.join(' '), rows.join(' ')])
})

async function savedPdf(page: Page, path: string) {
  await page.evaluate(() => document.fonts.ready)
  const data = new Uint8Array(await page.pdf({ path, preferCSSPageSize: true }))
  const pdf = await getDocument({ data }).promise
  const sheets = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const sheet = await pdf.getPage(n)
    const { items } = await sheet.getTextContent()
    const text = items.map(item => 'str' in item ? item.str + (item.hasEOL ? ' ' : '') : '').join('')
    sheets.push({ width: sheet.view[2], height: sheet.view[3], text: text.replace(/\s+/g, ' ') })
  }
  return sheets
}

// The marked and the final text of a saved handout with one question.
function versions(sheets: { text: string }[]) {
  // The label in the legend is positioned, so a PDF has it after everything else on its page.
  const text = sheets.map(sheet => sheet.text.replace('Reformulation↳', '').trim()).join(' ')
  return text.split('Annotated transcript ')[1].split(' Final version ')
}

test('a short lesson saves as one A4 page with its accents', async ({ page }, info) => {
  const answer = "Où êtes-vous allés, Zoé ? Ça m'a plu : l'été à Nîmes, le cœur léger, déjà août…"
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Transcript' }).fill(answer)
  const sheets = await savedPdf(page, info.outputPath('short.pdf'))
  expect(sheets).toHaveLength(1)
  // 210 by 297 mm in points. Chrome rounds to whole pixels.
  expect(Math.abs(sheets[0].width - 595.3)).toBeLessThan(1.5)
  expect(Math.abs(sheets[0].height - 841.9)).toBeLessThan(1.5)
  expect(sheets[0].text).toContain('Question 1')
  for (const sentence of answer.split(/(?<=\?) /)) expect(sheets[0].text).toContain(sentence)
})

test('a long lesson saves every sentence, even one longer than a page', async ({ page }, info) => {
  await page.goto('/')
  const field = page.getByRole('textbox', { name: 'Transcript' })
  const rows = Array.from({ length: 60 }, (_, i) => `Voici la phrase numéro ${i + 1}.`)
  await field.fill(rows.join(' '))
  const sheets = await savedPdf(page, info.outputPath('sentences.pdf'))
  expect(sheets).toHaveLength(2)
  expect(sheets[0].text).toContain(rows[0])
  expect(sheets[1].text).toContain(rows[59])
  expect(versions(sheets)).toEqual([rows.join(' '), rows.join(' ')])

  const sentence = 'Voici ' + Array.from({ length: 900 }, (_, i) => `mot${i + 1}`).join(' ') + '.'
  await field.fill(`Avant. ${sentence} Après.`)
  const oversize = await savedPdf(page, info.outputPath('oversize.pdf'))
  // The sentence is there twice, so without a break inside it would be on two pages.
  expect(oversize.filter(sheet => sheet.text.includes('mot')).length).toBeGreaterThan(2)
  expect(versions(oversize)).toEqual([`Avant. ${sentence} Après.`, `Avant. ${sentence} Après.`])
})

test('print shows edits without color and leaves out an empty question', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  await page.getByRole('button', { name: 'New page' }).click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Deuxième réponse.')
  await page.getByRole('button', { name: 'New page' }).click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Troisième réponse.')
  await page.getByRole('button', { name: 'Previous page' }).click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill(' \n')
  await page.emulateMedia({ media: 'print' })
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  await expect(page.locator('.print-question h2')).toHaveText(['Question 1', 'Question 3'])
  const handout = page.locator('.print-only')
  for (const mark of await handout.locator('del').all()) await expect(mark).toHaveCSS('text-decoration-line', 'line-through')
  for (const mark of await handout.locator('ins').all()) await expect(mark).toHaveCSS('text-decoration-line', 'underline')
  await expect(handout.locator('section del').first()).toBeVisible()
  await expect(handout.locator('section ins').first()).toBeVisible()
  await expect(handout.locator('.clean h3')).toHaveText(['Final version', 'Final version'])
  await expect(handout.locator('.clean h3').first()).toBeVisible()
  // The legend explains the arrow that every reformulation begins with.
  await expect(handout.locator('.legend .alternative')).toHaveText('Reformulation')
  await expect(handout.locator('.alternative')).toHaveCount(3)
  for (const note of await handout.locator('.alternative').all()) {
    await expect(note).toBeVisible()
    expect(await note.evaluate(el => getComputedStyle(el, '::before').content)).toBe('"↳"')
  }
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
  await expect(page.getByLabel('Recognition mode')).toHaveValue('browser')
  await page.getByLabel('Recognition mode').selectOption('local')
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(page.getByRole('alert')).toContainText('On-device recognition is unavailable')
  await expect(page.getByLabel('Recognition mode')).toHaveValue('local')
  await page.getByLabel('Recognition mode').selectOption('browser')
  await expect(page.locator('.basic-hint')).toBeEmpty()
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
})

test('a local short-phrase pack installs automatically before listening', async ({ page }) => {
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
  await page.getByLabel('Recognition mode').selectOption('local')
  const field = page.getByRole('textbox', { name: 'Transcript' })
  const top = (await field.boundingBox())!.y
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(page.getByLabel('Recognition mode')).toHaveValue('local')
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(page.locator('.basic-hint')).toBeEmpty()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect((await field.boundingBox())!.y).toBe(top)
  await field.fill('Bonjour.')
  expect((await field.boundingBox())!.y).toBe(top)
  await page.setViewportSize({ width: 390, height: 844 })
  const mobileTop = (await field.boundingBox())!.y
  await expect(page.getByLabel('Recognition mode')).toBeInViewport({ ratio: 1 })
  await field.fill('')
  expect((await field.boundingBox())!.y).toBe(mobileTop)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390)
})

test('without a recognition API, the notice offers typing and Start stays available', async ({ page }, info) => {
  await page.addInitScript(() => Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined }))
  await page.goto('/')
  await expect(recorder(page)).toHaveAccessibleName('Start recording')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(page.getByRole('alert')).toHaveText('Speech recognition is unavailable. Try desktop Chrome or add text manually.')
  await expect(page.getByRole('button', { name: 'Start recording' })).toBeEnabled()
  await page.screenshot({ path: info.outputPath('unavailable.png') })
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Bonjour.')
  await tracking(page).check()
  await expect(page.locator('.review')).toHaveText('Bonjour.')
})

test('a rejected capability check is explained and can be retried', async ({ page }) => {
  await fakeSetup(page)
  await page.evaluate(() => { window.setup.available = async () => { throw new Error('Internal check error') } })
  await page.getByRole('button', { name: 'Start recording' }).click()
  const alert = page.getByRole('alert')
  const failed = 'Speech recognition could not start. Retry or type the transcript.'
  await expect(alert).toHaveText(failed)
  await expect(page.getByLabel('Recognition mode')).toHaveValue('local')
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Bonjour.')
  await page.getByRole('button', { name: 'New page' }).click()
  await expect(alert).toHaveCount(0)
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(alert).toHaveText(failed)
  await page.getByLabel('Recognition language').selectOption('fr-CA')
  await expect(alert).toHaveCount(0)
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(alert).toHaveText(failed)
  await page.getByLabel('Recognition mode').selectOption('browser')
  await expect(alert).toHaveCount(0)
  await page.getByLabel('Recognition mode').selectOption('local')
  await page.evaluate(() => { window.setup.available = async () => { throw new DOMException('Raw text', 'NotAllowedError') } })
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(alert).toHaveText('Access denied. Check microphone and language permissions.')
  expect(await page.evaluate(() => window.setup.starts)).toBe(0)
  await page.evaluate(() => { window.setup.available = async () => 'available' })
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(alert).toHaveCount(0)
})

test('Start recording retries automatic setup after a failure', async ({ page }, info) => {
  await fakeSetup(page)
  await page.evaluate(() => {
    window.setup.available = async () => 'downloadable'
    window.setup.install = async () => false
  })
  const alert = page.getByRole('alert')
  const setup = recorder(page)
  await setup.click()
  await expect(alert).toContainText('Language pack setup failed. Retry or type the transcript.')
  await page.screenshot({ path: info.outputPath('setup-failed.png') })
  await page.evaluate(() => { window.setup.install = async () => { throw new Error('Internal pack error') } })
  await setup.click()
  await expect(alert).toContainText('Speech recognition could not start. Retry or type the transcript.')
  await expect(alert).not.toContainText('Internal')
  await page.evaluate(() => { window.setup.install = async () => { throw new DOMException('Raw text', 'NotAllowedError') } })
  await setup.click()
  await expect(alert).toContainText('Access denied.')
  await expect(setup).toHaveAccessibleName('Start recording')
  await expect(page.getByLabel('Recognition mode')).toHaveValue('local')
  expect(await page.evaluate(() => window.setup.starts)).toBe(0)
  await page.evaluate(() => {
    window.setup.install = async () => {
      window.setup.available = async () => 'available'
      return true
    }
  })
  // The recording button ignores a second key press within half a second.
  await page.waitForTimeout(550)
  await setup.press('Enter')
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(alert).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeFocused()
})

for (const leaves of [false, true]) {
  test(`a setup still pending after a cancel${leaves ? ' and a page change' : ''} never starts the microphone`, async ({ page }) => {
    await fakeSetup(page)
    if (leaves) await page.getByRole('textbox', { name: 'Transcript' }).fill('Bonjour.')
    await page.evaluate(() => {
      window.setup.available = async () => 'downloadable'
      window.setup.install = async () => {
        window.setup.available = () => new Promise(resolve => { window.setup.settle = resolve })
        return true
      }
    })
    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(recorder(page)).toHaveAccessibleName('Starting… Click to cancel')
    await recorder(page).click()
    await expect(recorder(page)).toHaveAccessibleName('Start recording')
    if (leaves) await page.getByRole('button', { name: 'New page' }).click()
    await expect(page.locator('.pages strong')).toHaveText(leaves ? 'Question 2' : 'Question 1')
    await page.evaluate(() => window.setup.settle('available'))
    await expect(recorder(page)).toHaveAccessibleName('Start recording')
    expect(await page.evaluate(() => window.setup.starts)).toBe(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
}

async function correctedSentence(page: Page) {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Je vais à le cinéma.')
  await tracking(page).check()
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
  await expect(page.locator('.notes .rewritten')).toHaveText('théâtre')
  await page.locator('.notes .rewritten').click()
  await windowOf(page).box.fill(' ')
  await page.keyboard.press('Enter')
  await expect(page.locator('.notes .rewritten')).toHaveCount(0)
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
})

test('words typed on a blank line stay as an addition and print', async ({ page }, info) => {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Transcript' }).fill('A bon.\n\nBonjour.')
  await tracking(page).check()
  const review = page.locator('.review')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await review.press(await navigationKey(page, 'Control+Home'))
  await review.press('ArrowDown')
  await page.keyboard.type('Ensuite.')
  await expect(review.locator('ins')).toHaveText('Ensuite.')
  await button('Undo').click()
  await expect(review.locator('ins')).toHaveText('Ensuite')
  await button('Redo').click()
  await page.screenshot({ path: info.outputPath('blank-line.png') })
  await previewing(page).check()
  await expect(review.locator('ins')).toHaveCount(0)
  // Like the text field, the clean text shows every line break twice.
  expect(await review.textContent()).toBe('A bon.\n\nEnsuite.\n\nBonjour.')
  await markup(page).check()
  await expect(review.locator('ins')).toHaveText('Ensuite.')
  await button('New page').click()
  await button('Previous page').click()
  await expect(markup(page)).toBeChecked()
  await expect(review.locator('ins')).toHaveText('Ensuite.')
  await expect(review.locator('del')).toHaveCount(0)
  expect(await review.textContent()).toBe('A bon.\nEnsuite.\nBonjour.')
  await page.pdf({ path: info.outputPath('blank-line.pdf'), preferCSSPageSize: true })
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  const printed = await page.locator('.print-only section .sentence').allTextContents()
  expect(printed).toEqual(['A bon.\nEnsuite.\nBonjour.', 'A bon.\nEnsuite.\nBonjour.'])
  await expect(page.locator('.print-only section ins')).toHaveText('Ensuite.')
  await expect(page.locator('.print-only section del')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await previewing(page).uncheck()
  await review.press(await navigationKey(page, 'Control+Home'))
  await review.press('ArrowDown')
  await review.press(await navigationKey(page, 'End'))
  for (const _ of 'Ensuite.') await page.keyboard.press('Backspace')
  await expect(review.locator('ins')).toHaveCount(0)
  expect(await review.textContent()).toBe('A bon.\n\nBonjour.')
})

test('a line break added after a sentence prints the sentence once', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Transcript' }).fill('A bon.\n\nBonjour.')
  await tracking(page).check()
  const review = page.locator('.review')
  await review.press(await navigationKey(page, 'Control+Home'))
  await review.press(await navigationKey(page, 'End'))
  await review.press('Enter')
  await previewing(page).check()
  await markup(page).check()
  expect(await review.textContent()).toBe('A bon.\n\n\nBonjour.')
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  // The handout has it once with marks and once in the final version.
  expect(await page.locator('.print-only section .sentence').allTextContents())
    .toEqual(['A bon.\n\n\nBonjour.', 'A bon.\n\n\nBonjour.'])
})

test('the text after a reformulation starts at the edge of the handout', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Un film triste. Il pleut.\nJe suis content.\n\nFin.')
  await tracking(page).check()
  const review = page.locator('.review')
  for (const [selected, typed] of [['triste.', 'gris.'], ['pleut.', 'bruine.'], ['suis content.', 'souris.']]) {
    await reformulate(review, selected, typed)
  }
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  const sheet = page.locator('.print-only section .sentence')
  // The note ends the line. A blank line that the teacher left stays.
  expect(await sheet.first().textContent())
    .toBe('Un film triste.gris.Il pleut.bruine.Je suis content.souris.\nFin.')
  expect(await sheet.last().textContent()).toBe('Un film gris. Il bruine.\nJe souris.\n\nFin.')
})

test('a sentence dragged or put back beside a corrected one keeps the correction', async ({ page }) => {
  await page.goto('/')
  const field = page.getByRole('textbox', { name: 'Transcript' })
  await field.fill('Il vas bien.\nJe parle.\nOui.\nFin.')
  await tracking(page).check()
  const review = page.locator('.review')
  await review.focus()
  await review.evaluate(el => getSelection()!.collapse(el.firstChild, 6))
  await page.keyboard.press('Backspace')
  await expect(review.locator('ins')).toHaveText('va')
  await tracking(page).uncheck()

  const line = await field.evaluate((t: HTMLTextAreaElement) => {
    t.focus()
    t.setSelectionRange(25, 31)
    const { left, top } = t.getBoundingClientRect()
    const { paddingLeft, paddingTop, lineHeight } = getComputedStyle(t)
    return { left: left + parseFloat(paddingLeft), top: top + parseFloat(paddingTop), height: parseFloat(lineHeight) }
  })
  const drag = async (from: number, to: number) => {
    await page.mouse.move(line.left + 15, line.top + line.height * from)
    await page.mouse.down()
    // macOS distinguishes dragging selected text from starting a new selection by hold time.
    if (await page.evaluate(() => navigator.platform.startsWith('Mac'))) await page.waitForTimeout(550)
    await page.mouse.move(line.left + 5, line.top + line.height * (to + .2), { steps: 5 })
    await page.mouse.move(line.left + 1, line.top + line.height * to)
    await page.mouse.up()
  }
  await drag(4.5, 2.5)
  await expect(field).toHaveValue('Il vas bien.\n\nOui.\n\nJe parle.\n\nFin.')
  await tracking(page).check()
  await expect(review.locator('del')).toHaveText('vas')

  await tracking(page).uncheck()
  await field.evaluate((t: HTMLTextAreaElement) => { t.focus(); t.setSelectionRange(14, 20) })
  await page.keyboard.press('Delete')
  await expect(field).toHaveValue('Il vas bien.\n\nJe parle.\n\nFin.')
  await menuUndo(page)
  await expect(field).toHaveValue('Il vas bien.\n\nOui.\n\nJe parle.\n\nFin.')
  await tracking(page).check()
  await expect(review.locator('del')).toHaveText('vas')

  // Without its line break, a sentence joins the one it is dropped beside.
  await tracking(page).uncheck()
  await field.evaluate((t: HTMLTextAreaElement) => { t.focus(); t.setSelectionRange(20, 29) })
  await drag(4.5, 2.5)
  await expect(field).toHaveValue('Il vas bien.\n\nJe parle.Oui.\n\nFin.')
})

// The browser's own Undo, as from its menu.
async function menuUndo(page: Page) {
  const keys = await page.context().newCDPSession(page)
  await keys.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Undo', commands: ['undo'] })
  await keys.detach()
}

test('Undo in the browser menu is the undo of the page', async ({ page }) => {
  await fakeSpeech(page)
  const field = page.getByRole('textbox', { name: 'Transcript' })
  await field.click()
  await page.keyboard.type('Un.')
  await page.keyboard.press('Enter')
  await expect(field).toHaveValue('Un.\n\n')
  await menuUndo(page)
  await expect(field).toHaveValue('Un.')

  // A dictated phrase stays, as with Undo in the page.
  await page.evaluate(() => window.fake.emit(['Deux.']))
  await menuUndo(page)
  await expect(field).toHaveValue('Un Deux.')

  // Another field with nothing left to undo leaves the transcript alone.
  await page.getByRole('textbox', { name: 'Question prompt' }).click()
  await page.keyboard.type('Q')
  await menuUndo(page)
  await menuUndo(page)
  await expect(page.getByRole('textbox', { name: 'Question prompt' })).toHaveValue('')
  await expect(field).toHaveValue('Un Deux.')
})

test('Undo in the browser menu works during review and brings back feedback', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  const review = page.locator('.review')
  const marks = page.locator('.review ins, .notes .alternative')
  await expect(marks).toHaveCount(5)
  await review.focus()
  await page.keyboard.press(await navigationKey(page, 'Control+Home'))
  await page.keyboard.type('A')
  await expect(marks).toHaveCount(6)
  await menuUndo(page)
  await expect(marks).toHaveCount(5)

  await tracking(page).uncheck()
  const field = page.getByRole('textbox', { name: 'Transcript' })
  await field.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await expect(field).toHaveValue('')
  await menuUndo(page)
  await tracking(page).check()
  await expect(marks).toHaveCount(5)
})

test('Enter and Backspace change only their place in the transcript', async ({ page }) => {
  await page.goto('/')
  const field = page.getByRole('textbox', { name: 'Transcript' })
  await field.fill('Un.\nDeux.\nTrois.')
  // Setting the whole text again takes too long in a long transcript.
  await page.evaluate(() => {
    HTMLTextAreaElement.prototype.setRangeText = () => { throw new Error('The whole text was set again.') }
  })
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))
  await field.evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(5, 5) })
  await page.keyboard.press('Enter')
  await expect(field).toHaveValue('Un.\n\n\n\nDeux.\n\nTrois.')
  await page.keyboard.type('Et')
  await expect(field).toHaveValue('Un.\n\n\n\nEtDeux.\n\nTrois.')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(field).toHaveValue('Un.\n\nDeux.\n\nTrois.')
  expect(await field.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([5, 5])
  expect(errors).toEqual([])
})

async function paste(page: Page, text: string) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(text => navigator.clipboard.writeText(text), text)
  await page.keyboard.press('ControlOrMeta+v')
}

async function reviewAt(page: Page, before: string, after: string) {
  await page.goto('/')
  // The page keeps what the test wrote before.
  if (await page.getByRole('textbox', { name: 'Transcript' }).textContent()) await page.getByRole('button', { name: 'New Session' }).click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill(before + after)
  await tracking(page).check()
  const review = page.locator('.review')
  await review.evaluate((el, offset) => {
    el.focus()
    el.normalize()
    getSelection()!.collapse(el.firstChild, offset)
  }, before.length)
  return review
}

test('text copied, cut or pasted keeps each line break once', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  const input = page.locator('textarea.manuscript')
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  const choose = (start: number, end: number) =>
    input.evaluate((el: HTMLTextAreaElement, [start, end]) => el.setSelectionRange(start, end), [start, end])
  await input.fill('Un.\nDeux.\nTrois.')
  // The field shows each break twice.
  const shown = 'Un.\n\nDeux.\n\nTrois.'
  await expect(input).toHaveValue(shown)
  await input.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+c')
  expect(await clipboard()).toBe('Un.\nDeux.\nTrois.')
  await page.keyboard.press('ControlOrMeta+v')
  await expect(input).toHaveValue(shown)
  await page.evaluate(() => navigator.clipboard.writeText('Un.\nDeux fois.\nTrois.'))
  await input.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+v')
  await expect(input).toHaveValue('Un.\n\nDeux fois.\n\nTrois.')
  await choose(5, 17)
  await page.keyboard.press('ControlOrMeta+x')
  expect(await clipboard()).toBe('Deux fois.\n')
  await expect(input).toHaveValue('Un.\n\nTrois.')
  await choose(0, 0)
  await page.keyboard.press('ControlOrMeta+v')
  await expect(input).toHaveValue('Deux fois.\n\nUn.\n\nTrois.')
  await page.keyboard.type('Oui. ')
  await tracking(page).check()
  expect(await page.locator('.review').textContent()).toBe('Deux fois.\nOui. Un.\nTrois.')
})

test('a word composed in several steps before a line break leaves the break alone', async ({ page, context }) => {
  await page.goto('/')
  const input = page.locator('textarea.manuscript')
  await input.fill('Un.\nDeux.')
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3))
  const keys = await context.newCDPSession(page)
  for (const text of [' b', ' bi', ' bie', ' bien']) {
    await keys.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  }
  await keys.send('Input.insertText', { text: ' bien' })
  await expect(input).toHaveValue('Un. bien\n\nDeux.')
  await page.keyboard.type(' sûr')
  await expect(input).toHaveValue('Un. bien sûr\n\nDeux.')
})

test('a change of spacing is marked on screen and in print, and typing goes on beside it', async ({ page }, info) => {
  const review = await reviewAt(page, 'Tu viens', '? Oui.')
  const added = () => review.locator('ins').evaluateAll(all => all.map(el => el.textContent))
  await page.keyboard.type(' ')
  expect(await added()).toEqual([' '])
  expect((await review.locator('ins').boundingBox())!.width).toBeGreaterThan(12)
  await page.keyboard.type('demain')
  expect(await added()).toEqual([' demain'])
  for (const _ of 'demain') await page.keyboard.press('Backspace')
  expect(await added()).toEqual([' '])
  await page.keyboard.press('Backspace')
  await expect(review.locator('del,ins')).toHaveCount(0)
  await page.getByLabel('Undo', { exact: true }).click()
  expect(await added()).toEqual([' '])
  await previewing(page).check()
  await markup(page).check()
  await page.screenshot({ path: info.outputPath('spacing.png') })
  expect(await added()).toEqual([' '])
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  await page.emulateMedia({ media: 'print' })
  const printed = page.locator('.print-only section').first()
  expect(await printed.locator('ins').evaluateAll(all => all.map(el => el.textContent))).toEqual([' '])
  expect((await printed.locator('ins').boundingBox())!.width).toBeGreaterThan(10)
  expect(await page.locator('.print-only .clean .sentence').allTextContents()).toEqual(['Tu viens ? Oui.'])
})

test('a space or line break typed again between two sentences leaves no mark', async ({ page }) => {
  for (const [space, key] of [['\n', 'Enter'], [' ', 'Space']]) {
    const review = await reviewAt(page, 'Un.' + space, 'Deux.')
    await page.keyboard.press('Backspace')
    await expect(review.locator('del')).toHaveCount(1)
    await page.keyboard.press(key)
    await expect(review.locator('del,ins')).toHaveCount(0)
    expect(await review.textContent()).toBe('Un.' + space + 'Deux.')
  }
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  await expect(page.locator('.print-only section .sentence')).toHaveText(['Un. Deux.', 'Un. Deux.'])
  await expect(page.locator('.print-only section').locator('del,ins')).toHaveCount(0)
})

// The teacher's wording, without the protected deletions.
function current(page: Page) {
  return page.locator('.review').evaluate(el => {
    const copy = el.cloneNode(true) as HTMLElement
    copy.querySelectorAll('[data-static]').forEach(node => node.remove())
    return copy.textContent
  })
}

test('Delete and Enter reach the text behind a removed space or line break', async ({ page }) => {
  const review = await reviewAt(page, 'Un.', ' Deux.\nTrois.')
  const sign = (selector: string) =>
    review.locator(selector).evaluate(el => getComputedStyle(el, '::before').content)
  await page.keyboard.press('Delete')
  await expect(review.locator('del')).toHaveCount(1)
  await page.keyboard.press('Enter')
  expect(await current(page)).toBe('Un.\nDeux.\nTrois.')
  expect(await sign('ins')).toBe('"↵"')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Delete')
  await page.keyboard.type('d')
  expect(await current(page)).toBe('Un.deux.\nTrois.')
  await page.keyboard.press(await navigationKey(page, 'End'))
  await page.keyboard.press('Delete')
  expect(await current(page)).toBe('Un.deux.Trois.')
  expect(await sign('del.break')).toBe('"↵"')
  // The removed break keeps its mark but no longer breaks the line.
  const [first, last] = await review.evaluate(el => [el.firstChild!, el.lastChild!].map(node => {
    const range = document.createRange()
    range.selectNode(node)
    return range.getBoundingClientRect().top
  }))
  expect(last).toBe(first)
})

test('Delete and Enter work around red marks at the start, in a row, after an addition and with a selection', async ({ page }) => {
  let review = await reviewAt(page, 'Hier ', 'je suis. Oui.')
  for (const _ of 'Hier ') await page.keyboard.press('Backspace')
  await page.keyboard.press(await navigationKey(page, 'End'))
  await page.keyboard.press(await navigationKey(page, 'Home'))
  await page.keyboard.press('Enter')
  expect(await current(page)).toBe('\nje suis. Oui.')
  await page.keyboard.press('Backspace')
  await page.keyboard.press(await navigationKey(page, 'End'))
  await page.keyboard.press(await navigationKey(page, 'Home'))
  await page.keyboard.press('Delete')
  expect(await current(page)).toBe('e suis. Oui.')

  review = await reviewAt(page, 'Un.\n\n', 'Deux.')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(review.locator('del + del')).toHaveCount(1)
  await page.keyboard.press('Delete')
  expect(await current(page)).toBe('Un.eux.')

  review = await reviewAt(page, 'Un. ', 'Deux mots.')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('!')
  for (const _ of 'Deux ') await page.keyboard.press('Delete')
  await expect(review.locator('ins + del')).toHaveCount(1)
  await page.keyboard.press('Enter')
  expect(await current(page)).toBe('Un!\nmots.')

  review = await reviewAt(page, 'Un. ', 'Deux.')
  await page.keyboard.press('Backspace')
  await review.evaluate(el => getSelection()!.setBaseAndExtent(el.firstChild!, 1, el.firstChild!, 3))
  await page.keyboard.press('Delete')
  expect(await current(page)).toBe('UDeux.')
})

test('Enter at the end of the text adds one line break, and Backspace takes it back', async ({ page }) => {
  const review = await reviewAt(page, 'Je parle.', '')
  const press = async (...keys: string[]) => { for (const key of keys) await page.keyboard.press(key) }
  const wording = () => review.evaluate(el => [...el.childNodes].filter(node => node.nodeName !== 'DEL').map(node => node.textContent).join(''))
  await press('Enter')
  expect(await wording()).toBe('Je parle.\n')
  await press('Backspace')
  await expect(review.locator('del,ins')).toHaveCount(0)
  await press('Enter', 'x', 'Backspace')
  expect(await wording()).toBe('Je parle.\n')
  await press('Backspace')
  await expect(review.locator('del,ins')).toHaveCount(0)
  await press('Enter', 'Enter')
  expect(await wording()).toBe('Je parle.\n\n')
  await page.keyboard.type('Oui.')
  expect(await wording()).toBe('Je parle.\n\nOui.')
  await press('Backspace', 'Enter')
  await page.keyboard.type('Non.')
  expect(await wording()).toBe('Je parle.\n\nOui\nNon.')
  await press('Enter')
  await paste(page, 'Bien.\r\n')
  await page.keyboard.type('Fin.')
  expect(await wording()).toBe('Je parle.\n\nOui\nNon.\nBien.\nFin.')
})

test('text added after a removed ending keeps its line breaks and stays in view', async ({ page }) => {
  const review = await reviewAt(page, 'Je parle.', '')
  const wording = () => review.evaluate(el => [...el.childNodes].filter(node => node.nodeName !== 'DEL').map(node => node.textContent).join(''))
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Oui.')
  expect(await wording()).toBe('Je parle\nOui.')
  await page.keyboard.press('Control+z')
  expect(await wording()).toBe('Je parle\nOui')
  await page.keyboard.press(await navigationKey(page, 'End'))
  await paste(page, '\nLigne.'.repeat(40) + '\n')
  await page.keyboard.press('Enter')
  const bottom = () => page.locator('.review-surface').evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)
  expect(await page.locator('.review-surface').evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(200)
  expect(await bottom()).toBeLessThan(2)
  await page.keyboard.type('x')
  expect(await wording()).toMatch(/Ligne\.\n\nx$/)
  expect(await bottom()).toBeLessThan(2)
})

test('Enter over a selection beside a removed line break adds one', async ({ page }) => {
  const review = await reviewAt(page, 'Un.', '\nDeux.')
  await page.keyboard.press('Delete')
  await expect(review.locator('del')).toHaveText('\n')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Enter')
  expect(await review.evaluate(el => [...el.childNodes].filter(node => node.nodeName !== 'DEL').map(node => node.textContent).join(''))).toBe('Un\nDeux.')
})

test('a line break before a deleted last line stays while typing elsewhere', async ({ page }) => {
  const review = await reviewAt(page, 'un.\nDeux.', '')
  for (const _ of 'Deux.') await page.keyboard.press('Backspace')
  await page.keyboard.press(await navigationKey(page, 'Control+Home'))
  await page.keyboard.type('Et ')
  await expect(review.locator('ins')).toHaveText('Et ')
  expect(await review.textContent()).toBe('Et un.\nDeux.')
})

test('decomposed accents keep their marks, their stored form and the caret', async ({ page }) => {
  const stored = "J'ai très aimé le café.".normalize('NFD')
  const before = "J'ai très".normalize('NFD')
  const review = await reviewAt(page, before, stored.slice(before.length))
  for (const _ of 'tre\u0300s') await page.keyboard.press('Backspace')
  await page.keyboard.type('bien')
  await expect(review.locator('ins')).toHaveText('bien')
  expect(await review.locator('del').textContent()).toBe('très'.normalize('NFD'))
  await previewing(page).check()
  expect(await review.textContent()).toBe(stored.replace('très'.normalize('NFD'), 'bien'))
  await markup(page).check()
  await expect(review.locator('ins')).toHaveText('bien')
  await previewing(page).uncheck()
  await tracking(page).uncheck()
  expect(await page.locator('textarea.manuscript').inputValue()).toBe(stored)
  await tracking(page).check()
  await expect(review.locator('ins')).toHaveText('bien')
  await review.locator('ins').evaluate(el => {
    el.parentElement!.focus()
    getSelection()!.collapse(el.firstChild, 4)
  })
  for (const _ of 'bien') await page.keyboard.press('Backspace')
  // Typed accents are composed. The sentence goes back to its stored form.
  await page.keyboard.type('très')
  await expect(review.locator('del,ins')).toHaveCount(0)
  expect(await review.textContent()).toBe(stored)
  await page.keyboard.type('!')
  expect(await review.textContent()).toBe(stored.replace(' aim', '! aim'))
})

test('the caret stays put when the accents on both sides go back to their stored form', async ({ page }) => {
  const text = 'Été très aimé là-bas.'
  const review = await reviewAt(page, text.normalize('NFD'), '')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.insertText(text.replace('très', 'tres'))
  await review.locator('ins').evaluate(el => getSelection()!.collapse(el.firstChild, 3))
  await page.keyboard.press('Backspace')
  await page.keyboard.insertText('è')
  await expect(review.locator('del,ins')).toHaveCount(0)
  await page.keyboard.insertText('X')
  expect(await current(page)).toBe(text.replace('très', 'trèXs').normalize('NFD'))
})

test('a fix that removes feedback says so once until undo or review', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Je vais à le cinéma à Lille.']))
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await tracking(page).check()
  await correct(page.locator('.review'), 'à le', 'au')
  await expect(page.locator('ins')).toHaveText('au')
  await page.getByRole('button', { name: /^(Start recording|Resume)$/ }).click()
  await page.evaluate(() => window.fake.emit([], 'Et puis'))
  const input = page.locator('textarea.manuscript')
  const live = page.locator('.live')
  const removal = page.locator('.removal')
  const notice = 'Removed a correction. Undo to restore.'
  await expect(live).toHaveText('Et puis')
  await expect(removal).toHaveCount(0)
  await page.locator('.sheet-heading').evaluate(el => {
    const said: (string | null | undefined)[] = []
    Object.assign(window, { said })
    new MutationObserver(() => said.push(el.querySelector('.removal')?.textContent))
      .observe(el, { childList: true, characterData: true, subtree: true })
  })
  const box = await input.boundingBox()
  await input.evaluate((t: HTMLTextAreaElement) => {
    t.focus()
    t.setSelectionRange(t.value.indexOf('Lille'), t.value.indexOf('Lille') + 5)
  })
  await page.keyboard.type('Ly')
  // The notice waits while a phrase is being recognized.
  await expect(live).toHaveText('Et puis')
  await expect(removal).toHaveCount(0)
  expect(await input.boundingBox()).toEqual(box)
  await page.evaluate(() => window.fake.emit([]))
  await expect(page.getByText(notice)).toBeVisible()
  await expect(live).toHaveCount(0)
  await page.keyboard.type('on')
  await expect(input).toHaveValue('Je vais à le cinéma à Lyon.')
  await expect(page.getByText(notice)).toBeVisible()
  expect(await input.boundingBox()).toEqual(box)
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([notice])
  for (const _ of 'yon') await page.keyboard.press('Control+z')
  await expect(input).toHaveValue('Je vais à le cinéma à L.')
  await expect(page.getByText(notice)).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(input).toHaveValue('Je vais à le cinéma à Lille.')
  await expect(removal).toHaveCount(0)
  await page.keyboard.press('Control+Shift+z')
  await expect(page.getByText(notice)).toBeVisible()
  await page.evaluate(() => window.fake.emit([], 'Et puis'))
  await expect(live).toHaveText('Et puis')
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await tracking(page).check()
  await expect(page.locator('.review')).toHaveText('Je vais à le cinéma à L.')
  await expect(removal).toHaveCount(0)
  await tracking(page).uncheck()
  await expect(input).toBeVisible()
  await expect(removal).toHaveCount(0)
  // Redo removes the restored correction again, here and in review.
  await page.keyboard.press('Control+z')
  await expect(input).toHaveValue('Je vais à le cinéma à Lille.')
  await page.keyboard.press('Control+Shift+z')
  await expect(page.getByText(notice)).toBeVisible()
  await tracking(page).check()
  await expect(removal).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(page.locator('ins')).toHaveText('au')
  await page.keyboard.press('Control+Shift+z')
  await expect(page.getByText(notice)).toBeVisible()
})

test('a removal notice does not follow a page change, and clearing the example gives none', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  await tracking(page).uncheck()
  const input = page.locator('textarea.manuscript')
  const removal = page.locator('.removal')
  const example = await input.inputValue()
  await page.getByRole('button', { name: 'Clear example' }).click()
  await expect(input).toHaveValue('')
  await expect(removal).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(input).toHaveValue(example)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => document.fonts.ready)
  // Focus can scroll the page, so it comes before the measurement.
  await input.focus()
  await page.evaluate(() => window.scrollTo(0, 0))
  const box = await input.boundingBox()
  await input.fill('')
  await expect(removal).toHaveText('Removed 3 corrections and 2 reformulations. Undo to restore.')
  expect(await input.boundingBox()).toEqual(box)
  await input.fill('Bonjour.')
  await expect(removal).toContainText('Removed 3 corrections')
  await page.getByRole('button', { name: 'New page' }).click()
  await expect(input).toHaveValue('')
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(input).toHaveValue('Bonjour.')
  await expect(removal).toHaveCount(0)
})

test('leaving Preview returns to the text field when the question was previewed there', async ({ page }) => {
  const review = await correctedSentence(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const input = page.locator('textarea.manuscript')
  await tracking(page).uncheck()
  await input.fill('Bonjour. Je vais à le cinéma.')
  await previewing(page).check()
  await expect(review).not.toBeEditable()
  await markup(page).check()
  await expect(review.locator('ins')).toHaveText('au')
  await previewing(page).uncheck()
  await expect(input).toHaveValue('Bonjour. Je vais à le cinéma.')
  await previewing(page).check()
  await markup(page).check()
  await button('New page').click()
  await button('Previous page').click()
  await expect(review).not.toBeEditable()
  await expect(review.locator('ins')).toHaveText('au')
  await previewing(page).uncheck()
  await expect(input).toHaveValue('Bonjour. Je vais à le cinéma.')
  await input.fill('Bonjour. Je vais à la mer.')
  await expect(page.locator('.removal')).toContainText('Removed a correction')
  await previewing(page).check()
  await previewing(page).uncheck()
  await expect(input).toHaveValue('Bonjour. Je vais à la mer.')
  await expect(page.locator('.removal')).toHaveCount(0)
})

test('preview, edit and navigate keep separate documents and undo histories', async ({ page }, info) => {
  const review = await correctedSentence(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(button('Previous page')).toBeDisabled()
  await expect(button('Corrected')).toHaveCount(0)
  await expect(button('Reformulate')).toHaveCount(0)
  await reformulate(review, 'cinéma', 'théâtre')
  await previewing(page).check()
  await expect(review).not.toBeEditable()
  await expect(review).toHaveText('Je vais au théâtre.')
  await markup(page).check()
  await expect(review.locator('ins')).toHaveText('au')
  await expect(page.locator('.notes .rewritten')).toHaveText('théâtre')
  // Recording may start here, because it leaves the preview.
  await expect(button('Start recording')).toBeEnabled()
  await expect(button('Undo')).toBeDisabled()
  await page.keyboard.press('Control+z')
  await page.screenshot({ path: info.outputPath('preview.png') })
  await button('New page').click()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('')
  await expect(button('Undo')).toBeDisabled()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Deuxième réponse.')
  await button('Previous page').click()
  await expect(review).not.toBeEditable()
  await expect(page.locator('.notes .rewritten')).toHaveText('théâtre')
  await previewing(page).uncheck()
  await expect(review).toBeEditable()
  await expect(tracking(page)).toBeChecked()
  await button('Undo').click()
  await expect(page.locator('.notes .rewritten')).toHaveCount(0)
  await button('Redo').click()
  await button('Next page').click()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Deuxième réponse.')
  await button('New page').click()
  await expect(page.getByText('Question 3', { exact: true })).toBeVisible()
  await fakePrint(page)
  await button('Export PDF').click()
  await expect(page.locator('.print-question h2')).toHaveText(['Question 1', 'Question 2'])
  await expect(page.locator('.print-question del')).toHaveText('à le')
  await expect(page.locator('.print-question ins')).toHaveText('au')
  await expect(page.locator('.print-question .rewrite-source')).toHaveText('cinéma')
  await expect(page.locator('.print-question .alternative')).toHaveText('théâtre')
  await expect(page.locator('.print-only .clean .sentence')).toHaveText(['Je vais au théâtre.', 'Deuxième réponse.'])
  expect(await handouts(page)).toHaveLength(1)
})

test('navigation waits for the last speech result and keeps it on its question', async ({ page }) => {
  await fakeSpeech(page)
  const mock = await mockGemini(page)
  await configure(page, 'Automatic')
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.'])
    Object.assign(window.fake, { stop() {
      setTimeout(() => {
        window.fake.emit(['Bonjour.', 'Au revoir.'])
        window.fake.onend()
      }, 50)
    } })
  })
  await page.getByRole('button', { name: 'New page' }).click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('')
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(page.locator('.review')).toHaveText('Bonjour. Au revoir.')
  await expect(tracking(page)).toBeChecked()
  await tracking(page).uncheck()
  await page.getByRole('button', { name: 'Next page' }).click()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(tracking(page)).not.toBeChecked()
  await recorder(page).click()
  await page.evaluate(() => window.fake.onend())
  await expect(tracking(page)).toBeChecked()
  await expect(page.getByRole('dialog', { name: 'AI suggestions' })).toBeHidden()
  expect(mock.calls).toHaveLength(0)
})

test('a failed run ends before another starts and keeps its late final once', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Bonjour.'], 'Au'))
  await page.clock.runFor(3000)
  await page.evaluate(() => {
    window.fake.onerror({ error: 'aborted' })
    window.fake.onerror({ error: 'network' })
  })
  await expect(page.getByRole('alert')).toHaveText('Speech service connection lost. Check your network and retry.')
  await expect(page.getByRole('button', { name: 'Pausing…' })).toBeDisabled()
  await page.clock.runFor(2000)
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.', 'Au revoir.'])
    window.fake.emit(['Bonjour.', 'Au revoir.'])
    window.fake.onend()
    window.fake.emit(['Bonjour.', 'Au revoir.', 'Trop tard.'])
  })
  await expect(page.locator('.review')).toHaveText('Bonjour. Au revoir.')
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await expect(page.getByRole('alert')).toContainText('connection lost')
  await expect(page.getByLabel('Recording time')).toHaveText('00:03')
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await page.clock.runFor(4000)
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(tracking(page)).not.toBeChecked()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('recording starts again after a denial, even if the browser never ends the denied run', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => {
    window.fake.onend()
    // A denied run reports the error without ever starting.
    Object.assign(Object.getPrototypeOf(window.fake), {
      start() { Object.assign(window, { fake: this }) },
      abort() { document.title = 'aborted' },
    })
  })
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Starting… Click to cancel')
  await page.evaluate(() => window.fake.onerror({ error: 'not-allowed' }))
  await expect(page.getByRole('alert')).toContainText('Allow microphone access in site settings and retry.')
  await page.clock.runFor(3900)
  await expect(recorder(page)).toHaveAccessibleName('Pausing…')
  await page.clock.runFor(200)
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await expect(page).toHaveTitle('aborted')
  await expect(page.getByRole('alert')).toHaveText(/^Microphone access denied/)
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Starting… Click to cancel')
  await page.evaluate(() => {
    window.fake.onstart()
    window.fake.emit(['Bonjour.'])
  })
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Bonjour.')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.clock.runFor(4000)
  await expect(recorder(page)).toHaveAccessibleName('Pause')
})

test('Pause keeps a late final and warns only when the end never comes', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => {
    Object.assign(Object.getPrototypeOf(window.fake), { stop() {} })
    window.fake.emit(['Bonjour.'])
  })
  const pause = page.getByRole('button', { name: 'Pause', exact: true })
  const review = page.locator('textarea.manuscript')
  await pause.click()
  await page.clock.runFor(3000)
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.', 'Au revoir.'])
    window.fake.onend()
  })
  await expect(review).toHaveValue('Bonjour. Au revoir.')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await record(page).click()
  await pause.click()
  await page.clock.runFor(4000)
  await expect(page.getByRole('alert')).toHaveText(`Recognition did not finish in time. ${incomplete} Check the end of the transcript.`)
  await page.evaluate(() => window.fake.emit(['Trop tard.']))
  await expect(review).toHaveValue('Bonjour. Au revoir.')
  await record(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a start canceled before listening does not warn about a phrase', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => {
    window.fake.onend()
    Object.assign(Object.getPrototypeOf(window.fake), { start() {}, stop() {} })
  })
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Starting… Click to cancel')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pausing…')
  await page.clock.runFor(4000)
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('the preview keeps the warning about a cut-off phrase until the text is edited', async ({ page }, info) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => {
    Object.assign(window.fake, { stop() {} })
    window.fake.emit(['Bonjour.'], 'Au')
  })
  await expect(previewing(page)).toBeDisabled()
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.clock.runFor(4000)
  const alert = page.getByRole('alert')
  await previewing(page).check()
  await expect(alert).toContainText(incomplete)
  await page.screenshot({ path: info.outputPath('preview-warning.png') })
  await page.getByRole('button', { name: 'New page' }).click()
  await expect(alert).toHaveCount(0)
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(previewing(page)).toBeChecked()
  await expect(alert).toContainText(incomplete)
  await previewing(page).uncheck()
  await expect(alert).toContainText(incomplete)
  await page.locator('textarea.manuscript').press(await navigationKey(page, 'End'))
  await page.keyboard.type(' Au revoir.')
  await expect(alert).toHaveCount(0)
  await previewing(page).check()
  await expect(alert).toHaveCount(0)
})

test('a click that saves the reformulation still works while the warning goes away', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => {
    Object.assign(Object.getPrototypeOf(window.fake), { stop() {} })
    window.fake.emit(['Je vais au marché.'])
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const alert = page.getByRole('alert')
  const alternative = page.locator('.notes .rewritten')
  const press = async (target: Locator) => {
    await tracking(page).check()
    await page.locator('.review').evaluate((el: HTMLElement) => {
      el.focus()
      getSelection()!.setBaseAndExtent(el.firstChild!, 11, el.firstChild!, 17)
    })
    await page.clock.runFor(100)
    await page.keyboard.type('cinéma')
    await expect(windowOf(page).box).toHaveValue('cinéma')
    const { x, y, width, height } = (await target.boundingBox())!
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await expect(alternative).toHaveText('cinéma')
    await page.mouse.up()
  }
  const cutOff = async () => {
    await button('Pause').click()
    await page.clock.runFor(4000)
    await expect(alert).toContainText(incomplete)
  }
  await cutOff()
  await press(previewing(page))
  await expect(previewing(page)).toBeChecked()
  await expect(alert).toHaveCount(0)
  await previewing(page).uncheck()
  await button('Undo').click()
  await button('Resume').click()
  await cutOff()
  // A disabled button never reports the release.
  await expect(button('Previous page')).toBeDisabled()
  await press(button('Previous page'))
  await expect(alert).toHaveCount(0)
})

test('a connection error that never ends gives one notice', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.'])
    window.fake.onerror({ error: 'network' })
  })
  await page.clock.runFor(4100)
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await expect(page.getByRole('alert')).toHaveText('Speech service connection lost. Check your network and retry.')
})

test('adding or clearing the example, Undo and Redo each clear the warning', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => Object.assign(Object.getPrototypeOf(window.fake), { stop() {} }))
  const alert = page.getByRole('alert')
  for (const name of ['Try example', 'Clear example', 'Undo', 'Redo']) {
    await page.evaluate(() => window.fake.emit([], 'Au'))
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await page.clock.runFor(4000)
    await expect(alert).toContainText(incomplete)
    await page.getByRole('button', { name, exact: true }).click()
    await expect(alert).toHaveCount(0)
    await record(page).click()
    await expect(recorder(page)).toHaveAccessibleName('Pause')
  }
})

test('a pause that fails warns about the last phrase, except after silence', async ({ page }) => {
  await fakeSpeech(page)
  const alert = page.getByRole('alert')
  const warning = `Recognition stopped early. ${incomplete} Check the end of the transcript.`
  for (const [error, ...notices] of [
    ['no-speech', 'No speech detected. Continue when you’re ready.'],
    ['aborted', warning, 'Recognition was interrupted. Continue when you’re ready.'],
    ['', warning],
  ]) {
    await page.evaluate(error => {
      Object.assign(window.fake, { stop() {
        if (!error) throw new Error('Internal stop error')
        window.fake.onerror({ error })
        window.fake.onend()
      } })
      window.fake.emit(['Bonjour.'])
    }, error)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await previewing(page).check()
    await expect(alert).toHaveText(notices)
    await previewing(page).uncheck()
    await record(page).click()
    await expect(alert).toHaveCount(0)
  }
})

test('a page change names the question whose last phrase was cut off', async ({ page }, info) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => {
    Object.assign(window.fake, { stop() {} })
    window.fake.emit(['Bonjour.'], 'Au')
  })
  const alert = page.getByRole('alert')
  await page.getByRole('button', { name: 'New page' }).click()
  await page.clock.runFor(4000)
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await expect(alert).toHaveText(`Question 1: Recognition did not finish in time. ${incomplete} Check the end of the transcript.`)
  await page.screenshot({ path: info.outputPath('page-warning.png') })
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Oui.')
  await expect(alert).toContainText('Question 1:')
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(alert).toHaveCount(0)
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(page.locator('.review')).toHaveText('Bonjour.')
  await expect(alert).toHaveText(`Recognition did not finish in time. ${incomplete} Check the end of the transcript.`)
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await expect(alert).toHaveCount(0)
})

test('a page change does not repeat a warning that was already shown', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await page.evaluate(() => {
    Object.assign(Object.getPrototypeOf(window.fake), {
      stop() {},
      start(this: Window['fake']) {
        this.onerror({ error: 'not-allowed' })
        this.onend()
      },
    })
    window.fake.emit(['Bonjour.'])
  })
  const alert = page.getByRole('alert')
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.clock.runFor(4000)
  await expect(alert).toContainText(incomplete)
  await record(page).click()
  await expect(alert).toHaveText([/^Recognition did not finish in time/, /^Microphone access denied/])
  await page.getByRole('button', { name: 'New page' }).click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await expect(alert).toHaveCount(0)
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(alert).toContainText(incomplete)
})

test('backspacing a middle rewrite away keeps its correction and both adjacent sentences', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Bonjour. Je vais à le cinéma. Et toi ?')
  await tracking(page).check()
  const review = page.locator('.review')
  await correct(review, 'à le', 'au')
  await reformulate(review, 'cinéma', 'théâtre')
  await expect(review).toHaveText('Bonjour. Je vais à leau cinéma. Et toi ?')
  await page.locator('.notes .rewritten').click()
  for (const _ of 'théâtre') await page.keyboard.press('Backspace')
  await expect(windowOf(page).box).toHaveValue('')
  await previewing(page).check()
  await expect(review).toHaveText('Bonjour. Je vais au cinéma. Et toi ?')
  await markup(page).check()
  await expect(review).toHaveText('Bonjour. Je vais à leau cinéma. Et toi ?')
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
})

test('a recording is paused before its preview, and leaving that returns to direct editing', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Je parle français.']))
  const review = page.locator('.review')
  await expect(previewing(page)).toBeDisabled()
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await previewing(page).check()
  await expect(review).toHaveText('Je parle français.')
  await expect(review).not.toBeEditable()
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await page.evaluate(() => window.fake.emit(['Je parle français.', 'Suite.']))
  await previewing(page).uncheck()
  await expect(page.locator('textarea.manuscript')).toBeEditable()
  await expect(page.locator('textarea.manuscript')).toHaveValue('Je parle français.')
  await expect(tracking(page)).not.toBeChecked()
})

const film = "J'ai beaucoup aimé le film."

test('leaving the preview returns to the text field after a recording without words', async ({ page }) => {
  await fakeSpeech(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Pause').click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Je vais au marché.')
  await previewing(page).check()
  await previewing(page).uncheck()
  await expect(page.locator('textarea.manuscript')).toBeEditable()
})

test('preview and navigation preserve the chosen mode after interrupted dictation', async ({ page }) => {
  await fakeSpeech(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const review = page.locator('.review')
  const interrupt = () => page.evaluate(() => {
    window.fake.emit(['Je vais à le marché.'])
    window.fake.onend()
  })
  await interrupt()
  await page.getByLabel('Recognition mode').selectOption('browser')
  await previewing(page).check()
  await previewing(page).uncheck()
  await expect(review).toBeEditable()
  await tracking(page).uncheck()
  await previewing(page).check()
  await previewing(page).uncheck()
  await expect(page.locator('textarea.manuscript')).toBeEditable()
  await button('New page').click()
  await page.getByLabel('Recognition mode').selectOption('local')
  await page.getByRole('button', { name: 'Start recording' }).click()
  await interrupt()
  await page.getByLabel('Recognition mode').selectOption('browser')
  await button('Previous page').click()
  await button('Next page').click()
  await expect(review).toBeEditable()
})

async function reviewed(page: Page, text = 'Bonjour. ' + film + ' Et toi ?') {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Transcript' }).fill(text)
  await tracking(page).check()
  return page.locator('.review')
}

test('typing over a selection opens a window, and saving it is one undo step', async ({ page }, info) => {
  const review = await reviewed(page)
  const { dialog, box } = windowOf(page)
  const wording = await review.textContent()
  await select(review, 'beaucoup aimé')
  await expect(dialog).toHaveCount(0)
  await expect(correctionHint(page)).toBeVisible()
  await page.keyboard.type('adoré')
  await expect(box).toBeFocused()
  await expect(box).toHaveValue("adoré")
  expect(await box.evaluate(el => el.matches(':lang(fr-FR)'))).toBe(true)
  await expect(review).toHaveText(wording!)
  const highlighted = () => page.evaluate(() => [...CSS.highlights.get('reformulating') ?? []].map(String))
  expect(await highlighted()).toEqual(['beaucoup aimé'])
  await expect(dialog.locator('.selection-preview')).toHaveText('beaucoup aimé')
  expect(await review.evaluate(el => getComputedStyle(el, '::highlight(reformulating)').backgroundColor)).toBe('rgb(204, 231, 223)')
  await page.screenshot({ path: info.outputPath('window.png') })
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  expect(await highlighted()).toEqual([])
  const alternative = page.locator('.notes .rewritten')
  await expect(alternative).toHaveText("adoré")
  await expect(review.locator('del,ins')).toHaveCount(0)
  await expect(review).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect(alternative).toHaveCount(0)
  await page.keyboard.press('Control+Shift+z')
  await expect(alternative).toHaveText("adoré")
  await page.keyboard.type(' Vraiment.')
  await expect(review).toContainText('aimé Vraiment. le film.')
  await expect(alternative).toHaveText("adoré")
  await select(review, 'toi')
  await page.keyboard.type('vous')
  expect(await highlighted()).toEqual(['toi'])
})

test('deleting, cutting or breaking a selection stays a correction', async ({ page }) => {
  const review = await reviewed(page)
  for (const key of ['Delete', 'ControlOrMeta+x', 'Enter']) {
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
  await page.keyboard.press('ControlOrMeta+v')
  await expect(box).toHaveValue("été\nravi par")
  await page.keyboard.press('Escape')

  const keys = await context.newCDPSession(page)
  const compose = (text: string, range = {}) =>
    keys.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length, ...range })
  await select(review, 'beaucoup aimé')
  await compose('^')
  await expect(dialog).toHaveCount(0)
  await keys.send('Input.insertText', { text: 'ê' })
  await page.keyboard.type('tre')
  await expect(box).toHaveValue("être")
  await expect(review.locator('del,ins')).toHaveCount(0)
  await expect(review).toContainText(film)
  await compose('´')
  await box.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await box.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  await keys.send('Input.insertText', { text: 'é' })
  await expect(box).toHaveValue("êtreé")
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
  await expect(box).toHaveValue('ê')
})

test('Done, clicking away and Tab save the window, and Escape or Cancel discards it', async ({ page }) => {
  const review = await reviewed(page)
  const { dialog, box } = windowOf(page)
  const alternative = page.locator('.notes .rewritten')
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
  await expect(alternative).toHaveText("adoré")
  await expect(review).toBeFocused()
  await attempt(' ce film', () => dialog.getByRole('button', { name: 'Cancel' }).click())
  await expect(alternative).toHaveText('adoré')
  await expect(review).toBeFocused()
  await attempt(' vu', () => page.getByRole('heading', { name: 'Transcript' }).click())
  await expect(alternative).toHaveText("adoré vu")
  await expect(review).not.toBeFocused()
  await attempt(' revu', async () => {
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeFocused()
    await page.keyboard.press('Tab')
  })
  await expect(alternative).toHaveText("adoré vu revu")
  await attempt(' détesté', () => page.keyboard.press('Shift+Tab'))
  await expect(alternative).toHaveText("adoré vu revu détesté")
  await expect(review).toBeFocused()

  await select(review, 'beaucoup aimé')
  await page.keyboard.type(' ')
  await box.fill('aimé')
  await dialog.getByText('Enter to save').click()
  // Another browser window takes the focus but leaves the box active.
  await box.dispatchEvent('focusout')
  await page.keyboard.type(' un peu')
  await expect(box).toHaveValue("aimé un peu")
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
  await expect(page.locator('.notes .rewritten')).toHaveText(['Uni', 'vous'])
  await page.keyboard.type('beaux ')
  await expect(review.locator('ins')).toHaveText('beaux')
  await expect(review).toContainText('Trois beaux ans.')
  await select(review, 'Un')
  await page.keyboard.type('e')
  await aim('ans.', 'right')
  await expect(page.locator('.notes .rewritten')).toHaveText(['Unie', 'vous'])
  // macOS selects the word under a context click. Move to its start to type a correction.
  if (await page.evaluate(() => !getSelection()!.isCollapsed)) await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('longs ')
  await expect(review).toContainText('Trois beaux longs ans.')
  await select(review, 'Deux')
  await page.keyboard.type('2')
  await page.locator('.notes').getByRole('button', { name: 'vous' }).click()
  await expect(page.locator('.notes .rewritten')).toHaveText(['Unie', '2', 'vous'])
  await expect(box).toHaveValue('vous')
  await page.keyboard.type(' Bien ?')
  await page.locator('.notes').getByRole('button', { name: 'Unie' }).click({ button: 'right' })
  await expect(page.locator('.notes .rewritten')).toHaveText(['Unie', '2', 'vous Bien ?'])
  await expect(dialog).toHaveCount(0)
  // A click from a script moves no focus.
  await page.locator('.notes').getByRole('button', { name: 'Unie' }).click()
  await page.keyboard.type(' Voilà.')
  await page.locator('.notes').getByRole('button', { name: '2' }).dispatchEvent('click')
  await expect(box).toHaveValue('2')
  await expect(box).toBeFocused()
  await expect(page.locator('.notes .rewritten')).toHaveText(['Unie Voilà.', '2', 'vous Bien ?'])
})

test('a selection dragged while the window is open is reformulated next', async ({ page }) => {
  const review = await reviewed(page, film + '\n\n\n\n\n\nHier, je suis allé au marché.\nQuestion facile. Oui.')
  const { box } = windowOf(page)
  await drag(review, 'facile')
  await page.keyboard.type('dure')
  await drag(review, 'beaucoup aimé')
  await page.keyboard.type('adoré')
  await expect(box).toHaveValue("adoré")
  // Saving that one moves the lines below it, but not from under the pointer.
  await drag(review, 'au marché')
  await page.keyboard.type('à la gare')
  await expect(box).toHaveValue('à la gare')
  await page.keyboard.press('Enter')
  await expect(page.locator('.notes .rewritten')).toHaveText(["adoré", 'à la gare', 'dure'])
  await expect(review.locator('del,ins')).toHaveCount(0)
})

test('a key held down to open or close the window does nothing more', async ({ page }) => {
  const review = await reviewed(page)
  const { dialog, box } = windowOf(page)
  const hold = async (key: string) => {
    for (let i = 0; i < 3; i++) await page.keyboard.down(key)
    await page.keyboard.up(key)
  }
  const saved = 'Bonjour. ' + film + " Et toi ?"
  await select(review, 'beaucoup aimé')
  await hold('o')
  await expect(box).toHaveValue("ooo")
  await hold('Enter')
  await expect(dialog).toHaveCount(0)
  expect(await review.textContent()).toBe(saved)
  for (const key of ['Enter', 'Space']) {
    await review.focus()
    await page.keyboard.press('Tab')
    await hold(key)
    await expect(box).toHaveValue("ooo")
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
  const lines = page.locator('.notes .alternative')
  const line = lines.last()
  await expect(lines).toHaveCount(2)
  await line.click()
  await expect(box).toHaveValue("Le film m'a beaucoup plu.")
  await page.keyboard.type(' Et toi ?')
  await page.keyboard.press('Enter')
  await expect(line).toContainText("Le film m'a beaucoup plu. Et toi ?")
  await button('Undo').click()
  for (const key of ['Enter', 'Space']) {
    await review.focus()
    await page.keyboard.press('Tab')
    await expect(lines.first()).toBeFocused()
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
  await expect(lines).toHaveCount(1)
  await expect(lines).not.toContainText('Le film')
  await button('Undo').click()
  await previewing(page).check()
  await markup(page).check()
  await line.click()
  await line.focus()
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
  for (let i = 0; i < 6; i++) await page.keyboard.press('ControlOrMeta+z')
  await expect(box).toHaveValue("a")
  await expect(box).toBeFocused()
  await expect(review.locator('ins')).toHaveText('alors')
  for (let i = 0; i < 6; i++) await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(box).toHaveValue("ado")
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
  await page.getByLabel('Recognition mode').selectOption('local')
  const { dialog, box } = windowOf(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const alternative = page.locator('.notes .rewritten')
  const printed = page.locator('.print-question .alternative')
  const write = async (typed: string) => {
    await select(review, 'beaucoup aimé')
    await page.keyboard.type(typed[0])
    await expect(dialog).toBeVisible()
    await box.fill(typed)
  }
  await write('adoré')
  await previewing(page).check()
  await expect(review).not.toBeEditable()
  await expect(review).toHaveText("Bonjour. J'ai adoré le film. Et toi ?")
  await previewing(page).uncheck()
  await expect(alternative).toHaveText("adoré")
  await write('vu')
  await button('New page').click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await button('Previous page').click()
  await expect(alternative).toHaveText("vu")
  await write('revu')
  await button('Next page').click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await button('Previous page').click()
  await expect(alternative).toHaveText("revu")
  await write('prévu')
  await tracking(page).uncheck()
  await expect(dialog).toHaveCount(0)
  await tracking(page).check()
  await expect(alternative).toHaveText("prévu")
  await write('raté')
  await button('Undo').click()
  await expect(alternative).toHaveText("prévu")
  await button('Redo').click()
  await expect(alternative).toHaveText("raté")
  await write('filmé')
  await button('Export PDF').click()
  await expect(printed).toContainText("filmé")
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await write('fini')
  // The browser's own print command moves no focus.
  await page.evaluate(() => window.print())
  await expect(printed).toContainText("fini")
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await write('commencé')
  // Behind another tab, the page hears of no focus change.
  await page.evaluate(() => addEventListener('focusout', event => event.stopImmediatePropagation(), true))
  await button('Start recording').click()
  await decide(false)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(alternative).toHaveText("commencé")
  await write('repris')
  await button('Start recording').click()
  await decide(true)
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await button('Pause').click()
  await tracking(page).check()
  await expect(alternative).toHaveText("repris")
})

test('recording that starts late leaves the focus on Pause', async ({ page }) => {
  const decide = await slowSpeech(page)
  await reviewed(page)
  await page.getByLabel('Recognition mode').selectOption('local')
  await page.getByRole('button', { name: 'Start recording' }).press('Enter')
  await decide(true)
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('textarea.manuscript')).toBeVisible()
})

test('the window stays beside its sentence and inside a small screen', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const review = await reviewed(page, Array.from({ length: 40 }, (_, i) => 'Voici la phrase numéro ' + (i + 1) + '.').join(' '))
  const { dialog, box } = windowOf(page)
  const place = () => page.evaluate(() => {
    const { top, bottom } = ([...CSS.highlights.get('reformulating')!][0] as Range).getBoundingClientRect()
    const window = document.querySelector('[role=dialog][aria-label=Reformulation]')!.getBoundingClientRect()
    return { above: top - window.bottom, below: window.top - bottom, left: window.left, right: window.right }
  })
  const field = (await page.locator('.review-surface').boundingBox())!
  await page.locator('.review-surface').evaluate(el => { el.scrollTop = 0 })
  await select(review, 'numéro 5')
  await page.keyboard.type('cinq')
  expect((await place()).below).toBeCloseTo(8, 0)
  await page.screenshot({ path: info.outputPath('mobile-window.png') })
  await page.locator('.review-surface').evaluate(el => { el.scrollTop = 60 })
  await expect.poll(async () => (await place()).below).toBeCloseTo(8, 0)
  // At rest nothing shifts it by a part of a pixel, which would blur it. Rounding may leave less than a billionth.
  await expect(dialog).toHaveCSS('transform', /^matrix\(1, 0, 0, 1, 0, (0|-?[\d.]+e-[1-9]\d)\)$/)
  await page.keyboard.press('Escape')
  await page.locator('.review-surface').evaluate(el => { el.scrollTop = 0 })
  await select(review, 'numéro 13')
  await page.keyboard.type('treize')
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
  expect(await page.locator('.review-surface').boundingBox()).toEqual(field)
  // The sentence can scroll out of the field, but the window stays at its edge.
  await page.locator('.review-surface').evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(async () => (await dialog.boundingBox())!.y).toBeCloseTo(field.y + 8, 0)
  await review.press('ControlOrMeta+a')
  await page.keyboard.type('Z')
  await expect(box).toHaveValue('treizeZ')
  await box.fill('Long.\n'.repeat(30))
  const { y, height } = (await dialog.boundingBox())!
  expect(y).toBeGreaterThanOrEqual(0)
  expect(y + height).toBeLessThanOrEqual(844)
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => [scrollX, scrollY, document.documentElement.scrollWidth])).toEqual([0, 0, 390])
  // A notice above the transcript pushes it down, here when the last edit can't be saved.
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => { throw new DOMException('Full', 'QuotaExceededError') }
  })
  await correct(review, 'numéro 2', 'numéro deux')
  await select(review, 'numéro 3')
  await page.locator('.review-surface').evaluate(el => { el.scrollTop = 0 })
  await page.keyboard.type('trois')
  await expect(dialog).toBeVisible()
  expect(await page.getByRole('alert').count()).toBe(0)
  await expect(page.getByRole('alert')).toBeVisible()
  expect((await page.locator('.review-surface').boundingBox())!.y).toBeGreaterThan(field.y)
  await expect.poll(async () => (await place()).below).toBeCloseTo(8, 0)
})

async function printedDuration(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  const text = await page.locator('.print-only').textContent()
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  return /Duration ([\d:]+)/.exec(text!)![1]
}

// The page's clock then moves only when a test calls runFor().
async function holdClock(page: Page) {
  await page.clock.install({ time: 0 })
  await page.clock.pauseAt(1000)
}

test('the example does not count until it is edited', async ({ page }) => {
  await holdClock(page)
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Try example').click()
  await page.clock.runFor(10_000)
  await button('New page').click()
  await button('Previous page').click()
  await page.clock.runFor(10_000)
  await previewing(page).check()
  await previewing(page).uncheck()
  await page.clock.runFor(10_000)
  await button('Clear example').click()
  await page.clock.runFor(10_000)
  await button('Undo').click()
  await page.clock.runFor(10_000)
  expect(await printedDuration(page)).toBe('00:00')
  await tracking(page).check()
  await page.locator('.review').press(await navigationKey(page, 'End'))
  await page.keyboard.insertText(' et du pain')
  await page.clock.runFor(5000)
  expect(await printedDuration(page)).toBe('00:05')
})

test('a reformulation starts the clock, and only reading one does not', async ({ page }) => {
  await holdClock(page)
  await page.goto('/')
  await page.getByText('Try example').click()
  await page.locator('.rewritten').last().click()
  await page.keyboard.press('Enter')
  await page.clock.runFor(10_000)
  expect(await printedDuration(page)).toBe('00:00')
  await page.locator('.rewritten').last().click()
  await page.keyboard.type(' Vraiment')
  await page.clock.runFor(5000)
  await page.keyboard.type('.')
  await page.keyboard.press('Enter')
  await page.clock.runFor(5000)
  expect(await printedDuration(page)).toBe('00:10')
})

test('listening time stops with listening, and duration runs until Preview and adds up', async ({ page }) => {
  await holdClock(page)
  await fakeSpeech(page)
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
  const timer = page.getByLabel('Recording time')
  await page.clock.runFor(3000)
  await expect(timer).toHaveText('00:03')
  await page.evaluate(() => window.fake.onend())
  await expect(page.getByRole('alert')).toHaveText('Recognition ended. Continue when you’re ready.')
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await page.clock.runFor(10_000)
  await expect(timer).toHaveText('00:03')

  // A page needs a question or an answer before a new one can follow it.
  await page.getByRole('textbox', { name: 'Question prompt' }).fill('Où habitez-vous ?')
  await button('New page').click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await page.clock.runFor(60_000)
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Deuxième réponse.')
  await page.clock.runFor(4000)
  // Question 1 adds 13 seconds, but the minute on a blank page adds nothing.
  expect(await printedDuration(page)).toBe('00:17')

  // Question 1 has no transcript yet, but its clock has started.
  await button('Previous page').click()
  await expect(timer).toHaveText('00:03')
  await page.clock.runFor(5000)
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Première réponse.')
  await page.clock.runFor(2000)
  expect(await printedDuration(page)).toBe('00:24')
  await previewing(page).check()
  await page.clock.runFor(30_000)
  expect(await printedDuration(page)).toBe('00:24')
  await previewing(page).uncheck()
  await page.clock.runFor(6000)
  expect(await printedDuration(page)).toBe('00:30')

  await button(/^(Start recording|Resume)$/).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await page.clock.runFor(2000)
  await expect(timer).toHaveText('00:05')
  await button('Pause').click()
  await page.clock.runFor(8000)
  await expect(timer).toHaveText('00:05')
  expect(await printedDuration(page)).toBe('00:40')
})

test('the handout prints spoken and typed words together, without times', async ({ page }, info) => {
  await holdClock(page)
  await fakeSpeech(page)
  await page.clock.runFor(1000)
  await page.evaluate(() => window.fake.emit(['Bonjour.']))
  await page.clock.runFor(2000)
  await page.evaluate(() => window.fake.emit(['Bonjour.', 'Je parle français.']))
  const field = page.getByRole('textbox', { name: 'Transcript' })
  await expect(field).toHaveValue('Bonjour. Je parle français.')
  await field.evaluate((t: HTMLTextAreaElement) => { t.focus(); t.setSelectionRange(9, 9) })
  await page.keyboard.type('Je crois. Donc ')
  await field.press(await navigationKey(page, 'End'))
  await page.keyboard.type(' Et toi ?')
  await expect(field).toHaveValue('Bonjour. Je crois. Donc Je parle français. Et toi ?')
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.locator('textarea.manuscript')).toBeVisible()
  const [sheet] = await savedPdf(page, info.outputPath('times.pdf'))
  const answer = 'Bonjour. Je crois. Donc Je parle français. Et toi ?'
  expect(sheet.text).toContain(`Annotated transcript ${answer} Final version ${answer}`)
  // Only the whole lesson has a time.
  expect(sheet.text.match(/\d+:\d+/g)).toEqual(['00:03'])
  await page.emulateMedia({ media: 'print' })
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  const edges = await page.locator('.print-only .sentence').evaluateAll(rows => rows.map(row => row.getBoundingClientRect().left))
  expect(edges).toEqual(Array(2).fill(edges[0]))
})

test('inline alternatives sit below their own phrases and arrows skip them', async ({ page }, info) => {
  const value = "Bonjour, je suis là.\nJ'ai beaucoup aimé le film hier.\nDemain je vais au cinéma."
  const review = await reviewed(page, value)
  const notes = page.locator('.notes .alternative')
  const marked = review.locator('.rewrite-source')
  await reformulate(review, 'beaucoup aimé', 'adoré')
  await reformulate(review, 'le film', 'cette œuvre')
  await expect(marked).toHaveText(['beaucoup aimé', 'le film'])
  await expect(notes).toHaveText(['adoré', 'cette œuvre'])
  await expect(review).toHaveText(value)
  await page.evaluate(() => document.fonts.ready)
  const source = (await marked.first().boundingBox())!
  const note = (await notes.first().boundingBox())!
  const following = await spot(review, 'Demain')
  expect(Math.abs(source.x - note.x)).toBeLessThan(2)
  expect(note.y).toBeGreaterThanOrEqual(source.y + source.height)
  expect(note.y + note.height).toBeLessThan(following.y - 10)
  await page.screenshot({ path: info.outputPath('phrases.png') })
  await select(review, 'beaucoup aimé')
  await page.keyboard.press('ArrowLeft')
  const caret = () => review.evaluate(el => {
    const selection = getSelection()!
    if (document.activeElement !== el || !el.contains(selection.focusNode)) return -1
    const range = selection.getRangeAt(0).cloneRange()
    range.setStart(el, 0)
    return range.toString().split('\n').length
  })
  expect(await caret()).toBe(2)
  for (const [key, n] of [['ArrowDown', 3], ['ArrowUp', 2], ['ArrowUp', 1], ['ArrowDown', 2]] as const) {
    await page.keyboard.press(key)
    expect(await caret()).toBe(n)
  }
  await notes.first().click()
  await expect(windowOf(page).box).toHaveValue('adoré')
  await expect(page.locator('.selection-preview')).toHaveText('beaucoup aimé')
  await windowOf(page).box.fill('vraiment beaucoup apprécié')
  await page.keyboard.press('Enter')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: info.outputPath('narrow-phrases.png') })
  const a = (await notes.first().boundingBox())!, b = (await notes.last().boundingBox())!
  expect(a.x + a.width).toBeLessThan(390)
  expect(a.y + a.height <= b.y || a.x + a.width <= b.x).toBe(true)
  expect(b.y + b.height).toBeLessThan((await spot(review, 'Demain')).y - 10)
  await notes.first().click()
  await windowOf(page).box.fill('')
  await page.keyboard.press('Enter')
  await expect(marked).toHaveText(['le film'])
  await expect(notes).toHaveText(['cette œuvre'])
  await expect(review).toHaveText(value)
})

test('partial selection includes corrections and never copies tracked deletions', async ({ page }) => {
  const review = await correctedSentence(page)
  await review.evaluate(el => {
    const first = el.firstChild!, last = el.lastChild!
    getSelection()!.setBaseAndExtent(first, 3, last, last.textContent!.length - 1)
  })
  await page.keyboard.type('sors')
  await expect(page.locator('.selection-preview')).toHaveText('vais au cinéma')
  await page.keyboard.press('Enter')
  await expect(review.locator('.rewrite-source')).toHaveText(['vais ', 'au', ' cinéma'])
  await expect(review.locator('del')).toHaveText('à le')
  await page.locator('.notes .alternative').click()
  await expect(windowOf(page).box).toHaveValue('sors')
  await page.keyboard.press('Escape')
  await expect(page.locator('.notes .alternative')).toHaveText('sors')
})

test('a wrapped selection keeps its annotation aligned on scroll and resize', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const selected = 'marcher le long du fleuve avec mes amis'
  const answer = 'Chaque matin, je vais ' + selected + ' avant de travailler.'
  const review = await reviewed(page, 'Bonjour.\n'.repeat(4) + answer + '\n' + 'Encore.\n'.repeat(30))
  const note = page.locator('.notes .alternative')
  await reformulate(review, selected, 'me promener entre amis')
  await expect(review.locator('.rewrite-source')).toHaveText(selected)
  const aligned = () => review.evaluate(el => {
    const lines = Array.from(el.querySelector('.rewrite-source')!.getClientRects())
    const last = lines.at(-1)!
    const note = document.querySelector('.notes .alternative')!.getBoundingClientRect()
    return { gap: Math.round(note.top - last.bottom), x: Math.round(note.left - last.left), lines: lines.length }
  })
  expect((await aligned()).lines).toBeGreaterThan(1)
  await expect.poll(aligned).toMatchObject({ gap: 2, x: 0 })
  await page.locator('.review-surface').evaluate(el => { el.scrollTop = 80 })
  await expect.poll(aligned).toMatchObject({ gap: 2, x: 0 })
  await page.screenshot({ path: info.outputPath('wrapped.png') })
  await page.setViewportSize({ width: 1366, height: 900 })
  await expect.poll(aligned).toMatchObject({ gap: 2, x: 0, lines: 1 })
  await note.click()
  await expect(windowOf(page).box).toHaveValue('me promener entre amis')
  await expect(page.locator('.selection-preview')).toHaveText(selected)
  await page.keyboard.press('Escape')
  await select(review, 'Chaque matin')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('Oui, ')
  await expect(review.locator('.rewrite-source')).toHaveText(selected)
  await expect.poll(aligned).toMatchObject({ gap: 2, x: 0, lines: 1 })
})

test('New page stays visible across editing and preview, which offers the markup', async ({ page }) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const review = page.locator('.review')
  const newPage = button('New page')
  await expect(newPage).toBeVisible()
  const position = await newPage.boundingBox()
  await expect(button('Finish')).toHaveCount(0)
  await expect(tracking(page)).toHaveCount(0)
  await expect(previewing(page)).toBeVisible()
  await expect(previewing(page)).toBeDisabled()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Je vais à le cinéma.')
  await expect(page.getByRole('switch')).toHaveText([/^Track changes/, /^Preview/])
  expect(await newPage.boundingBox()).toEqual(position)
  await expect(tracking(page)).not.toBeChecked()
  await expect(previewing(page)).not.toBeChecked()
  await tracking(page).check()
  await expect(review).toBeEditable()
  await expect(tracking(page)).toBeChecked()
  await expect(markup(page)).toHaveCount(0)
  expect(await newPage.boundingBox()).toEqual(position)
  await correct(review, 'à le', 'au')
  await previewing(page).check()
  await expect(tracking(page)).toHaveCount(0)
  const [marks, preview, next] = await Promise.all([markup(page), previewing(page), newPage].map(item => item.boundingBox()))
  expect(next).toEqual(position)
  expect(marks!.x + marks!.width).toBeLessThanOrEqual(preview!.x)
  // New page sits in the question header, over Preview.
  expect(next!.y + next!.height).toBeLessThanOrEqual(preview!.y)
  expect(next!.x + next!.width).toBeCloseTo(preview!.x + preview!.width, -1)
  await expect(markup(page)).not.toBeChecked()
  await expect(review).toHaveText('Je vais au cinéma.')
  await expect(review.locator('ins, del')).toHaveCount(0)
  await markup(page).check()
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')

  // Only New page starts a blank question, and always after the last one.
  await expect(button('Next page')).toBeDisabled()
  await newPage.click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Deux.')
  await button('Previous page').click()
  await expect(review.locator('ins')).toHaveText('au')
  await newPage.click()
  await expect(page.getByText('Question 3', { exact: true })).toBeVisible()
  await newPage.click()
  await expect(page.locator('.new-page .page-hint')).toHaveText('You’re already on the last blank page.')
  await expect(page.getByText('Question 3', { exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('')
  await button('Previous page').click()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Deux.')
  await button('Previous page').click()
  await previewing(page).uncheck()
  await expect(markup(page)).toHaveCount(0)
  await expect(tracking(page)).toBeChecked()
  await tracking(page).uncheck()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Je vais à le cinéma.')
})

test('selecting over an existing reformulation edits it in place and expands when wider', async ({ page }) => {
  const review = await reviewed(page)
  const { dialog, box } = windowOf(page)
  const marked = review.locator('.rewrite-source')
  const notes = page.locator('.notes .rewritten')
  const highlighted = () => page.evaluate(() => [...CSS.highlights.get('reformulating') ?? []].map(String))

  await reformulate(review, 'beaucoup aimé', 'adoré')
  await expect(marked).toHaveText(['beaucoup aimé'])
  await expect(notes).toHaveText(['adoré'])

  // Selection strictly within keeps the highlight range and edits the existing text; Escape leaves it intact.
  await select(review, 'beaucoup')
  await page.keyboard.type(' vraiment')
  await expect(dialog.locator('.selection-preview')).toHaveText('beaucoup aimé')
  expect(await highlighted()).toEqual(['beaucoup aimé'])
  await expect(box).toHaveValue('adoré vraiment')
  await page.keyboard.press('Escape')
  await expect(marked).toHaveText(['beaucoup aimé'])
  await expect(notes).toHaveText(['adoré'])

  await select(review, 'aimé')
  await page.keyboard.type(' vraiment')
  await page.keyboard.press('Enter')
  await expect(marked).toHaveText(['beaucoup aimé'])
  await expect(notes).toHaveText(['adoré vraiment'])

  // Selection equal to the existing range edits in place without changing the highlight.
  await select(review, 'beaucoup aimé')
  await page.keyboard.type(' !')
  await page.keyboard.press('Enter')
  await expect(marked).toHaveText(['beaucoup aimé'])
  await expect(notes).toHaveText(['adoré vraiment !'])

  // Selection extending right expands the green highlight and preserves the existing reformulation.
  await select(review, 'aimé le film')
  await page.keyboard.type(' ce film')
  await expect(dialog.locator('.selection-preview')).toHaveText('beaucoup aimé le film')
  expect(await highlighted()).toEqual(['beaucoup aimé le film'])
  await expect(box).toHaveValue('adoré vraiment ! ce film')
  await box.fill('adoré ce film')
  await page.keyboard.press('Enter')
  await expect(marked).toHaveText(['beaucoup aimé le film'])
  await expect(notes).toHaveText(['adoré ce film'])

  // Selection extending left expands the green highlight; Undo reverts both text and range in one step.
  await select(review, "J'ai beaucoup")
  await page.keyboard.type(' !')
  await expect(dialog.locator('.selection-preview')).toHaveText("J'ai beaucoup aimé le film")
  await expect(box).toHaveValue('adoré ce film !')
  await page.keyboard.press('Enter')
  await expect(marked).toHaveText(["J'ai beaucoup aimé le film"])
  await expect(notes).toHaveText(['adoré ce film !'])
  await page.keyboard.press('Control+z')
  await expect(marked).toHaveText(['beaucoup aimé le film'])
  await expect(notes).toHaveText(['adoré ce film'])

  // Selecting across two separate reformulations merges their ranges and texts.
  await reformulate(review, 'Bonjour', 'Salut')
  await expect(marked).toHaveText(['Bonjour', 'beaucoup aimé le film'])
  await expect(notes).toHaveText(['Salut', 'adoré ce film'])
  await select(review, "Bonjour. J'ai beaucoup")
  await page.keyboard.type(' !')
  await expect(dialog.locator('.selection-preview')).toHaveText("Bonjour. J'ai beaucoup aimé le film")
  await expect(box).toHaveValue('Salut adoré ce film !')
  await page.keyboard.press('Enter')
  await expect(marked).toHaveText(['Bonjour. ', "J'ai beaucoup aimé le film"])
  expect(await marked.evaluateAll(els => els.map(el => el.getAttribute('data-source')))).toEqual(['0', '0'])
  await expect(notes).toHaveText(['Salut adoré ce film !'])
})

test('New page works while editing and while recording without requiring preview', async ({ page }) => {
  await fakeSpeech(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const add = button('New page')
  await expect(add).toBeVisible()
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.'])
    Object.assign(window.fake, { stop() {
      setTimeout(() => {
        window.fake.emit(['Bonjour.', 'Au revoir.'])
        window.fake.onend()
      }, 100)
    } })
  })
  await add.click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('')
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Une autre réponse.')
  await add.click()
  await expect(page.getByText('Question 3', { exact: true })).toBeVisible()
  await button('Previous page').click()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Une autre réponse.')
  await button('Previous page').click()
  await expect(page.locator('.review')).toHaveText('Bonjour. Au revoir.')
  // The last question is still blank, so it is used first.
  await add.click()
  await expect(page.getByText('Question 3', { exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Encore une.')
  await button('Previous page').click()
  await button('Previous page').click()
  await add.click()
  await expect(page.getByText('Question 4', { exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('')
})

for (const [name, place] of [['New page', 'Question 2'], ['New Session', 'Question 1']]) {
  test(`${name} waits for the first words, which are still being recognized`, async ({ page }) => {
    await fakeSpeech(page)
    await page.evaluate(() => {
      Object.assign(window.fake, { stop() {
        window.fake.emit(['Bonjour.'])
        window.fake.onend()
      } })
      window.fake.emit([], 'Bon')
    })
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Transcript' })).toHaveValue('')
    await expect(page.getByText(place, { exact: true })).toBeVisible()
    if (name === 'New page') await page.getByRole('button', { name: 'Previous page' }).click()
    else {
      await page.getByRole('button', { name: 'History' }).click()
      await page.getByRole('button', { name: 'Open', exact: true }).click()
    }
    await expect(page.locator('.review')).toHaveText('Bonjour.')
  })
}

test('switching sessions collects the last final and restores duration without restarting speech', async ({ page }) => {
  await fakeSpeech(page)
  const mock = await mockGemini(page)
  await configure(page, 'Automatic')
  await page.evaluate(() => {
    window.fake.emit(['Ça va.'], 'interim')
    Object.assign(window.fake, { stop() {
      setTimeout(() => {
        window.fake.emit(['Ça va.', 'Très bien.'])
        window.fake.onend()
      }, 50)
    } })
  })
  await expect(page.getByLabel('Recording time')).toHaveText('00:01')
  await page.getByText('New Session', { exact: true }).click()
  await expect(page.getByLabel('Recording time')).toHaveText('00:00')
  await page.evaluate(() => window.fake.emit(['Ça va.', 'Très bien.', 'Late']))
  await expect(page.getByLabel('Transcript', { exact: true })).toHaveValue('')
  await page.getByText('History', { exact: true }).click()
  await page.getByText('Open', { exact: true }).click()
  await expect(page.locator('.review')).toHaveText('Ça va. Très bien.')
  expect(mock.calls).toHaveLength(0)
  await page.reload()
  await expect(page.locator('.review')).toHaveText('Ça va. Très bien.')
  await expect(page.getByLabel('Recording time')).toHaveText('00:01')
  await expect(tracking(page)).toBeChecked()
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  expect(await page.evaluate(() => !!window.fake)).toBe(false)
})

test('hiding the tab flushes speech and listening time before the next timer checkpoint', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['L’été.'], 'Une hypothèse'))
  await expect(page.getByLabel('Recording time')).toHaveText('00:01')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.locator('.save-status')).toHaveText('Saved')
  await page.reload()
  await expect(page.getByLabel('Recording time')).toHaveText('00:01')
  await expect(page.locator('textarea.manuscript')).toHaveValue('L’été.')
  await expect(tracking(page)).not.toBeChecked()
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  expect(await page.evaluate(() => !!window.fake)).toBe(false)
})

test('the header keeps the name, the language and the arrows apart at each width', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => document.fonts.ready)
  for (const language of ['fr-FR', 'fr-CA']) {
    await page.getByLabel('Recognition language').selectOption(language)
    for (const width of [1366, 1041, 1040, 951, 950, 890, 841, 820, 800, 781, 780, 600, 390, 375, 320]) {
      await page.setViewportSize({ width, height: 850 })
      const [name, menu, ...rest] = await page.evaluate(() => {
        const title = document.createRange()
        title.selectNodeContents(document.querySelector('h1')!)
        return [title, ...document.querySelectorAll('.language, .topbar button')].map(item => {
          const { left, right, top, bottom } = item.getBoundingClientRect()
          return { left, right, top, bottom }
        })
      })
      expect(menu.left - name.right, `${language} beside the name at ${width}`).toBeGreaterThan(4)
      for (const other of rest) {
        const apart = other.left >= menu.right + (width > 780 ? 8 : 0) || other.top >= menu.bottom || other.bottom <= menu.top
        expect(apart, `${language} beside a button at ${width}`).toBe(true)
        expect(other.right).toBeLessThanOrEqual(width)
      }
    }
  }
})

test('the tools, the headings, the French and the footer share their edges, and New page stands above Preview', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  await page.evaluate(() => document.fonts.ready)
  for (const width of [1366, 950, 820, 700, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    const groups = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      const words = (selector: string) => {
        const range = document.createRange()
        range.selectNodeContents(document.querySelector(selector)!)
        return range.getBoundingClientRect()
      }
      const question = box('#question-text').left + parseFloat(getComputedStyle(document.querySelector('#question-text')!).paddingLeft)
      const history = box('.edit-history'), ai = box('.assistant'), preview = box('.mode-P')
      return {
        text: [question, words('.review').left],
        fields: [box('.prompt-heading').left, box('.sheet-heading').left, box('#question-text').left, box('.writing').left],
        toolRow: [history.top, ai.top, preview.top, box('.mode-T').top],
        fieldEnds: [box('#question-text').right, box('.writing').right, words('.word-count').right],
        tools: [box('.new-page').right, box('.sheet-options').right, box('[role=switch][aria-label=Preview]').right],
        sheet: [box('.sheet').left, words('footer').left],
        sheetEnds: [box('.sheet').right, box('footer > button').right],
      }
    })
    for (const [name, edges] of Object.entries(groups)) {
      expect(Math.max(...edges) - Math.min(...edges), `${name} ${edges} at ${width}`).toBeLessThan(1)
    }
  }
})

test('a note gives way to the window that edits it, and nothing moves', async ({ page }) => {
  const review = await reviewed(page)
  await reformulate(review, film, 'Le film m’a plu.')
  await reformulate(review, 'Et toi', 'Et vous')
  const notes = page.locator('.notes .alternative')
  await expect(notes).toHaveCount(2)
  const places = () => notes.evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()))
  const before = await places()
  await notes.first().click()
  const { dialog } = windowOf(page)
  await expect(dialog).toBeVisible()
  await expect(notes.first()).toBeHidden()
  await expect(notes.last()).toBeVisible()
  expect(await places()).toEqual(before)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(notes.first()).toBeVisible()
})

test('a notice about removed feedback gives way to live speech, which keeps a full line', async ({ page }) => {
  await fakeSpeech(page)
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('textbox', { name: 'Transcript' }).fill(film)
  await tracking(page).check()
  await reformulate(page.locator('.review'), film, 'Le film m’a plu.')
  await tracking(page).uncheck()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Autre chose.')
  const tools = page.getByRole('group', { name: 'Transcript tools' })
  const notice = tools.locator('.removal')
  await expect(notice).toHaveText('Removed a reformulation. Undo to restore.')
  await record(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(page.locator('.live')).toHaveCount(0)
  await expect(notice).toBeVisible()
  const live = tools.locator('.live[lang=fr-FR] span')
  for (const width of [1366, 461, 460, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    const { height } = (await tools.boundingBox())!
    for (const words of [20, 23, 26, 29, 32, 35]) {
      // However long the phrase is, its last words stay in view.
      const phrase = 'longtemps '.repeat(words) + 'enfin ' + words
      await page.evaluate(phrase => window.fake.emit([], phrase), phrase)
      await expect(live).toHaveText(phrase)
      await expect(notice).toHaveCount(0)
      expect((await tools.boundingBox())!.height).toBe(height)
      const [room, end] = await live.evaluate(el => {
        const text = document.createRange(), length = el.textContent!.length
        text.setStart(el.firstChild!, length - 25)
        text.setEnd(el.firstChild!, length)
        return [el.parentElement!, text].map(item => item.getBoundingClientRect().toJSON())
      })
      expect(end.left, `${words} words at ${width}`).toBeGreaterThanOrEqual(room.left)
      expect(end.right, `${words} words at ${width}`).toBeLessThanOrEqual(room.right + 1)
      expect(end.height, `${words} words at ${width}`).toBeLessThan(30)
    }
    // The notice gives way to the phrase and comes back after it.
    await page.evaluate(() => window.fake.emit([]))
    await expect(notice).toHaveText('Removed a reformulation. Undo to restore.')
    expect((await tools.boundingBox())!.height).toBe(height)
  }
})

test('a notice about removed feedback can be read in full at each width', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  await tracking(page).uncheck()
  await page.getByRole('textbox', { name: 'Transcript' }).fill('Autre chose.')
  const notice = page.locator('.removal')
  await expect(notice).toHaveText('Removed 3 corrections and 2 reformulations. Undo to restore.')
  for (const width of [1366, 950, 820, 700, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    const hidden = await notice.evaluate(el => el.scrollWidth - el.clientWidth)
    expect(hidden, `cut off at ${width}`).toBe(0)
  }
})

test('a note uses the room beside the French before it takes a second line', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 850 })
  const review = await reviewed(page, 'Le week-end dernier, je suis allé à Lyon avec des amis et nous avons visité la vieille ville.')
  await page.evaluate(() => document.fonts.ready)
  await reformulate(review, 'nous', 'et nous avons découvert la vieille ville')
  const note = page.locator('.notes .alternative')
  await expect(note).toBeVisible()
  // One line and its padding take 33 pixels, two lines take 60.
  expect((await note.boundingBox())!.height).toBeLessThan(40)
})

for (const [width, height] of [[900, 700], [911, 433]]) {
  test(`the notes and the window follow the text without waiting for a script at ${width} × ${height}`, async ({ page }) => {
    // The browser scrolls by itself and tells the page later. Here it never does.
    await page.addInitScript(() => {
      for (const name of ['scroll', 'scrollend']) window.addEventListener(name, event => event.stopImmediatePropagation(), true)
    })
    await page.setViewportSize({ width, height })
    const review = await reviewed(page, Array.from({ length: 70 }, (_, i) => 'Voici la phrase numéro ' + (i + 1) + '.').join(' '))
    await reformulate(review, 'numéro 30', 'trente')
    // The field and its notes lie in one scrolling surface, so the browser moves them together.
    await review.focus()
    await expect(page.locator('.review-surface').locator('.review, .notes')).toHaveCount(2)
    await expect(review).toHaveCSS('overflow-y', 'visible')
    await page.locator('.review-surface').evaluate(el => { el.scrollTop = 0 })
    await page.locator('.notes .alternative').evaluate((el: HTMLElement) => el.click())
    await expect(windowOf(page).dialog).toBeVisible()
    const follow = (placed: boolean) => page.locator('.review-surface').evaluate(async (el, placed) => {
      const tops = []
      for (let top = 0; top < el.scrollHeight - el.clientHeight; top += 25) {
        el.scrollTop = top
        if (placed) window.dispatchEvent(new Event('resize'))
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const [phrase, note, box] = ['.rewrite-source', '.notes .alternative', '.reformulation']
          .map(selector => document.querySelector(selector)!.getBoundingClientRect())
        tops.push({ top, note: Math.round(note.top - phrase.bottom), window: box.top })
      }
      return tops
    }, placed)
    const moving = await follow(false), placed = await follow(true)
    expect(moving.length).toBeGreaterThan(15)
    expect(new Set(moving.map(({ window }) => Math.round(window))).size).toBeGreaterThan(5)
    for (const [i, { top, note, window }] of moving.entries()) {
      expect(note, `the note at ${top}`).toBe(2)
      expect(window, `the window at ${top}`).toBeCloseTo(placed[i].window, 0)
    }
  })
}

test('a note stays under its phrase while an accent adds a line to the text', async ({ page, context }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  const review = await reviewed(page, Array.from({ length: 70 }, (_, i) => 'Voici la phrase numéro ' + (i + 1) + '.').join(' '))
  await reformulate(review, 'numéro 65', 'soixante-cinq')
  const measure = () => review.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const phrase = el.querySelector('.rewrite-source')!.getBoundingClientRect()
    const note = document.querySelector('.notes .alternative')!.getBoundingClientRect()
    return { gap: Math.round(note.top - phrase.bottom), length: el.scrollHeight }
  })
  const keys = await context.newCDPSession(page), text = ' é'.repeat(40)
  // Text after the phrase scrolls the page, and text before it moves the phrase down.
  for (const place of ['numéro 70.', 'numéro 2.']) {
    await select(review, place)
    await page.keyboard.press('ArrowRight')
    const before = await measure()
    await keys.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    const during = await measure()
    expect(during.length).toBeGreaterThan(before.length)
    expect(during.gap, `after ${place}`).toBe(before.gap)
    await keys.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  }
})

test('only explicit tracking after dictation analyzes a new source, including with T', async ({ page }) => {
  const mock = await mockGemini(page)
  await fakeSpeech(page)
  await configure(page, 'Automatic')
  await page.evaluate(() => window.fake.emit(['Bonjour.'], 'demain'))
  await recorder(page).click()
  await expect(tracking(page)).not.toBeChecked()
  await recorder(page).click()
  await page.evaluate(() => window.fake.emit(['Encore.']))
  await recorder(page).click()
  await expect(tracking(page)).not.toBeChecked()
  const input = page.locator('textarea.manuscript')
  await expect(input).toHaveValue('Bonjour. Encore.')
  await input.fill('Bonjour encore.')
  await input.press('Escape')
  expect(mock.calls).toHaveLength(0)
  await page.keyboard.press('t')
  await expect(tracking(page)).toBeChecked()
  const panel = page.getByRole('dialog', { name: 'AI suggestions' })
  const sparkles = page.getByRole('button', { name: 'AI suggestions' })
  await expect(sparkles).toHaveAttribute('data-tip', 'No pending suggestions')
  await expect(panel).toBeHidden()
  await expect(page.locator('.review ins, .review del')).toHaveCount(0)
  expect(mock.calls).toHaveLength(1)
  await page.keyboard.press('t')
  await expect(tracking(page)).not.toBeChecked()
  await tracking(page).check()
  await expect(panel).toBeHidden()
  await previewing(page).check()
  await previewing(page).uncheck()
  await tracking(page).uncheck()
  await input.fill('Bonjour encore !')
  expect(mock.calls).toHaveLength(1)
  await tracking(page).check()
  await expect(sparkles).toHaveAttribute('data-tip', 'No pending suggestions')
  await expect(panel).toBeHidden()
  await sparkles.click()
  await expect(panel).toContainText('No pending')
  expect(mock.calls).toHaveLength(2)
  await panel.getByText('Regenerate').click()
  await expect.poll(() => mock.calls.length).toBe(3)
  await expect(panel).toContainText('No pending')
  await page.getByRole('button', { name: 'New page' }).click()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(tracking(page)).toBeChecked()
  await expect(panel).toBeHidden()
  expect(mock.calls).toHaveLength(3)
})
