import { test, expect, type Page } from '@playwright/test'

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
  await review.fill("Je vais au cinéma. J'ai beaucoup aimé le film.")
  await expect(page.locator('del')).toHaveText('à le')
  await expect(page.locator('ins')).toHaveText('au')
  await page.getByText('Original', { exact: true }).click()
  await expect(review).toHaveText("Je vais à le cinéma. J'ai beaucoup aimé le film.")
  await page.getByText('Reformulate', { exact: true }).click()
  await expect(review).toHaveText("Je vais au cinéma. J'ai beaucoup aimé le film.")
  await expect(review.locator('del,ins')).toHaveCount(0)
  await review.fill("Je vais au cinéma. Le film m'a beaucoup plu.")
  await expect(review.locator('.rewritten')).toHaveText("Le film m'a beaucoup plu.")
  await expect(review.locator('.rephrased')).toHaveText("J'ai beaucoup aimé le film.")
  await page.screenshot({ path: info.outputPath('review.png') })
  await page.getByLabel('Undo', { exact: true }).click()
  await expect(review.locator('.rewritten')).toHaveCount(0)
  await page.getByText('Correct', { exact: true }).click()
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
  }
}

test('one live field keeps selection, scroll, undo and baseline across stop and resume', async ({ page }, info) => {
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
  await expect(page.getByText('Encore')).toBeVisible()
  await expect(input).toBeFocused()
  expect(await input.evaluate((t: HTMLTextAreaElement) =>
    [t.selectionStart, t.selectionEnd, t.selectionDirection, t.scrollTop])).toEqual([10, 18, 'backward', 0])
  await expect(page.locator('.stamp,.row,.intent,.views,del,ins')).toHaveCount(0)
  await input.press('Control+z')
  await expect(input).toHaveValue(content.replace('Bordeaux', 'Paris'))
  await input.press('Control+Shift+z')
  await expect(input).toHaveValue(content)
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.locator('.review')).toHaveText(content)
  await page.getByText('Resume', { exact: true }).click()
  await expect(page.locator('.review')).toHaveCount(0)
  await input.fill(content + '\nOui.')
  await page.evaluate(() => window.fake.emit(['Non.']))
  await expect(input).toHaveValue(content + '\nOui. Non.')
  await page.screenshot({ path: info.outputPath('dictation.png') })
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.locator('.review')).toContainText('Je vais à Bordeaux.')
  await expect(page.locator('del,ins')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Transcript' })).toBeEditable()
  await expect(page.getByRole('button', { name: 'Correct', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('Reformulate', { exact: true })).toBeVisible()
})

test('a dictated phrase deleted by the teacher does not come back with the next one', async ({ page }) => {
  await fakeSpeech(page)
  const input = page.getByRole('textbox')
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
  const input = page.getByRole('textbox')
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
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  const review = page.locator('.review')
  await expect(review).toHaveText(fixed)
  await review.evaluate(el => {
    const node = [...el.childNodes].find(child => child.textContent!.includes('à le'))!
    const start = node.textContent!.indexOf('à le')
    getSelection()!.setBaseAndExtent(node, start, node, start + 4)
  })
  await page.keyboard.type('au')
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
  await expect(review).toContainText('numéro 1000. Merci. Salut. Salut.')
})

test('resuming a long transcript offers its end at once, a short one does not', async ({ page }) => {
  await fakeSpeech(page)
  const stop = page.getByRole('button', { name: 'Stop', exact: true })
  const start = page.getByRole('button', { name: /^(Start recording|Resume)$/ })
  const input = page.locator('textarea')
  const jump = page.getByRole('button', { name: 'Jump to latest' })
  await page.evaluate(() => window.fake.emit(['Bonjour.']))
  await stop.click()
  await start.click()
  await expect(input).toHaveValue('Bonjour.')
  await expect(jump).toHaveCount(0)
  await page.evaluate(() => window.fake.emit(['Encore une phrase. '.repeat(200)]))
  await stop.click()
  await start.click()
  await expect(input).toBeVisible()
  await expect(jump).toBeVisible()
  expect(await input.evaluate(el => el.scrollTop)).toBe(0)
  await jump.click()
  await expect(jump).toHaveCount(0)
  await stop.click()
  await start.click()
  await expect(jump).toBeVisible()
  await input.press('Control+a')
  await page.keyboard.type('Oui.')
  await expect(input).toHaveValue('Oui.')
  await expect(jump).toHaveCount(0)
})

test('jump to latest follows the size of the window', async ({ page }) => {
  await page.goto('/')
  const input = page.locator('textarea')
  const jump = page.getByRole('button', { name: 'Jump to latest' })
  await input.fill('Oui.\n'.repeat(15))
  await page.getByRole('button', { name: 'Review text' }).click()
  await page.getByRole('button', { name: 'Fix transcript' }).click()
  await expect(jump).toBeVisible()
  await page.setViewportSize({ width: 1366, height: 1300 })
  await expect(jump).toHaveCount(0)
  await page.setViewportSize({ width: 1366, height: 900 })
  await expect(jump).toBeVisible()
})

test('select a phrase across speech results and correct only the selection', async ({ page }, info) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Hier, je suis allé à', 'le marché.', 'Ensuite, je suis rentré.']))
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  const review = page.locator('.review')
  await expect(review).toHaveText('Hier, je suis allé à le marché. Ensuite, je suis rentré.')
  const box = await review.evaluate(el => {
    const node = el.firstChild!
    const start = node.textContent!.indexOf('à le')
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + 4)
    const r = range.getBoundingClientRect()
    return { x: r.x, y: r.y + r.height / 2, right: r.right }
  })
  await page.mouse.move(box.x + 1, box.y)
  await page.mouse.down()
  await page.mouse.move(box.right - 1, box.y, { steps: 10 })
  await page.mouse.up()
  await expect(page.getByRole('textbox')).toHaveCount(1)
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('à le')
  await page.keyboard.type('au')
  await page.screenshot({ path: info.outputPath('selection.png') })
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
  await page.getByText('Reformulate', { exact: true }).click()
  await expect(review).toHaveText('Hier, je suis allé au marché. Ensuite, je suis rentré.')
})

