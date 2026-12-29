import { expect, test, type Page } from '@playwright/test'

type Meeting = {
  // What the picker returns next.
  label: string
  surface: string
  audio: boolean
  refusal?: [name: string, message: string]
  // What the app asked for and received.
  asked: { [option: string]: unknown }[]
  streams: MediaStream[]
  // One entry for each start of recognition: 'microphone', or the ID of the track.
  starts: string[]
  stops: number
  contexts: AudioContext[]
  audible?: boolean
  // Holds the language check, the picker or the end of recognition until go().
  hold(step: 'check' | 'pick' | 'end'): void
  go(): void
  // Repeating timers that are still running.
  timers: Set<number>
  volume(level: number): void
  // Stop sharing in the browser, or a closed window.
  leave(): void
}
type Recognizer = {
  onstart(): void
  onend(): void
  onerror(event: { error: string }): void
  say(final: string, interim?: string): void
}

declare global {
  interface Window {
    meeting: Meeting
    recognizer: Recognizer
    earlier: Recognizer
  }
}

// The tracks and the audio are real, so levels, enabled and stop() behave as in Chrome.
// Only the picker and the recognizer are simulated.
async function fakeMeeting(page: Page) {
  await page.addInitScript(() => {
    const Context = window.AudioContext
    let gain: GainNode | undefined
    let volume = 0
    let held = ''
    let gate = Promise.resolve()
    let open = () => {}
    const pass = (step: string) => held === step ? gate : undefined
    const { setInterval, clearInterval } = window
    const meeting: Meeting = {
      label: 'Application Audio', surface: 'window', audio: true,
      asked: [], streams: [], starts: [], stops: 0, contexts: [], timers: new Set(),
      hold(step) {
        held = step
        gate = new Promise(resolve => { open = resolve })
      },
      go() {
        held = ''
        open()
      },
      volume(level) {
        meeting.audible = undefined
        volume = level
        if (gain) gain.gain.value = level
      },
      leave() {
        for (const track of meeting.streams.at(-1)!.getTracks()) {
          track.stop()
          track.dispatchEvent(new Event('ended'))
        }
      },
    }
    class FakeRecognition {
      static async available() {
        await pass('check')
        return 'available'
      }
      processLocally = false
      onstart!: () => void
      onend!: () => void
      onerror!: (event: { error: string }) => void
      onresult!: (event: object) => void
      start(...given: unknown[]) {
        const [track] = given
        // As in Chrome, any argument that is not a track is refused before anything starts.
        if (given.length && !(track instanceof MediaStreamTrack)) throw new TypeError('parameter 1 is not of type MediaStreamTrack')
        if (track instanceof MediaStreamTrack && track.readyState !== 'live') throw new DOMException('not live', 'InvalidStateError')
        meeting.starts.push(track instanceof MediaStreamTrack ? track.id : 'microphone')
        window.recognizer = this
        this.onstart()
      }
      stop() {
        meeting.stops++
        if (held !== 'end') this.onend()
      }
      abort() {}
      say(final: string, interim = '') {
        const results = [{ isFinal: true, 0: { transcript: final } }, { isFinal: false, 0: { transcript: interim } }]
        this.onresult({ resultIndex: 0, results: results.filter(r => r[0].transcript) })
      }
    }
    async function getDisplayMedia(options: Meeting['asked'][number]) {
      meeting.asked.push(options)
      await pass('pick')
      if (meeting.refusal) throw new DOMException(meeting.refusal[1], meeting.refusal[0])
      const picture = document.createElement('canvas')
      picture.getContext('2d')
      const stream = picture.captureStream(1)
      const video = stream.getVideoTracks()[0]
      const settings = video.getSettings()
      video.getSettings = () => ({ ...settings, displaySurface: meeting.surface })
      if (meeting.audio) {
        const context = new Context()
        const tone = context.createOscillator()
        const output = context.createMediaStreamDestination()
        gain = context.createGain()
        gain.gain.value = volume
        tone.connect(gain).connect(output)
        tone.start()
        const track = output.stream.getAudioTracks()[0]
        Object.defineProperty(track, 'label', { value: meeting.label })
        stream.addTrack(track)
      }
      meeting.streams.push(stream)
      return stream
    }
    Object.assign(window, {
      meeting, SpeechRecognition: FakeRecognition,
      setInterval(...given: Parameters<typeof setInterval>) {
        const id = setInterval.apply(window, given) as unknown as number
        // The development server has a slow one of its own.
        if (given[1]! < 5000) meeting.timers.add(id)
        return id
      },
      clearInterval(id: number) {
        meeting.timers.delete(id)
        clearInterval.call(window, id)
      },
      AudioContext: class extends Context {
        // Wait for actual samples before fast-forwarding the silence timer.
        createAnalyser() {
          const analyser = super.createAnalyser()
          const read = analyser.getFloatTimeDomainData.bind(analyser)
          analyser.getFloatTimeDomainData = samples => {
            read(samples)
            meeting.audible = samples.some(value => Math.abs(value) > .003)
          }
          return analyser
        }
        constructor() {
          super()
          meeting.contexts.push(this)
        }
      },
    })
    navigator.mediaDevices.getDisplayMedia = getDisplayMedia as MediaDevices['getDisplayMedia']
  })
  await page.goto('/')
}

