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

test('a key that lands before a new phrase is drawn keeps both', async ({ page }) => {
  await fakeSpeech(page)
  const input = page.getByRole('textbox')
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

test('words typed on a blank line stay as an addition and print', async ({ page }, info) => {
  await page.goto('/')
  await page.getByRole('textbox').fill('A bon.\n\nBonjour.')
  await page.getByText('Review text').click()
  const review = page.locator('.review')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await review.press('Control+Home')
  await review.press('ArrowDown')
  await page.keyboard.type('Ensuite.')
  await expect(review.locator('ins')).toHaveText('Ensuite.')
  await button('Undo').click()
  await expect(review.locator('ins')).toHaveText('Ensuite')
  await button('Redo').click()
  await page.screenshot({ path: info.outputPath('blank-line.png') })
  await button('Finish').click()
  await expect(review.locator('ins')).toHaveText('Ensuite.')
  await button('Next page').click()
  await button('Previous page').click()
  await expect(review.locator('ins')).toHaveText('Ensuite.')
  await expect(review.locator('del')).toHaveCount(0)
  expect(await review.textContent()).toBe('A bon.\nEnsuite.\nBonjour.')
  await page.pdf({ path: info.outputPath('blank-line.pdf'), preferCSSPageSize: true })
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  await expect(page.locator('.print-only section')).toHaveCount(3)
  await expect(page.locator('.print-only section ins')).toHaveText('Ensuite.')
  await expect(page.locator('.print-only section del')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await button('Edit').click()
  await review.press('Control+Home')
  await review.press('ArrowDown')
  await review.press('End')
  for (const _ of 'Ensuite.') await page.keyboard.press('Backspace')
  await expect(review.locator('ins')).toHaveCount(0)
  expect(await review.textContent()).toBe('A bon.\n\nBonjour.')
})

test('a line break added after a sentence prints the sentence once', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('textbox').fill('A bon.\n\nBonjour.')
  await page.getByText('Review text').click()
  const review = page.locator('.review')
  await review.press('Control+Home')
  await review.press('End')
  await review.press('Enter')
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  expect(await review.textContent()).toBe('A bon.\n\n\nBonjour.')
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  await expect(page.locator('.print-only section')).toHaveText(['A bon.', 'Bonjour.'])
})

test('a sentence dragged or put back beside a corrected one keeps the correction', async ({ page }) => {
  await page.goto('/')
  const field = page.getByRole('textbox')
  await field.fill('Il vas bien.\nJe parle.\nOui.\nFin.')
  await page.getByText('Review text').click()
  const review = page.locator('.review')
  await review.focus()
  await review.evaluate(el => getSelection()!.collapse(el.firstChild, 6))
  await page.keyboard.press('Backspace')
  await expect(review.locator('ins')).toHaveText('va')
  await page.getByText('Fix transcript').click()

  const line = await field.evaluate((t: HTMLTextAreaElement) => {
    t.focus()
    t.setSelectionRange(23, 28)
    const { left, top } = t.getBoundingClientRect()
    const { paddingLeft, paddingTop, lineHeight } = getComputedStyle(t)
    return { left: left + parseFloat(paddingLeft), top: top + parseFloat(paddingTop), height: parseFloat(lineHeight) }
  })
  await page.mouse.move(line.left + 15, line.top + line.height * 2.5)
  await page.mouse.down()
  await page.mouse.move(line.left + 5, line.top + line.height * 1.7, { steps: 5 })
  await page.mouse.move(line.left + 1, line.top + line.height * 1.5)
  await page.mouse.up()
  await expect(field).toHaveValue('Il vas bien.\nOui.\nJe parle.\nFin.')
  await page.getByText('Review text').click()
  await expect(review.locator('del')).toHaveText('vas')

  await page.getByText('Fix transcript').click()
  await field.evaluate((t: HTMLTextAreaElement) => { t.focus(); t.setSelectionRange(13, 18) })
  await page.keyboard.press('Delete')
  await expect(field).toHaveValue('Il vas bien.\nJe parle.\nFin.')
  // The browser's own Undo, from its menu.
  await page.evaluate(() => document.execCommand('undo'))
  await expect(field).toHaveValue('Il vas bien.\nOui.\nJe parle.\nFin.')
  await page.getByText('Review text').click()
  await expect(review.locator('del')).toHaveText('vas')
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