test('unexpected end and permission denial keep manual typing available', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.onend())
  await expect(page.getByRole('alert')).toContainText('Recognition ended')
  await page.getByText('Resume', { exact: true }).click()
  await page.evaluate(() => window.fake.onerror({ error: 'not-allowed' }))
  await expect(page.getByRole('alert')).toContainText('denied')
  await page.getByRole('textbox').fill('Voilà.')
  await page.getByText('Review text').click()
  await expect(page.locator('.review')).toHaveText('Voilà.')
})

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
  const button = recorder(page)
  const status = page.locator('.live')
  await page.getByRole('textbox').fill('Bonjour.')
  await expect(button).toHaveText(['Start recording'])
  await button.click()
  await page.getByRole('button', { name: 'Set up & start' }).click()
  await expect(button).toHaveText(['Installing…'])
  await expect(button).toBeDisabled()
  await page.evaluate(() => window.proceed(true))
  await expect(status).toHaveText('Starting')
  await expect(button).toHaveText(['Stop'])
  await button.click()
  await expect(button).toHaveText(['Stopping…'])
  await expect(button).toBeDisabled()
  await page.evaluate(() => window.fake.onstart())
  await expect(button).toHaveText(['Stopping…'])
  await page.evaluate(() => window.fake.onend())
  await expect(button).toHaveText(['Start recording'])
  await expect(status).toHaveText('Review')
  await button.click()
  await page.evaluate(() => window.fake.onend())
  await expect(button).toHaveText(['Start recording'])
  await expect(page.getByRole('alert')).toHaveText('Recognition ended. Continue when you’re ready.')
  await button.click()
  await page.evaluate(() => window.fake.onerror({ error: 'aborted' }))
  await expect(button).toHaveText(['Start recording'])
  await expect(page.getByRole('alert')).toHaveText('Recognition was interrupted. Continue when you’re ready.')
  await button.click()
  await expect(status).toHaveText('Starting')
  await page.evaluate(() => window.fake.onstart())
  await expect(status).toContainText('Listening')
  await expect(button).toHaveText(['Stop'])
  await page.evaluate(() => window.fake.onend())
  await expect(status).toHaveText('Interrupted')
  await expect(button).toHaveText(['Resume'])
  await button.click()
  await page.evaluate(() => window.fake.onstart())
  await button.click()
  await expect(button).toHaveText(['Stopping…'])
  await page.evaluate(() => window.fake.onend())
  await expect(button).toHaveText(['Resume'])
  await expect(status).toHaveText('Review')
})