const recorder = (page: Page) => page.locator('.recording > button')
const source = (page: Page) => page.getByLabel('Audio source')
const previewing = (page: Page) => page.getByRole('switch', { name: 'Preview' })
const notice = (page: Page) => page.locator('.notice')
const text = (page: Page) => page.getByRole('textbox', { name: 'Transcript' })
// The notice about missing sound, by the way out that only it offers.
const missing = (page: Page) => page.locator('.notice', { has: page.getByRole('button', { name: 'Share again' }) })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const say = (page: Page, final: string, interim = '') =>
  page.evaluate(([final, interim]) => window.recognizer.say(final, interim), [final, interim])
const seen = (page: Page) => page.evaluate(() => {
  const { asked, starts, stops, streams, contexts, timers } = window.meeting
  return {
    asked: asked.length, starts, stops, timers: timers.size,
    ids: streams.map(stream => stream.getAudioTracks()[0]?.id),
    tracks: streams.map(stream => stream.getTracks().map(track => track.readyState).join()),
    enabled: streams.at(-1)?.getAudioTracks()[0]?.enabled,
    contexts: contexts.map(context => context.state).join(),
  }
})

async function shareMeeting(page: Page, volume = .3) {
  await fakeMeeting(page)
  await page.evaluate(level => window.meeting.volume(level), volume)
  await source(page).selectOption('meeting')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
}

test('a shared meeting is transcribed, paused, resumed and carried to the next question', async ({ page }) => {
  await fakeMeeting(page)
  await expect(source(page)).toHaveValue('microphone')
  await expect(notice(page)).toHaveCount(0)
  await page.evaluate(() => window.meeting.volume(.3))
  await source(page).selectOption('meeting')
  await expect(notice(page)).toHaveText('When Chrome asks, choose the meeting window and turn on its audio.')
  expect((await seen(page)).asked).toBe(0)
  const top = (await text(page).boundingBox())!.y
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(notice(page)).toHaveText('Meeting Audio is shared. Audio detected. Stop sharing')
  expect((await text(page).boundingBox())!.y).toBe(top)
  await expect(page.locator('.timer .recording-wave')).toBeVisible()
  await expect(source(page)).toBeDisabled()
  await say(page, 'Je vais à Paris.', 'Demain')
  await expect(text(page)).toHaveValue('Je vais à Paris.')

  // Pause keeps the window, so that Resume doesn't ask for it again. Nothing is heard meanwhile.
  await recorder(page).click()
  await expect(text(page)).toHaveValue('Je vais à Paris. Demain')
  await expect(notice(page)).toHaveText('Audio is still shared, but nothing is transcribed. Stop sharing')
  const paused = await seen(page)
  expect(paused).toMatchObject({ asked: 1, enabled: false, tracks: ['live,live'], contexts: 'closed', timers: 0 })
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  expect(await seen(page)).toMatchObject({ asked: 1, enabled: true, starts: [paused.ids[0], paused.ids[0]] })

  await button(page, 'New page').click()
  await expect(page.getByText('Question 2')).toBeVisible()
  await expect(notice(page)).toContainText('Audio is still shared')
  await recorder(page).click()
  await say(page, 'Et toi ?')
  await expect(text(page)).toHaveValue('Et toi ?')
  expect((await seen(page)).starts).toEqual(Array(3).fill(paused.ids[0]))

  await button(page, 'Stop sharing').click()
  await expect(text(page)).toHaveValue('Et toi ?')
  await expect(notice(page)).toHaveCount(0)
  await expect(recorder(page)).toBeFocused()
  expect(await seen(page)).toMatchObject({ asked: 1, tracks: ['ended,ended'], contexts: 'closed,closed,closed', timers: 0 })
  await button(page, 'Previous page').click()
  await expect(page.locator('.review')).toHaveText('Je vais à Paris. Demain')
})

