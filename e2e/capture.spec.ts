import { expect, test, type Browser, type Page } from '@playwright/test'

// Chrome's own picker, tracks and answer about shared tracks. Its test switches choose
// a window, tab or screen that beeps. Only recognition is replaced, so no sound leaves the page.
const picked = (surface: string) => [
  '--use-fake-ui-for-media-stream', `--use-fake-device-for-media-stream=display-media-type=${surface}`,
]
const recorder = (page: Page) => page.locator('.recording > button')

async function watchStart(page: Page) {
  await page.addInitScript(() => {
    // The app asks a recognizer in a frame. Leave that one as the browser made it.
    if (window !== window.top) return
    const attempts: string[] = []
    const { mediaDevices } = navigator
    const { getDisplayMedia } = mediaDevices
    mediaDevices.getDisplayMedia = options => {
      attempts.push('picker')
      return getDisplayMedia.call(mediaDevices, options)
    }
    class Silent {
      static async available() { return 'available' }
      processLocally = false
      onstart!: () => void
      onend!: () => void
      start(...given: unknown[]) {
        const [track] = given
        attempts.push(track instanceof MediaStreamTrack ? `${track.kind} ${track.readyState}` : 'microphone')
        this.onstart()
      }
      stop() { this.onend() }
      abort() {}
    }
    Object.assign(window, { attempts, SpeechRecognition: Silent })
  })
  await page.goto('/')
}
const attempts = (page: Page) => page.evaluate(() => (window as unknown as { attempts: string[] }).attempts)

// Switches belong to a browser, so each test starts its own.
const withSwitches = test.extend<{ open(args: string[]): Promise<Page> }>({
  open: async ({ playwright, launchOptions, channel, headless, baseURL }, use) => {
    const browsers: Browser[] = []
    await use(async args => {
      const browser = await playwright.chromium.launch({ ...launchOptions, channel, headless, args })
      browsers.push(browser)
      const page = await browser.newPage({ baseURL })
      await watchStart(page)
      return page
    })
    for (const browser of browsers) await browser.close()
  },
})

for (const [choice, surface] of [['meeting', 'window'], ['tab', 'browser'], ['system', 'monitor']] as const) {
  withSwitches(`${choice} audio from the real picker reaches the level meter and recognition`, async ({ open }) => {
    const page = await open(picked(surface))
    await page.getByLabel('Audio source').selectOption(choice)
    await recorder(page).click()
    await expect(page.locator('.notice').first()).toContainText('Audio detected.')
    expect(await attempts(page)).toEqual(['picker', 'audio live'])
  })
}

withSwitches('a browser that doesn’t know shared tracks is recognized before anything is shared', async ({ open }) => {
  const page = await open([...picked('window'), '--disable-blink-features=MediaStreamTrackWebSpeech'])
  await page.getByLabel('Audio source').selectOption('meeting')
  await recorder(page).click()
  await expect(page.getByRole('alert')).toContainText('This browser can’t transcribe shared audio.')
  // Neither the picker, nor the microphone, which such a browser would open instead.
  expect(await attempts(page)).toEqual([])
  await page.getByRole('button', { name: 'Switch to Microphone' }).click()
  await expect(page.getByLabel('Audio source')).toHaveValue('microphone')
  await expect(page.getByRole('alert')).toHaveCount(0)
})
