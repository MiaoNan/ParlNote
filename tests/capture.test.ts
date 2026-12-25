import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { capture, CaptureProblem, type Shared } from '../src/audio/capture'
import { useCapture } from '../src/audio/useCapture'

// Enough of React to call the hook once, and to leave the page.
const leave = vi.hoisted(() => ({ page: () => {} }))
vi.mock('react', () => ({
  useState: (value: unknown) => [value, () => {}],
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => () => void) => { leave.page = effect() },
}))

class Track extends EventTarget {
  readyState = 'live'
  stop = vi.fn(() => { this.readyState = 'ended' })
  constructor(readonly label: string, readonly settings: MediaTrackSettings = {}) { super() }
  getSettings() { return this.settings }
  // The browser reports only what it ends itself, never the page's own stop().
  end() {
    this.readyState = 'ended'
    this.dispatchEvent(new Event('ended'))
  }
}

function sharing(surface: string, audio?: Track) {
  const video = new Track('', { displaySurface: surface })
  const tracks = audio ? [video, audio] : [video]
  const stream = {
    getTracks: () => tracks, getVideoTracks: () => [video], getAudioTracks: () => audio ? [audio] : [],
  } as unknown as MediaStream
  return { video, audio, getDisplayMedia: vi.fn(async (_: object) => stream) }
}
const failing = (name: string, message = '') => ({ getDisplayMedia: async () => { throw new DOMException(message, name) } })
const problem = (source: Shared, devices: Parameters<typeof capture>[2]) =>
  capture(source, () => {}, devices).then(() => { throw new Error('Expected a problem') }, (error: CaptureProblem) => {
    expect(error).toBeInstanceOf(CaptureProblem)
    return error
  })

beforeEach(() => {
  vi.stubGlobal('window', {})
  vi.stubGlobal('navigator', { userAgent: 'Windows NT 10.0' })
})
afterEach(() => { vi.unstubAllGlobals() })

it('asks for the sound of one application, one tab, or the computer', async () => {
  const app = sharing('window', new Track('Application Audio'))
  const tab = sharing('browser', new Track('Tab audio'))
  const all = sharing('monitor', new Track('System Audio'))
  expect(await capture('meeting', () => {}, app)).toMatchObject({ source: 'meeting', track: app.audio, contents: 'application', heard: 0 })
  expect(await capture('tab', () => {}, tab)).toMatchObject({ source: 'tab', track: tab.audio, contents: 'tab' })
  expect(await capture('system', () => {}, all)).toMatchObject({ source: 'system', track: all.audio, contents: 'system' })
  expect(app.getDisplayMedia.mock.calls[0][0]).toMatchObject({
    video: { displaySurface: 'window' }, windowAudio: 'window', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude',
    selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', audioSelection: 'preferred',
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  })
  expect(tab.getDisplayMedia.mock.calls[0][0]).toMatchObject({
    video: { displaySurface: 'browser' }, windowAudio: 'exclude', systemAudio: 'exclude', selfBrowserSurface: 'exclude',
  })
  const system = all.getDisplayMedia.mock.calls[0][0]
  expect(system).toMatchObject({ video: { displaySurface: 'monitor' }, windowAudio: 'system', systemAudio: 'include' })
  // Chrome refuses to offer screens and hide them at the same time.
  expect(system).not.toHaveProperty('monitorTypeSurfaces')
})

it('keeps ParlNote in front by a new controller for each request', async () => {
  const setFocusBehavior = vi.fn()
  vi.stubGlobal('window', { CaptureController: class { setFocusBehavior = setFocusBehavior } })
  const devices = sharing('window', new Track('Application Audio'))
  await capture('meeting', () => {}, devices)
  await capture('meeting', () => {}, devices)
  const [first, second] = devices.getDisplayMedia.mock.calls.map(([options]) => (options as { controller: object }).controller)
  expect(first).not.toBe(second)
  expect(setFocusBehavior.mock.calls).toEqual([['no-focus-change'], ['no-focus-change']])
  // With fewer frames the picture starts too late, and Chrome shows the shared tab after all.
  const [options] = devices.getDisplayMedia.mock.calls[0] as [{ video: { frameRate: { max: number } } }]
  expect(options.video.frameRate.max).toBeGreaterThanOrEqual(5)
})