test('silence restarts recognition on the same track without the teacher noticing', async ({ page }) => {
  await shareMeeting(page)
  await say(page, 'Bonjour.')
  const clock = page.getByLabel('Recording time')
  await expect(clock).toHaveText('00:01')
  await page.evaluate(() => {
    window.recognizer.onerror({ error: 'no-speech' })
    window.recognizer.onend()
  })
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await say(page, 'Bonsoir.')
  await expect(text(page)).toHaveValue('Bonjour. Bonsoir.')
  await expect(clock).toHaveText('00:02')
  const { starts, ids } = await seen(page)
  expect(starts).toEqual([ids[0], ids[0]])
})

test('recognition that keeps failing stops, and Resume keeps the shared window', async ({ page }) => {
  await shareMeeting(page)
  for (let tries = 1; tries <= 3; tries++) {
    await expect.poll(async () => (await seen(page)).starts.length).toBe(tries)
    await page.evaluate(() => {
      window.recognizer.onerror({ error: 'network' })
      window.recognizer.onend()
    })
  }
  await expect(page.getByRole('alert')).toContainText('Speech service connection lost')
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  expect((await seen(page)).starts).toHaveLength(3)
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  expect(await seen(page)).toMatchObject({ asked: 1, tracks: ['live,live'] })
})

test('Pause while recognition waits to try again ends at once', async ({ page }) => {
  await shareMeeting(page)
  await page.evaluate(() => window.recognizer.onend())
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Resume', { timeout: 1000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.waitForTimeout(1200)
  expect((await seen(page)).starts).toHaveLength(1)
})

test('sharing that ends in the browser keeps the last words and never turns to the microphone', async ({ page }) => {
  await shareMeeting(page)
  await say(page, 'Je vais', 'à la gare')
  await page.evaluate(() => window.meeting.leave())
  await expect(page.getByRole('alert')).toHaveText('Audio sharing ended. Select the recording button to choose the audio again.')
  await expect(recorder(page)).toHaveAccessibleName('Start recording')
  await expect(page.locator('.review')).toHaveText('Je vais à la gare')
  await expect(source(page)).toHaveValue('meeting')
  expect(await seen(page)).toMatchObject({ asked: 1, stops: 1, tracks: ['ended,ended'], contexts: 'closed' })
  // The first edit takes the message away for good.
  await page.locator('.review').press('End')
  await page.keyboard.type('.')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText('Audio sharing ended.')).toHaveCount(0)
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(page.getByRole('alert')).toHaveCount(0)
  const { asked, starts, ids } = await seen(page)
  expect(asked).toBe(2)
  expect(starts).toEqual(ids)

  await recorder(page).click()
  await page.evaluate(() => window.meeting.leave())
  await expect(page.getByRole('status').filter({ hasText: 'Audio sharing ended.' })).toBeVisible()
})

test('a window that closes while recognition never ends keeps the last words, with a warning', async ({ page }) => {
  await shareMeeting(page)
  await say(page, 'Je vais', 'à la gare')
  await page.evaluate(() => {
    window.meeting.hold('end')
    window.meeting.leave()
  })
  await expect(recorder(page)).toHaveAccessibleName('Pausing…')
  await expect(recorder(page)).toHaveAccessibleName('Start recording', { timeout: 6000 })
  await expect(page.getByRole('alert').filter({ hasText: 'Audio sharing ended.' })).toBeVisible()
  await expect(page.locator('.review')).toHaveText('Je vais à la gare')
  await expect(page.getByRole('alert').filter({ hasText: 'The last phrase may be incomplete.' })).toBeVisible()
  await page.evaluate(() => window.recognizer.onend())
  await expect(page.locator('.review')).toHaveText('Je vais à la gare')
})

