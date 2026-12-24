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
  processLocally?: boolean
  onstart: () => void
  onend: () => void
  onerror: (event: { error: string }) => void
  onresult: (event: { results: Results; resultIndex: number }) => void
  start(): void
  stop(): void
  abort(): void
}
interface RecognitionClass {
  new (): Recognition
  available?(options: PackOptions): Promise<Pack>
  install?(options: PackOptions): Promise<boolean>
}

export function browserRecognition() {
  const api = window as Window & {
    SpeechRecognition?: RecognitionClass
    webkitSpeechRecognition?: RecognitionClass
  }
  return api.SpeechRecognition ?? api.webkitSpeechRecognition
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
  constructor(readonly quality: Quality) {
    super(quality === 'command'
      ? 'Only basic on-device recognition is available. Set up the French pack for short phrases. A download may be required.'
      : 'Set up the French language pack to use on-device recognition. This may require a download.')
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
  'language-not-supported': 'This language is unavailable for the selected recognition mode. Try the other French locale or recognition mode, or type the transcript.',
  'aborted': 'Recognition was interrupted. Continue when you’re ready.',
}

export async function prepareSpeech(lang: string, mode: Processing, events: Events, API = browserRecognition()) {
  if (!API) throw new SpeechProblem('Speech recognition is unavailable. Try desktop Chrome or add text manually.')
  const mic = new API()
  mic.lang = lang
  mic.continuous = true
  mic.interimResults = true
  let quality: Quality = 'dictation'

  if (mode === 'local') {
    const unsupported = 'On-device recognition is unavailable. Add text manually or select Browser service.'
    if (!('processLocally' in mic) || !API.available) throw new SpeechProblem(unsupported)
    let status = await API.available(options(lang, quality))
    // Some Chrome builds offer only the short-phrase pack for French.
    if (status === 'unavailable') {
      quality = 'command'
      status = await API.available(options(lang, quality))
    }
    if (status === 'downloadable' && API.install) {
      throw new PackNeeded(quality)
    }
    if (status === 'downloading') throw new SpeechProblem('The language pack is downloading. Try again shortly.')
    if (status !== 'available') throw new SpeechProblem(unsupported)
    mic.processLocally = true
    if (!mic.processLocally) throw new SpeechProblem(unsupported)
  }

  // Each start has its own result indices. Never deduplicate by text.
  const emitted = new Set<number>()
  mic.onstart = events.started
  mic.onend = events.ended
  mic.onerror = ({ error }) => events.error(errors[error] ?? 'Speech recognition stopped unexpectedly. Please retry.', error)
  mic.onresult = ({ results, resultIndex }) => {
    for (let i = resultIndex; i < results.length; i++) {
      if (!results[i].isFinal || emitted.has(i)) continue
      emitted.add(i)
      const text = results[i][0].transcript
      if (text.trim()) events.final(text)
    }
    // The browser may revise or remove any part of the interim tail.
    const pending = []
    for (let i = results.length - 1; i >= 0 && !results[i].isFinal; i--) {
      pending.unshift(results[i][0].transcript.trim())
    }
    events.interim(pending.join(' '))
  }
  return {
    basic: quality === 'command',
    start: () => mic.start(),
    stop: () => mic.stop(),
    abort: () => mic.abort(),
  }
}