test('a double click on the recording button counts once', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.'])
    Object.getPrototypeOf(window.fake).start = function () { window.fake = this }
  })
  await recorder(page).dblclick()
  await expect(recorder(page)).toHaveText(['Resume'])
  await expect(page.locator('.live')).toHaveText('Review')
  await recorder(page).dblclick()
  await expect(page.locator('.live')).toHaveText('Starting')
  await page.evaluate(() => window.fake.onstart())
  await expect(page.locator('.live')).toContainText('Listening')
})

test('a finished stop does not cut off the next recording', async ({ page }) => {
  await page.clock.install()
  await fakeSpeech(page)
  await recorder(page).click()
  await recorder(page).click()
  await page.clock.runFor(4000)
  await expect(page.locator('.live')).toContainText('Listening')
  await expect(page.getByLabel('Recording time')).toHaveText('00:04')
})

test('Stop during the capability check keeps the microphone off', async ({ page }) => {
  await page.addInitScript(() => {
    class Slow {
      static available() { return new Promise(resolve => { window.proceed = resolve }) }
      processLocally = false
      start() { Object.assign(window, { fake: this }) }
    }
    Object.assign(window, { SpeechRecognition: Slow })
  })
  await page.goto('/')
  await recorder(page).click()
  await expect(recorder(page)).toHaveText(['Stop'])
  await recorder(page).click()
  await expect(recorder(page)).toHaveText(['Start recording'])
  await page.evaluate(() => window.proceed('available'))
  expect(await page.evaluate(() => 'fake' in window)).toBe(false)
  await expect(recorder(page)).toHaveText(['Start recording'])
})

test('a recorded question offers Resume after navigation and new speech settings', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Bonjour.']))
  await recorder(page).click()
  await expect(page.locator('.review')).toHaveText('Bonjour.')
  await expect(recorder(page)).toHaveText(['Resume'])
  await page.getByLabel('French locale').selectOption('fr-CA')
  await expect(recorder(page)).toHaveText(['Resume'])
  await page.getByLabel('Recognition mode').selectOption('browser')
  await expect(recorder(page)).toHaveText(['Resume'])
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(recorder(page)).toHaveText(['Start recording'])
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(recorder(page)).toHaveText(['Resume'])
  await page.getByLabel('French locale').selectOption('fr-FR')
  await page.getByLabel('Recognition mode').selectOption('local')
  await recorder(page).click()
  await expect(page.locator('.review')).toHaveCount(0)
  await page.evaluate(() => window.fake.emit(['Salut.']))
  await expect(page.getByRole('textbox')).toHaveValue('Bonjour. Salut.')
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(recorder(page)).toHaveText(['Resume'])
  await expect(recorder(page)).toBeDisabled()
})