it('refuses the sound of the whole computer when a meeting was chosen', async () => {
  for (const [surface, track] of [
    ['window', new Track('System Audio')],
    ['window', new Track('', { deviceId: 'loopback' })],
    ['monitor', new Track('')],
  ] as const) {
    const devices = sharing(surface, track)
    const { message, instead } = await problem('meeting', devices)
    expect(message).toContain('Nothing was recorded')
    expect(instead).toContain('system')
    expect(devices.video.stop).toHaveBeenCalled()
    expect(track.stop).toHaveBeenCalled()
  }
})

it('knows what is shared from the label or the device, and otherwise says that it does not', async () => {
  const contents = async (source: Shared, surface: string, track: Track) =>
    (await capture(source, () => {}, sharing(surface, track))).contents
  expect(await contents('meeting', 'window', new Track('Audio'))).toBe('unknown')
  expect(await contents('meeting', 'window', new Track('', { deviceId: 'applicationLoopback:41' }))).toBe('application')
  expect(await contents('meeting', 'browser', new Track('Tab audio'))).toBe('tab')
  expect(await contents('system', 'browser', new Track('Tab audio'))).toBe('tab')
})

it('releases everything when the shared audio is missing, dead or not from a tab', async () => {
  const missing = sharing('window')
  expect((await problem('meeting', missing)).message).toContain('No audio was shared')
  expect(missing.video.stop).toHaveBeenCalled()

  const dead = new Track('System Audio')
  dead.readyState = 'ended'
  const denied = sharing('monitor', dead)
  expect((await problem('system', denied)).message).toContain('could not be shared')
  expect(denied.video.stop).toHaveBeenCalled()

  const other = sharing('window', new Track('Application Audio'))
  expect((await problem('tab', other)).message).toContain('not a browser tab')
  expect(other.audio!.stop).toHaveBeenCalled()
})

it('tells a canceled picker from a blocked, failed or unsupported one', async () => {
  const canceled = await problem('meeting', failing('NotAllowedError', 'Permission denied by user'))
  expect(canceled).toMatchObject({ cancelled: true, message: 'Sharing was canceled. Nothing is being recorded.' })
  const cases = [
    [failing('NotAllowedError', 'Permission denied by system'), 'Screen & System Audio Recording'],
    [failing('NotAllowedError', 'Something new'), 'canceled or blocked'],
    [failing('InvalidStateError'), 'another click'],
    [failing('NotReadableError'), 'could not start sharing'],
    [failing('AbortError'), 'could not start sharing'],
    [failing('NotSupportedError'), 'can’t share audio'],
    [{}, 'can’t share audio'],
    [undefined, 'can’t share audio'],
  ] as const
  for (const [devices, text] of cases) {
    const { cancelled, message } = await problem('meeting', devices)
    expect(cancelled).toBe(false)
    expect(message).toContain(text)
  }
  vi.stubGlobal('navigator', { userAgent: 'Macintosh' })
  expect((await problem('meeting', failing('NotAllowedError', 'Permission denied by user'))).message).toContain('System Settings')
})

it('reports an ending from outside once and releases every track', async () => {
  for (const which of ['audio', 'video'] as const) {
    const devices = sharing('window', new Track('Application Audio'))
    const lost = vi.fn()
    await capture('meeting', lost, devices)
    devices[which]!.end()
    devices.video.end()
    devices.audio!.end()
    expect(lost).toHaveBeenCalledTimes(1)
    expect(devices.audio!.stop).toHaveBeenCalled()
    expect(devices.video.stop).toHaveBeenCalled()
  }
})

it('stops both tracks without reporting a loss', async () => {
  const devices = sharing('window', new Track('Application Audio'))
  const lost = vi.fn()
  const { stop } = await capture('meeting', lost, devices)
  stop()
  expect(devices.audio!.stop).toHaveBeenCalled()
  expect(devices.video.stop).toHaveBeenCalled()
  // Its listeners are gone too.
  devices.audio!.end()
  expect(lost).not.toHaveBeenCalled()
})

it('stops what the picker returns after the page was left', async () => {
  const devices = sharing('window', new Track('Application Audio'))
  let answer = () => {}
  const picker = new Promise<void>(resolve => { answer = resolve })
  vi.stubGlobal('navigator', { userAgent: '', mediaDevices: {
    getDisplayMedia: () => picker.then(() => devices.getDisplayMedia({})),
  } })
  const audio = useCapture()
  const sharingStarted = audio.share('meeting')
  leave.page()
  answer()
  await expect(sharingStarted).rejects.toMatchObject({ cancelled: true })
  expect(devices.video.readyState).toBe('ended')
  expect(devices.audio!.readyState).toBe('ended')
  expect(audio.holds('meeting')).toBe(false)
})
