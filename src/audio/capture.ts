// Where speech comes from. All but the microphone are shared through the browser's own picker.
export const sources = ['microphone', 'meeting', 'tab', 'system'] as const
export type Source = typeof sources[number]
export type Shared = Exclude<Source, 'microphone'>

// What the shared track carries, as far as the browser says.
export type Contents = 'application' | 'tab' | 'system' | 'unknown'

export type Capture = {
  source: Shared
  track: MediaStreamTrack
  contents: Contents
  // When sound or words last arrived, or 0. A silence after that is only a pause.
  heard: number
  stop(): void
}

// A problem worded for the teacher, with the sources that could work instead.
export class CaptureProblem extends Error {
  constructor(message: string, readonly instead: Source[] = [], readonly cancelled = false) { super(message) }
}

// Newer than TypeScript's own list. Browsers ignore the names they don't know.
type Options = DisplayMediaStreamOptions & {
  windowAudio: 'window' | 'system' | 'exclude'
  systemAudio: 'include' | 'exclude'
  monitorTypeSurfaces?: 'exclude'
  selfBrowserSurface: 'exclude'
  surfaceSwitching: 'exclude'
  audioSelection: 'preferred'
  controller?: object
}
type Picker = { getDisplayMedia?(options: Options): Promise<MediaStream> }

const wanted = {
  meeting: { displaySurface: 'window', windowAudio: 'window', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude' },
  tab: { displaySurface: 'browser', windowAudio: 'exclude', systemAudio: 'exclude', monitorTypeSurfaces: 'exclude' },
  system: { displaySurface: 'monitor', windowAudio: 'system', systemAudio: 'include' },
} as const

function options(source: Shared): Options {
  const { displaySurface, ...limits } = wanted[source]
  return {
    // A picture must be requested, and ending it would hide that the window was closed.
    // It is never shown or read, so ask for little of it. Below five frames a second the picture
    // starts so late that Chrome no longer stays here, and hides this tab behind the shared one.
    video: { displaySurface, width: { max: 320 }, height: { max: 180 }, frameRate: { max: 5 } },
    // Meeting apps have already cleaned the voice. A second pass can turn it down to nothing.
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    ...limits,
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'exclude',
    // Without this, Chrome leaves the audio of windows and screens turned off.
    audioSelection: 'preferred',
    ...stayHere(),
  }
}

// Chrome brings the shared window to the front unless it is told not to.
function stayHere() {
  const { CaptureController } = window as Window & {
    CaptureController?: new () => { setFocusBehavior?(behavior: string): void }
  }
  if (!CaptureController) return {}
  const controller = new CaptureController()
  controller.setFocusBehavior?.('no-focus-change')
  return { controller }
}

const onMac = () => /Mac/.test(navigator.userAgent)
const permission = 'allow Chrome under System Settings, Privacy & Security, Screen & System Audio Recording. Then restart it.'

function refused(error: unknown) {
  const { name = '', message = '' } = error instanceof Error ? error : {}
  if (name === 'NotAllowedError') {
    // Canceling and being blocked differ only in Chrome's own text.
    if (/by system/i.test(message)) return new CaptureProblem('Chrome isn’t allowed to share this. On a Mac, ' + permission)
    if (/by user/i.test(message)) {
      return new CaptureProblem('Sharing was canceled. Nothing is being recorded.'
        + (onMac() ? ' If no windows were listed, ' + permission : ''), [], true)
    }
    return new CaptureProblem('Sharing was canceled or blocked. Try again, or check whether this browser is allowed to share.')
  }
  if (name === 'InvalidStateError') return new CaptureProblem('The browser needs another click. Select the recording button again to choose what to share.')
  if (name === 'NotReadableError' || name === 'AbortError') {
    return new CaptureProblem('The browser could not start sharing. Close other apps that record the screen and try again.')
  }
  return new CaptureProblem('This browser can’t share audio this way. Use current Chrome on macOS or Windows, or choose another source.', ['microphone'])
}

// Chrome names the kind of sound only in the label and the device ID. No standard
// defines either, so anything else counts as unknown.
function contentsOf(track: MediaStreamTrack, surface?: string): Contents {
  const id = track.getSettings().deviceId ?? ''
  if (track.label === 'Application Audio' || id.startsWith('applicationLoopback:')) return 'application'
  if (track.label === 'System Audio' || id.startsWith('loopback') || surface === 'monitor') return 'system'
  return surface === 'browser' ? 'tab' : 'unknown'
}

const silent = {
  meeting: new CaptureProblem('No audio was shared. Try again, choose the meeting window and turn on audio in Chrome’s dialog. '
    + 'Without that option, this window’s sound can’t be shared.', ['tab', 'system']),
  tab: new CaptureProblem('No audio was shared. Try again, choose the tab and leave its audio turned on in Chrome’s dialog.', ['system']),
  system: new CaptureProblem('No audio was shared. Try again, choose a screen and turn on system audio in Chrome’s dialog.', ['tab']),
}

// Throws when there is no sound, or more of it than the teacher chose.
function check(source: Shared, track: MediaStreamTrack | undefined, surface?: string) {
  if (!track) throw silent[source]
  // macOS can refuse the sound alone. The track then arrives already ended.
  if (track.readyState !== 'live') {
    throw new CaptureProblem('The computer’s sound could not be shared. ' + (onMac() ? 'On a Mac, ' + permission : 'Try again.'))
  }
  const contents = contentsOf(track, surface)
  if (source === 'tab' && surface && surface !== 'browser') {
    throw new CaptureProblem('That was not a browser tab. Nothing was recorded. Choose a tab, or another source.', ['meeting', 'system'])
  }
  if (source === 'meeting' && contents === 'system') {
    throw new CaptureProblem('Here Chrome can only share the sound of the whole computer, not of the meeting alone. Nothing was recorded.',
      ['tab', 'system'])
  }
  return { track, contents }
}

// Opens the browser's picker, so call it only after a click. lost() reports that sharing
// ended from outside: Stop sharing, a closed window or tab, or a removed device.
export async function capture(
  source: Shared, lost: () => void, devices: Picker | undefined = navigator.mediaDevices as Picker | undefined,
): Promise<Capture> {
  if (!devices?.getDisplayMedia) throw refused(undefined)
  let stream: MediaStream
  try {
    stream = await devices.getDisplayMedia(options(source))
  } catch (error) {
    throw refused(error)
  }
  const listening = new AbortController()
  // Chrome shows its sharing bar until every track has stopped, the picture included.
  const stop = () => {
    listening.abort()
    for (const track of stream.getTracks()) track.stop()
  }
  try {
    const audio = check(source, stream.getAudioTracks()[0], stream.getVideoTracks()[0]?.getSettings().displaySurface)
    for (const each of stream.getTracks()) {
      each.addEventListener('ended', () => { stop(); lost() }, { signal: listening.signal })
    }
    return { source, ...audio, heard: 0, stop }
  } catch (error) {
    stop()
    throw error
  }
}