test('an interrupted question can be left, resumed, exported, reviewed and finished', async ({ page }) => {
  await fakeSpeech(page)
  await fakePrint(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.evaluate(() => window.fake.onend())
  await expect(recorder(page)).toHaveText(['Resume'])
  await expect(button('Review text')).toHaveCount(0)
  await button('Next page').click()
  await expect(page.getByText('Question 2', { exact: true })).toBeVisible()
  await button('Previous page').click()
  await button('Resume').click()
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.'])
    window.fake.onerror({ error: 'network' })
  })
  await expect(page.getByRole('alert')).toContainText('connection lost')
  await button('Export PDF').click()
  await expect.poll(() => handouts(page)).toEqual([expect.stringContaining('Bonjour.')])
  await expect(page.getByRole('textbox')).toHaveValue('Bonjour.')
  await button('Next page').click()
  await button('Previous page').click()
  await expect(page.locator('.review')).toHaveText('Bonjour.')
  await button('Resume').click()
  await page.evaluate(() => window.fake.onend())
  await button('Review text').click()
  await expect(page.locator('.review')).toBeEditable()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await button('Resume').click()
  await page.evaluate(() => window.fake.onend())
  await expect(page.getByRole('alert')).toContainText('Recognition ended')
  await button('Finish').click()
  await expect(page.locator('.review')).toHaveText('Bonjour.')
  await expect(page.locator('.review')).not.toBeEditable()
  await button('Edit').click()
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
  await expect(button).toHaveAttribute('title', /Save as PDF/)
  await page.evaluate(() => window.fake.emit(['Bonjour.'], 'Une hypothèse'))
  await button.click()
  await expect(recorder(page)).toHaveText(['Stopping…'])
  await expect(button).toBeDisabled()
  expect(await handouts(page)).toEqual([])
  await page.evaluate(() => {
    window.fake.emit(['Bonjour.', 'Au revoir.'])
    window.fake.onend()
  })
  await expect(page.locator('.review')).toHaveText('Bonjour. Au revoir.')
  await expect(recorder(page)).toHaveText(['Resume'])
  await expect.poll(() => handouts(page)).toHaveLength(1)
  const [printed] = await handouts(page)
  expect(printed).toContain('Bonjour.')
  expect(printed).toContain('Au revoir.')
  expect(printed).not.toContain('hypothèse')
  await button.click()
  await expect.poll(() => handouts(page)).toHaveLength(2)
  await recorder(page).click()
  await expect(recorder(page)).toHaveText(['Stop'])
  await recorder(page).click()
  await expect(recorder(page)).toHaveText(['Resume'])
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(await handouts(page)).toHaveLength(2)
})

test('an accent being composed survives an interruption and never holds back the last words', async ({ page }) => {
  await fakeSpeech(page)
  await fakePrint(page)
  const text = page.getByRole('textbox')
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
  await expect(page.locator('.live')).toContainText('Listening')
  await page.evaluate(() => Object.assign(window.fake, { stop() {} }))
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await text.focus()
  await compose()
  await page.evaluate(() => {
    window.fake.emit(['Au revoir.'])
    window.fake.onend()
  })
  await expect(page.locator('.review')).toHaveText('Ô Bonjour. Au revoir.')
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
  await expect(page.locator('.review')).toHaveText('Bonjour.')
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
  await page.getByRole('textbox').fill(' ')
  await page.evaluate(() => window.fake.onend())
  await expect(recorder(page)).toHaveText(['Resume'])
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)))
  expect(await handouts(page)).toEqual([])
  await page.getByRole('button', { name: 'Next page' }).click()
  await page.getByRole('textbox').fill('Deuxième réponse.')
  await page.getByRole('button', { name: 'Next page' }).click()
  await recorder(page).click()
  await page.evaluate(() => window.fake.emit([], 'Une hypothèse'))
  await page.getByRole('button', { name: 'Export PDF' }).click()
  await expect.poll(() => handouts(page)).toEqual([expect.stringContaining('Deuxième réponse.')])
  await expect(page.locator('.print-question h2')).toHaveText(['Question 2'])
  await expect(recorder(page)).toHaveText(['Resume'])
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
  await expect(page.locator('.print-only section')).toHaveCount(6)
  await expect(page.locator('.print-only .clean')).toHaveCount(3)
  await expect(page.locator('.print-only .alternative')).toHaveCount(1)
  await expect(page.locator('.app')).toBeHidden()
  const content = await page.locator('.print-question').innerHTML()
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await expect(page.locator('.print-only')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  expect(await page.locator('.print-question').innerHTML()).toBe(content)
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
  await review.fill('Je vais au cinéma.')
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
  await page.getByText('Reformulate', { exact: true }).click()
  await expect(review).toHaveText('Je vais au cinéma.')
  await expect(review.locator('del,ins')).toHaveCount(0)
  await review.fill('Je vais voir un film.')
  await expect(review.locator('.rephrased')).toHaveText('Je vais au cinéma.')
  await review.locator('.rewritten').evaluate(el => {
    const range = document.createRange()
    range.selectNodeContents(el)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
  })
  await page.keyboard.press('Backspace')
  await expect(review).toHaveText('Je vais au cinéma.')
  await expect(review.locator('del,ins,.rewritten')).toHaveCount(0)
  await page.getByText('Correct', { exact: true }).click()
  await expect(review.locator('del')).toHaveText('à le')
  await expect(review.locator('ins')).toHaveText('au')
})

