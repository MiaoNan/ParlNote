import { languageName } from './languages'
import { speechFilter } from './filter'
export type Processing = 'local' | 'browser'
type Pack = 'available' | 'downloadable' | 'downloading' | 'unavailable'
export type Quality = 'dictation' | 'command'
type PackOptions = { langs: string[]; processLocally: true; quality: Quality }
type Results = ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>

// Keep the experimental and vendor-specific API inside this adapter.
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  unspokenPunctuation?: boolean
  processLocally?: boolean
  onstart: () => void
  onend: () => void
  onerror: (event: { error: string }) => void
  onresult: (event: { results: Results; resultIndex: number }) => void
  start(track?: MediaStreamTrack): void
  stop(): void
  abort(): void
}
interface RecognitionClass {
  new (): Recognition
  available?(options: PackOptions): Promise<Pack>
  install?(options: PackOptions): Promise<boolean>
}

export function browserRecognition(from: Window = window) {
  const api = from as Window & {
    SpeechRecognition?: RecognitionClass
    webkitSpeechRecognition?: RecognitionClass
  }
  return api.SpeechRecognition ?? api.webkitSpeechRecognition
}

// A browser that doesn't know about tracks ignores the argument and opens the microphone.
// A recognizer from a removed frame can never start, so it is safe to ask:
// only a browser that reads the argument rejects its type.
export function acceptsTrack() {
  const frame = document.createElement('iframe')
  frame.hidden = true
  document.body.append(frame)
  try {
    const API = browserRecognition(frame.contentWindow!)
    if (!API) return false
    const recognizer = new API()
    frame.remove()
    recognizer.start({} as MediaStreamTrack)
    return false
  } catch (error) {
    // The error belongs to the frame, so instanceof doesn't recognize it.
    return (error as Error).name === 'TypeError'
  } finally {
    frame.remove()
  }
}

const options = (lang: string, quality: Quality): PackOptions => ({
  langs: [lang], processLocally: true, quality,
})

// A problem worded for the teacher. Anything else thrown is the browser's own text.
export class SpeechProblem extends Error {}

export async function installPack(lang: string, quality: Quality) {
  const API = browserRecognition()
  if (!API?.install || !await API.install(options(lang, quality))) {
    throw new SpeechProblem('Language pack setup failed. Retry or type the transcript.')
  }
}

export class PackNeeded extends SpeechProblem {
  constructor(readonly quality: Quality, lang: string) {
    super(`The ${languageName(lang)} language pack is not ready. Try recording again shortly.`)
  }
}

type Events = {
  started(): void
  ended(): void
  error(message: string, code: string): void
  interim(text: string): void
  final(text: string): void
}

const errors: Record<string, string> = {
  'not-allowed': 'Microphone access denied. Allow microphone access in site settings and retry.',
  'service-not-allowed': 'The selected speech service is blocked or unavailable. Try the other recognition mode or type the transcript.',
  'audio-capture': 'No microphone available. Check your input device and retry.',
  'network': 'Speech service connection lost. Check your network and retry.',
  'no-speech': 'No speech detected. Continue when you’re ready.',
  'language-not-supported': 'This language is unavailable for the selected recognition mode. Try another language or recognition mode, or type the transcript.',
  'aborted': 'Recognition was interrupted. Continue when you’re ready.',
}
const sharedErrors: Record<string, string> = {
  ...errors,
  'not-allowed': 'The browser did not accept the shared audio. Update Chrome, or choose another audio source.',
  'audio-capture': 'The shared audio could not be read. Stop sharing, then choose it again.',
}

// Silence and dropped connections end the browser service every few seconds or minutes.
const passing = ['no-speech', 'network']
const short = 5000
// The service cuts a session after five minutes and drops the words since the last phrase.
// End it earlier, right after a phrase.
const renewal = 240_000