test('the picker opens only for a click, not when sharing ends during a start', async ({ page }) => {
  await shareMeeting(page)
  await recorder(page).click()
  await page.getByLabel('Recognition mode').selectOption('local')
  for (const end of ['Stop sharing', 'closed window']) {
    await page.evaluate(() => window.meeting.hold('check'))
    const { asked } = await seen(page)
    await recorder(page).click()
    await expect(recorder(page)).toHaveAccessibleName('Starting… Click to cancel')
    if (end === 'Stop sharing') await button(page, end).click()
    else await page.evaluate(() => window.meeting.leave())
    await page.evaluate(() => window.meeting.go())
    await expect(recorder(page)).toHaveAccessibleName('Start recording')
    await page.waitForTimeout(200)
    expect((await seen(page)).asked).toBe(asked)
    await expect(page.getByRole('alert')).toHaveText(end === 'Stop sharing' ? [] : [/^Audio sharing ended\./])
    // The next round needs something shared.
    await recorder(page).click()
    await expect(recorder(page)).toHaveAccessibleName('Pause')
    await recorder(page).click()
  }
})

test('the keyboard starts and pauses a shared recording', async ({ page }) => {
  await fakeMeeting(page)
  await source(page).selectOption('meeting')
  await page.evaluate(() => window.meeting.hold('pick'))
  await recorder(page).focus()
  await page.keyboard.press('Enter')
  await expect(recorder(page)).toHaveAccessibleName('Selecting audio…')
  await expect(recorder(page)).toBeDisabled()
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.meeting.go())
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(recorder(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  await expect(recorder(page)).toBeFocused()
  expect(await seen(page)).toMatchObject({ asked: 1, stops: 1 })
})

test('a key held down, or pressed again after Pause, does not start recording again', async ({ page }) => {
  await fakeMeeting(page)
  const starts = async () => (await seen(page)).starts.length
  const hold = async () => {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.down('Enter')
      await page.waitForTimeout(i ? 30 : 600)
    }
    await page.keyboard.up('Enter')
  }
  await recorder(page).focus()
  await hold()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await hold()
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  expect(await starts()).toBe(1)
  await page.waitForTimeout(600)
  await page.keyboard.press('Enter')
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await page.waitForTimeout(600)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(recorder(page)).toHaveAccessibleName('Resume')
  expect(await starts()).toBe(2)

  // Stop sharing hands the focus to the recording button, which must not open the picker again.
  await source(page).selectOption('meeting')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await button(page, 'Stop sharing').focus()
  await hold()
  await expect(recorder(page)).toHaveAccessibleName('Start recording')
  await expect(recorder(page)).toBeFocused()
  expect(await seen(page)).toMatchObject({ asked: 1, tracks: ['ended,ended'] })
  // The same goes for Preview, which only a new press leaves.
  await recorder(page).click()
  await say(page, 'Bonjour.')
  await recorder(page).click()
  await previewing(page).check()
  await button(page, 'Stop sharing').focus()
  await hold()
  await expect(recorder(page)).toBeFocused()
  await expect(previewing(page)).toBeChecked()
  expect((await seen(page)).asked).toBe(2)
  await page.waitForTimeout(600)
  await page.keyboard.press('Enter')
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await expect(previewing(page)).not.toBeChecked()
  await expect(text(page)).toBeEditable()
  expect((await seen(page)).asked).toBe(3)
  await recorder(page).click()
  // A held Tab still moves past the recording button.
  await button(page, 'History').focus()
  await page.keyboard.down('Tab')
  await expect(recorder(page)).toBeFocused()
  await page.keyboard.down('Tab')
  await page.keyboard.up('Tab')
  await expect(source(page)).toBeFocused()
})