test('a fix that removes feedback says so once until undo or review', async ({ page }) => {
  await fakeSpeech(page)
  await page.evaluate(() => window.fake.emit(['Je vais à le cinéma à Lille.']))
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.locator('.review').fill('Je vais au cinéma à Lille.')
  await expect(page.locator('ins')).toHaveText('au')
  await page.getByRole('button', { name: /^(Start recording|Resume)$/ }).click()
  await page.evaluate(() => window.fake.emit([], 'Et puis'))
  const input = page.locator('textarea')
  const footer = page.locator('footer')
  const notice = 'Removed a correction. Undo to restore.'
  await expect(footer).toContainText('Et puis')
  await expect(footer).not.toContainText('Removed')
  await footer.locator('[aria-live]').evaluate(el => {
    const said: (string | null)[] = []
    Object.assign(window, { said })
    new MutationObserver(() => said.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true })
  })
  const box = await input.boundingBox()
  await input.evaluate((t: HTMLTextAreaElement) => {
    t.focus()
    t.setSelectionRange(t.value.indexOf('Lille'), t.value.indexOf('Lille') + 5)
  })
  await page.keyboard.type('Lyon')
  await expect(input).toHaveValue('Je vais à le cinéma à Lyon.')
  await expect(page.getByText(notice)).toBeVisible()
  await expect(footer).toContainText('Et puis')
  expect(await input.boundingBox()).toEqual(box)
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([notice])
  for (const _ of 'yon') await page.keyboard.press('Control+z')
  await expect(input).toHaveValue('Je vais à le cinéma à L.')
  await expect(page.getByText(notice)).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(input).toHaveValue('Je vais à le cinéma à Lille.')
  await expect(footer).not.toContainText('Removed')
  await page.keyboard.press('Control+Shift+z')
  await expect(page.getByText(notice)).toBeVisible()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(page.locator('.review')).toHaveText('Je vais à le cinéma à L.')
  await expect(footer).not.toContainText('Removed')
  await page.getByRole('button', { name: 'Fix transcript' }).click()
  await expect(input).toBeVisible()
  await expect(footer).not.toContainText('Removed')
  // Redo removes the restored correction again, here and in review.
  await page.keyboard.press('Control+z')
  await expect(input).toHaveValue('Je vais à le cinéma à Lille.')
  await page.keyboard.press('Control+Shift+z')
  await expect(page.getByText(notice)).toBeVisible()
  await page.getByRole('button', { name: 'Review text' }).click()
  await expect(footer).not.toContainText('Removed')
  await page.keyboard.press('Control+z')
  await expect(page.locator('ins')).toHaveText('au')
  await page.keyboard.press('Control+Shift+z')
  await expect(page.getByText(notice)).toBeVisible()
})

test('a removal notice does not follow a page change, and clearing the example gives none', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Try example').click()
  await page.getByRole('button', { name: 'Fix transcript' }).click()
  const input = page.locator('textarea')
  const footer = page.locator('footer')
  const example = await input.inputValue()
  await page.getByRole('button', { name: 'Clear example' }).click()
  await expect(input).toHaveValue('')
  await expect(footer).not.toContainText('Removed')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(input).toHaveValue(example)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => document.fonts.ready)
  const box = await input.boundingBox()
  await input.fill('')
  await expect(footer).toContainText('Removed 3 corrections and an alternative. Undo to restore.')
  expect(await input.boundingBox()).toEqual(box)
  await input.fill('Bonjour.')
  await expect(footer).toContainText('Removed 3 corrections')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(input).toHaveValue('')
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(input).toHaveValue('Bonjour.')
  await expect(footer).not.toContainText('Removed')
})