export async function prepareSpeech(lang: string, mode: Processing, events: Events, API = browserRecognition()) {
  if (!API) throw new SpeechProblem('Speech recognition is unavailable. Try desktop Chrome or add text manually.')
  const mic = new API()
  mic.lang = lang
  const filter = speechFilter(lang)
  mic.continuous = true
  mic.interimResults = true
  if ('unspokenPunctuation' in mic) mic.unspokenPunctuation = true
  let quality: Quality = 'dictation'

  if (mode === 'local') {
    const unsupported = 'On-device recognition is unavailable. Type the transcript, or choose Browser service under the laptop icon.'
    if (!('processLocally' in mic) || !API.available) throw new SpeechProblem(unsupported)
    let status = await API.available(options(lang, quality))
    // Some Chrome builds offer only the short-phrase pack for some languages.
    if (status === 'unavailable') {
      quality = 'command'
      status = await API.available(options(lang, quality))
    }
    if ((status === 'downloadable' || status === 'downloading') && API.install) {
      throw new PackNeeded(quality, lang)
    }
    if (status === 'downloading') throw new SpeechProblem('The language pack is downloading. Try again shortly.')
    if (status !== 'available') throw new SpeechProblem(unsupported)
    mic.processLocally = true
    if (!mic.processLocally) throw new SpeechProblem(unsupported)
  }

  // A shared track keeps listening through these ends, always with the same track.
  // The microphone ends at the first one, and the teacher resumes.
  let track: MediaStreamTrack | undefined
  let started = false
  let halted = false
  let failure = ''
  let began = 0
  let heard = false
  let failures = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  let guess = ''
  // Each start has its own result indices. Never deduplicate by text.
  const emitted = new Set<number>()

  function listen() {
    emitted.clear()
    failure = ''
    heard = false
    began = performance.now()
    // The microphone needs a call with no argument. Even undefined is refused as a track.
    if (track) mic.start(track)
    else mic.start()
  }

  function fail(error: string) {
    halted = true
    const messages = track ? sharedErrors : errors
    events.error(messages[error] ?? 'Speech recognition stopped unexpectedly. Please retry.', error)
  }

  function again() {
    retry = undefined
    try {
      listen()
    } catch {
      fail('audio-capture')
      events.ended()
    }
  }

  // On-device recognition can end on a guess that it never makes final.
  function keepGuess() {
    if (!track || !guess) return
    events.final(guess)
    guess = ''
    events.interim('')
  }

  mic.onstart = () => {
    if (started) return
    started = true
    events.started()
  }
  mic.onerror = ({ error }) => {
    if (track && !halted && passing.includes(error)) failure = error
    else fail(error)
  }
  mic.onend = () => {
    if (!track) return events.ended()
    keepGuess()
    if (halted || track.readyState !== 'live') return events.ended()
    const lasted = performance.now() - began
    const quick = !heard && lasted < short
    // A service that never answers says so only after half a minute.
    if (heard) failures = 0
    else if (quick || (failure === 'network' && lasted < renewal)) failures++
    if (failures > 2) {
      if (failure) fail(failure)
      return events.ended()
    }
    if (quick) retry = setTimeout(again, 1000)
    else again()
  }
  mic.onresult = ({ results, resultIndex }) => {
    let finished = false
    for (let i = resultIndex; i < results.length; i++) {
      if (!results[i].isFinal || emitted.has(i)) continue
      emitted.add(i)
      finished = true
      const text = filter(results[i][0].transcript)
      if (text) events.final(text)
    }
    // The browser may revise or remove any part of the interim tail.
    const pending = []
    for (let i = results.length - 1; i >= 0 && !results[i].isFinal; i--) {
      const text = filter(results[i][0].transcript)
      if (text) pending.unshift(text)
    }
    heard = true
    guess = pending.join(' ')
    events.interim(guess)
    if (track && !halted && mode === 'browser' && finished && performance.now() - began > renewal) mic.stop()
  }
  return {
    basic: quality === 'command',
    keepGuess,
    start(shared?: MediaStreamTrack) {
      track = shared
      listen()
    },
    stop() {
      halted = true
      if (retry === undefined) return mic.stop()
      clearTimeout(retry)
      events.ended()
    },
    abort() {
      halted = true
      clearTimeout(retry)
      mic.abort()
    },
  }
}