test('the teacher reads what is really shared', async ({ page }) => {
  await fakeMeeting(page)
  await page.evaluate(() => { window.meeting.label = 'Something new' })
  await source(page).selectOption('meeting')
  await recorder(page).click()
  await expect(notice(page)).toContainText('Meeting Audio is shared. Chrome did not confirm which sound. Other apps may be included.')
  await recorder(page).click()
  await page.evaluate(() => Object.assign(window.meeting, { label: 'Tab audio', surface: 'browser' }))
  await source(page).selectOption('system')
  await recorder(page).click()
  await expect(notice(page)).toContainText('Only the selected tab is shared, not the whole computer.')
  await expect(notice(page)).not.toContainText('System Audio is shared')
})

test('nothing is recorded when the picker is canceled, blocked or returns the wrong sound', async ({ page }) => {
  await fakeMeeting(page)
  await text(page).fill('Voilà.')
  await source(page).selectOption('meeting')
  const attempt = async (result: Partial<Pick<Meeting, 'refusal' | 'audio' | 'label'>>) => {
    await page.evaluate(result => { Object.assign(window.meeting, { refusal: undefined }, result) }, result)
    await recorder(page).click()
    await expect(recorder(page)).toHaveAccessibleName('Start recording')
  }
  await attempt({ refusal: ['NotAllowedError', 'Permission denied by user'] })
  await expect(page.getByText('Sharing was canceled. Nothing is being recorded.')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await attempt({ refusal: ['NotAllowedError', 'Permission denied by system'] })
  await expect(page.getByRole('alert')).toContainText('isn’t allowed to share')
  await attempt({ audio: false })
  await expect(page.getByRole('alert')).toContainText('No audio was shared')
  await attempt({ audio: true, label: 'System Audio' })
  await expect(page.getByRole('alert')).toContainText('sound of the whole computer')
  // The problem says what to do, so the general steps don't repeat it.
  await expect(notice(page)).toHaveCount(1)
  const { starts, tracks } = await seen(page)
  expect(starts).toEqual([])
  expect(tracks).toEqual(['ended', 'ended,ended'])

  // System sound needs its own choice, with its warning, before anything is asked again.
  await button(page, 'Switch to System Audio').click()
  await expect(source(page)).toHaveValue('system')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(notice(page)).toContainText('including notifications, music and other apps')
  expect((await seen(page)).asked).toBe(4)
  await expect(text(page)).toHaveValue('Voilà.')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await say(page, 'Bonjour.')
  await expect(text(page)).toHaveValue('Voilà. Bonjour.')
})

test('silence is reported once, with ways out, and a pause for thought is not', async ({ page }) => {
  await page.clock.install()
  await shareMeeting(page, 0)
  await expect(notice(page)).toContainText('Waiting for audio.')
  await page.clock.fastForward(9000)
  await expect(missing(page)).toHaveCount(0)
  await page.clock.fastForward(4000)
  await expect(missing(page)).toContainText('No audio detected. Check that the student is speaking and that audio sharing is enabled.')
  await expect(page.getByText('No audio detected')).toHaveCount(1)
  await expect(missing(page).getByRole('button')).toHaveText(['Share again', 'Switch to Browser Tab', 'Switch to System Audio'])
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await page.evaluate(() => window.meeting.volume(.3))
  await expect(missing(page)).toHaveCount(0)
  await expect(notice(page)).toContainText('Audio detected.')
  await page.evaluate(() => window.meeting.volume(0))
  await expect.poll(() => page.evaluate(() => window.meeting.audible)).toBe(false)
  await page.clock.fastForward(30_000)
  await expect(notice(page)).toHaveText('Meeting Audio is shared. No audio detected. Stop sharing')
  await expect(missing(page)).toHaveCount(0)
})

test('the page does not move under a pressed mouse button when sound arrives', async ({ page }) => {
  await page.clock.install()
  await shareMeeting(page, 0)
  await page.clock.fastForward(13_000)
  await expect(missing(page)).toBeVisible()
  await text(page).hover()
  await page.mouse.down()
  await page.evaluate(() => window.meeting.volume(.3))
  await expect.poll(() => page.evaluate(() => window.meeting.audible)).toBe(true)
  await page.clock.runFor(500)
  await expect(missing(page)).toBeVisible()
  await page.mouse.up()
  await expect(missing(page)).toHaveCount(0)
})

test('silence is not reported when words arrive or the level cannot be measured', async ({ page }) => {
  await page.clock.install()
  await shareMeeting(page, 0)
  await say(page, 'Oui.')
  await page.clock.fastForward(30_000)
  await expect(notice(page)).toContainText('No audio detected.')
  await expect(missing(page)).toHaveCount(0)
  await button(page, 'Stop sharing').click()

  // The browser can suspend the measurement, before or after the first sound.
  const measure = (on: boolean) => page.evaluate(on => {
    const context = window.meeting.contexts.at(-1)!
    if (on) return AudioContext.prototype.resume.call(context)
    context.resume = async () => {}
    return context.suspend()
  }, on)
  await recorder(page).click()
  await expect(notice(page)).toContainText('Waiting for audio.')
  await measure(false)
  await page.clock.fastForward(30_000)
  await expect(notice(page)).toHaveText('Meeting Audio is shared. Stop sharing')
  await expect(missing(page)).toHaveCount(0)
  await page.evaluate(() => window.meeting.volume(.3))
  await measure(true)
  await expect(notice(page)).toContainText('Audio detected.')
  await expect(page.locator('.timer .recording-wave')).toBeVisible()
  await measure(false)
  await expect(notice(page)).toHaveText('Meeting Audio is shared. Stop sharing')
  await expect(missing(page)).toHaveCount(0)
})

test('a muted track is named and offers ways out', async ({ page }) => {
  await page.clock.install()
  await shareMeeting(page, 0)
  const mute = (muted: boolean) => page.evaluate(muted => {
    Object.defineProperty(window.meeting.streams[0].getAudioTracks()[0], 'muted', { value: muted, configurable: true })
  }, muted)
  await mute(true)
  await expect(notice(page)).toContainText('Audio muted by the browser.')
  await page.clock.fastForward(13_000)
  await expect(button(page, 'Share again')).toBeVisible()
  await expect(button(page, 'Switch to System Audio')).toBeVisible()
  // The student gets the full time again.
  await mute(false)
  await expect(missing(page)).toHaveCount(0)
  await expect(notice(page)).toContainText('Waiting for audio.')
  // Unlike a silence, this is no pause for thought, so it is reported after sound as well.
  await page.evaluate(() => window.meeting.volume(.3))
  await expect(notice(page)).toContainText('Audio detected.')
  await page.evaluate(() => window.meeting.volume(0))
  await expect.poll(() => page.evaluate(() => window.meeting.audible)).toBe(false)
  await mute(true)
  await page.clock.fastForward(13_000)
  await expect(missing(page)).toContainText('Audio muted by the browser. Check the sound in the meeting.')
})

test('Share again asks for a new window, and a switch waits for the last words', async ({ page }) => {
  await page.clock.install()
  await shareMeeting(page, 0)
  await page.clock.fastForward(13_000)
  await button(page, 'Share again').click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  expect(await seen(page)).toMatchObject({ asked: 2, stops: 1, tracks: ['ended,ended', 'live,live'], contexts: 'closed,running' })
  await page.clock.fastForward(13_000)
  await expect(button(page, 'Switch to Browser Tab')).toBeVisible()
  // Words arrive at the moment of the click.
  await page.evaluate(() => {
    const change = [...document.querySelectorAll('button')].find(({ textContent }) => textContent === 'Switch to Browser Tab')!
    window.recognizer.say('Je vais', 'à Lyon')
    change.click()
  })
  await expect(source(page)).toHaveValue('tab')
  // As after Pause, the next edits are corrections.
  await expect(text(page)).toHaveValue('Je vais à Lyon')
  await expect(recorder(page)).toHaveAccessibleName('Start recording')
  await expect(recorder(page)).toBeFocused()
  expect(await seen(page)).toMatchObject({ asked: 2, tracks: ['ended,ended', 'ended,ended'], contexts: 'closed,closed' })

  await page.evaluate(() => Object.assign(window.meeting, { label: 'Tab audio', surface: 'browser' }))
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await page.clock.fastForward(13_000)
  await expect(missing(page).getByRole('button')).toHaveText(['Share again', 'Switch to Meeting Audio', 'Switch to System Audio'])
})

test('changing the source keeps the lesson, its feedback, its clock and undo', async ({ page }) => {
  await fakeMeeting(page)
  await recorder(page).click()
  await say(page, 'Je vais à le cinéma.')
  await expect(page.getByLabel('Recording time')).toHaveText('00:01')
  await page.evaluate(() => { window.earlier = window.recognizer })
  await recorder(page).click()
  await expect(page.getByRole('switch', { name: 'Track changes' })).not.toBeChecked()
  await page.getByRole('switch', { name: 'Track changes' }).check()
  const review = page.locator('.review')
  await review.press('End')
  await page.keyboard.insertText(' Oui.')
  await expect(review.locator('ins')).toHaveText(' Oui.')
  await source(page).selectOption('meeting')
  await expect(review.locator('ins')).toHaveText(' Oui.')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  // The microphone's recognizer has nothing more to say here.
  await page.evaluate(() => {
    window.earlier.say('En retard.')
    window.earlier.onend()
  })
  await say(page, 'Demain.')
  await recorder(page).click()
  await expect(page.getByRole('switch', { name: 'Track changes' })).not.toBeChecked()
  await page.getByRole('switch', { name: 'Track changes' }).check()
  await expect(review).toContainText('Demain.')
  await expect(review).not.toContainText('En retard.')
  await expect(review.locator('ins')).toHaveText(' Oui.')
  await expect(page.getByLabel('Recording time')).not.toHaveText('00:00')
  await source(page).selectOption('microphone')
  await expect(notice(page)).toHaveCount(0)
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  const { starts, ids, tracks } = await seen(page)
  expect(starts).toEqual(['microphone', ids[0], 'microphone'])
  expect(tracks).toEqual(['ended,ended'])
  await button(page, 'Undo').click()
  await recorder(page).click()
  await expect(page.getByRole('switch', { name: 'Track changes' })).not.toBeChecked()
  await page.getByRole('switch', { name: 'Track changes' }).check()
  await expect(review.locator('ins')).toHaveCount(0)
  await expect(review).toContainText('Demain.')
})

test('a reload remembers the source but shares nothing, and a new session ends sharing', async ({ page }) => {
  await shareMeeting(page)
  await say(page, 'Bonjour.')
  await recorder(page).click()
  await expect(text(page)).toHaveValue('Bonjour.')
  await button(page, 'New Session').click()
  await expect(page.locator('.review')).toHaveCount(0)
  await expect(text(page)).toHaveValue('')
  await expect(source(page)).toHaveValue('meeting')
  expect(await seen(page)).toMatchObject({ asked: 1, tracks: ['ended,ended'] })
  await expect(page.locator('.save-status')).not.toContainText('Saving')
  await page.reload()
  await expect(source(page)).toHaveValue('meeting')
  await expect(recorder(page)).toHaveAccessibleName('Start recording')
  await expect(notice(page)).toHaveCount(0)
  expect(await seen(page)).toMatchObject({ asked: 0, starts: [], contexts: '' })
})

test('the transcript stays in place when a shared recording starts', async ({ page }) => {
  await fakeMeeting(page)
  for (const width of [1366, 960, 800, 640, 390, 381, 320]) {
    await page.setViewportSize({ width, height: 850 })
    for (const [value, label, surface] of [
      ['meeting', 'Application Audio', 'window'], ['tab', 'Tab audio', 'browser'], ['system', 'System Audio', 'monitor'],
    ]) {
      await page.evaluate(given => { Object.assign(window.meeting, given) }, { label, surface })
      await source(page).selectOption(value)
      const top = (await text(page).boundingBox())!.y
      await recorder(page).click()
      await expect(recorder(page)).toHaveAccessibleName('Pause')
      await expect(notice(page)).toContainText('is shared.')
      expect((await text(page).boundingBox())!.y, `${value} at ${width}`).toBe(top)
      await recorder(page).click()
      await expect(notice(page)).toContainText('Audio is still shared')
      expect((await text(page).boundingBox())!.y, `${value} at ${width}`).toBe(top)
    }
  }
})

test('the toolbar holds the source, the level and every notice at each width', async ({ page }) => {
  await page.clock.install()
  await fakeMeeting(page)
  await page.evaluate(() => window.meeting.hold('pick'))
  const fits = async (state: string) => {
    for (const width of [1366, 1040, 841, 840, 781, 601, 600, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      const boxes = await page.locator('.recording > :not(.recognition-controls), .recognition-controls > *, .new-page').evaluateAll(items => items
        .map(item => ({ name: item.className, box: item.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 1)
        .map(({ name, box }) => ({ name, left: box.left, right: box.right, top: box.top, bottom: box.bottom })))
      expect(boxes.length).toBeGreaterThan(5)
      const edge = await page.locator('.sheet').evaluate(sheet => sheet.getBoundingClientRect().right)
      for (const [i, a] of boxes.entries()) {
        expect(a.right, `${state}: ${a.name} at ${width}`).toBeLessThanOrEqual(edge + .5)
        for (const b of boxes.slice(i + 1)) {
          const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
          expect(apart, `${state}: ${a.name} and ${b.name} at ${width}`).toBe(true)
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
  }
  await source(page).selectOption('meeting')
  await page.getByLabel('Recognition mode').selectOption('browser')
  await fits('idle')
  await recorder(page).click()
  await expect(recorder(page)).toHaveAccessibleName('Selecting audio…')
  await expect(page.getByText(/When Chrome asks/)).toHaveCount(0)
  await fits('selecting')
  await page.evaluate(() => window.meeting.go())
  await expect(recorder(page)).toHaveAccessibleName('Pause')
  await page.clock.fastForward(13_000)
  await expect(button(page, 'Share again')).toBeVisible()
  await fits('silent')
  await page.clock.fastForward(3_600_000)
  await expect(page.locator('.timer')).toHaveText('01:00:13')
  await fits('after an hour')
})

test('the clock and the menus stay in place while the recording button changes', async ({ page }) => {
  await fakeMeeting(page)
  await page.evaluate(() => document.fonts.ready)
  await source(page).selectOption('meeting')
  for (const width of [1366, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    const places = () => page.locator('.recording .timer, .recording .picker').evaluateAll(items =>
      items.map(item => { const { x, y } = item.getBoundingClientRect(); return { x, y } }))
    const start = await places()
    await page.evaluate(() => window.meeting.hold('pick'))
    await recorder(page).click()
    await expect(recorder(page)).toHaveAccessibleName('Selecting audio…')
    expect(await places(), `selecting at ${width}`).toEqual(start)
    await page.evaluate(() => window.meeting.go())
    await expect(recorder(page)).toHaveAccessibleName('Pause')
    expect(await places(), `listening at ${width}`).toEqual(start)
    await recorder(page).click()
    await expect(recorder(page)).toHaveAccessibleName('Resume')
    expect(await places(), `paused at ${width}`).toEqual(start)
    await button(page, 'Stop sharing').click()
  }
})

test('long live speech keeps the page in place and shows the newest words', async ({ page }) => {
  await shareMeeting(page)
  await say(page, 'Je vais au marché. Il fait beau.')
  for (const width of [1366, 820, 390]) {
    await page.setViewportSize({ width, height: 850 })
    await say(page, 'Bien.', 'et')
    const live = page.locator('.live')
    await expect(live).toHaveAttribute('lang', 'fr-FR')
    await expect(live).toHaveText('et')
    const box = await text(page).boundingBox()
    await say(page, 'Bien.', 'et alors nous avons marché longtemps dans la ville '.repeat(8) + 'enfin')
    await expect(live).toContainText('enfin')
    expect(await text(page).boundingBox(), `at ${width}`).toEqual(box)
    const [last, room] = await live.evaluate(el => {
      const words = document.createRange(), node = el.querySelector('span')!.firstChild!, end = node.textContent!.length
      words.setStart(node, end - 5)
      words.setEnd(node, end)
      return [words, el].map(item => item.getBoundingClientRect())
    })
    // The words are on one line, so the oldest leave on the left. A letter is a little taller than its line.
    expect(last.left, `at ${width}`).toBeGreaterThanOrEqual(room.left)
    expect(last.right, `at ${width}`).toBeLessThanOrEqual(room.right + .5)
    expect(last.bottom, `at ${width}`).toBeLessThanOrEqual(room.bottom + 2)
  }
})