test('edit returns to fixing the transcript when the question was finished there', async ({ page }) => {
  const review = await correctedSentence(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const input = page.locator('textarea')
  await button('Fix transcript').click()
  await input.fill('Bonjour. Je vais à le cinéma.')
  await button('Finish').click()
  await expect(review).not.toBeEditable()
  await expect(review.locator('ins')).toHaveText('au')
  await button('Edit').click()
  await expect(input).toHaveValue('Bonjour. Je vais à le cinéma.')
  await button('Finish').click()
  await button('Next page').click()
  await button('Previous page').click()
  await expect(review).not.toBeEditable()
  await expect(review.locator('ins')).toHaveText('au')
  await button('Edit').click()
  await expect(input).toHaveValue('Bonjour. Je vais à le cinéma.')
  await input.fill('Bonjour. Je vais à la mer.')
  await expect(page.locator('footer')).toContainText('Removed a correction')
  await button('Finish').click()
  await button('Edit').click()
  await expect(input).toHaveValue('Bonjour. Je vais à la mer.')
  await expect(page.locator('footer')).not.toContainText('Removed')
})

test('finish, edit and navigate keep separate documents and undo histories', async ({ page }, info) => {
  const review = await correctedSentence(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(button('Previous page')).toBeDisabled()
  await expect(button('Corrected')).toHaveCount(0)
  await button('Reformulate').click()
  await review.fill('Je vais voir un film.')
  await button('Finish').click()
  await expect(review).not.toBeEditable()
  await expect(review.locator('ins')).toHaveText('au')
  await expect(review.locator('.rewritten')).toHaveText('Je vais voir un film.')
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
  await expect(review.locator('.rewritten')).toHaveText('Je vais voir un film.')
  await button('Edit').click()
  await expect(review).toBeEditable()
  await expect(button('Reformulate')).toHaveAttribute('aria-pressed', 'true')
  await button('Undo').click()
  await expect(review).toHaveText('Je vais au cinéma.')
  await button('Redo').click()
  await button('Next page').click()
  await expect(page.getByRole('textbox')).toHaveValue('Deuxième réponse.')
  await button('Next page').click()
  await expect(page.getByText('Question 3', { exact: true })).toBeVisible()
  await fakePrint(page)
  await button('Export PDF').click()
  await expect(page.locator('.print-question h2')).toHaveText(['Question 1', 'Question 2'])
  await expect(page.locator('.print-only .clean')).toContainText('Je vais au cinéma.')
  await expect(page.locator('.print-only .alternative')).toContainText('Je vais voir un film.')
  await expect(page.locator('.print-only')).toContainText('Deuxième réponse.')
  expect(await handouts(page)).toHaveLength(1)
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

test('backspacing a middle rewrite restores its clean wording and both adjacent sentences', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('textbox').fill('Bonjour. Je vais à le cinéma. Et toi ?')
  await page.getByText('Review text').click()
  const review = page.locator('.review')
  await review.fill('Bonjour. Je vais au cinéma. Et toi ?')
  await page.getByText('Reformulate', { exact: true }).click()
  await review.fill('Bonjour. On y va. Et toi ?')
  const alternative = review.locator('.rewritten')
  await expect(alternative).toHaveText('On y va.')
  await alternative.evaluate(el => window.getSelection()!.collapse(el.firstChild, el.textContent!.length))
  for (const _ of 'On y va.') await page.keyboard.press('Backspace')
  await expect(review).toHaveText('Bonjour. Je vais au cinéma. Et toi ?')
  await expect(review.locator('del,ins,.rewritten')).toHaveCount(0)
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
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
