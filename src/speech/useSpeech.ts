import { useEffect, useRef, useState } from 'react'
import { acceptsTrack, installPack, PackNeeded, prepareSpeech, SpeechProblem, type Processing, type Quality } from './speech'
import { CaptureProblem, type Capture, type Source } from '../audio/capture'
import type { SharedAudio } from '../audio/useCapture'

type Phase = 'Ready' | 'Selecting audio' | 'Starting' | 'Listening' | 'Stopping' | 'Stopped' | 'Interrupted' | 'Installing' | 'Recognition unavailable'
type Run = Awaited<ReturnType<typeof prepareSpeech>>

export type SpeechSettings = { language: string; mode: Processing; source: Source; unavailable?: boolean }

const disconnected = 'Audio sharing ended. Select the recording button to choose the audio again.'

export function useSpeech(
  onFinal: (text: string) => void, onStop: () => void, settings: SpeechSettings, recordedMs: number, initialWarning: string,
  audio: SharedAudio,
) {
  const [language, setLanguage] = useState(settings.language)
  const [mode, setMode] = useState(settings.mode)
  const [source, setSource] = useState(settings.source)
  const [canResume, setCanResume] = useState(recordedMs > 0)
  const [phase, setPhase] = useState<Phase>(settings.unavailable ? 'Recognition unavailable' : 'Ready')
  const [message, setMessage] = useState('')
  const [problem, setProblem] = useState<CaptureProblem | null>(null)
  const [warning, setWarning] = useState(initialWarning)
  const [interim, setInterim] = useState('')
  const [elapsed, setElapsed] = useState(recordedMs)
  const [showSourceHint, setShowSourceHint] = useState(false)
  const total = useRef(recordedMs)
  const since = useRef<number | null>(null)
  const heard = useRef(false)
  const failure = useRef<string | null>(null)
  const active = useRef<Run | null>(null)
  const shared = useRef<Capture | null>(null)
  // What to do once the current run has delivered its last words.
  const next = useRef<(() => void) | null>(null)
  const stopping = useRef(false)
  const generation = useRef(0)
  const timeout = useRef<number | undefined>(undefined)

  useEffect(() => () => {
    generation.current++
    window.clearTimeout(timeout.current)
    active.current?.abort()
  }, [])

  function recorded() {
    return total.current + (since.current === null ? 0 : performance.now() - since.current)
  }

  useEffect(() => {
    if (phase !== 'Listening') return
    const timer = window.setInterval(() => {
      if (since.current !== null) {
        setElapsed(Math.floor(recorded() / 1000) * 1000)
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [phase])

  function freezeTimer() {
    if (since.current === null) return
    total.current += performance.now() - since.current
    since.current = null
    setElapsed(total.current)
  }

  function warn(reason: string) {
    if (heard.current) setWarning(reason + ' The last phrase may be incomplete. Check the end of the transcript.')
  }

  // The browser may never report the end. Don't wait for it forever.
  function limitWait() {
    const run = active.current
    window.clearTimeout(timeout.current)
    timeout.current = window.setTimeout(() => {
      run?.keepGuess()
      if (stopping.current || failure.current === disconnected) warn('Recognition did not finish in time.')
      finish()
      run?.abort()
    }, 4000)
  }

  function finish(error = failure.current) {
    generation.current++
    failure.current = null
    window.clearTimeout(timeout.current)
    active.current = null
    // Sharing may go on, but nothing is heard until recording resumes.
    if (shared.current) shared.current.track.enabled = false
    shared.current = null
    freezeTimer()
    setInterim('')
    // Flush final phrases held during text composition before leaving this page.
    if (stopping.current) onStop()
    setPhase(stopping.current ? 'Stopped' : 'Interrupted')
    setMessage(error ?? (stopping.current ? '' : 'Recognition ended. Continue when you’re ready.'))
    stopping.current = false
  }

  // The page must see that recording stopped before anything else starts.
  useEffect(() => {
    if (phase !== 'Stopped') return
    const then = next.current
    next.current = null
    then?.()
  }, [phase])

  // Up to Chrome 160, recognition doesn't notice that its audio has ended.
  useEffect(() => {
    if (audio.capture || !shared.current || !active.current || stopping.current) return
    failure.current = disconnected
    freezeTimer()
    setPhase('Stopping')
    limitWait()
    active.current.stop()
  }, [audio.capture])

  // Words prove that sound arrives, however quiet it is.
  function noteSound(text: string) {
    if (shared.current && text.trim()) shared.current.heard = performance.now()
  }

  function resetNotice() {
    setMessage('')
    setProblem(null)
    setPhase('Ready')
  }

  async function start(setup?: Quality): Promise<void> {
    const id = ++generation.current
    const current = () => generation.current === id
    const kept = source !== 'microphone' && audio.holds(source)
    resetNotice()
    heard.current = false
    setShowSourceHint(false)
    setPhase(setup ? 'Installing' : 'Starting')
    try {
      if (setup) {
        await installPack(language, setup)
        if (!current()) return
        setPhase('Starting')
      }
      const run = await prepareSpeech(language, mode, {
        started() {
          if (!current() || stopping.current) return
          since.current = performance.now()
          setCanResume(true)
          heard.current = true
          setWarning('')
          setPhase('Listening')
        },
        ended() {
          if (current()) finish(shared.current?.track.readyState === 'ended' && !stopping.current ? disconnected : undefined)
        },
        error(message, code) {
          if (!current()) return
          failure.current = message
          setMessage(message)
          if (stopping.current) {
            if (code !== 'no-speech') warn('Recognition stopped early.')
            return
          }
          // A last final and the end can still follow.
          freezeTimer()
          setPhase('Stopping')
          limitWait()
        },
        final(text) {
          if (!current()) return
          noteSound(text)
          onFinal(text)
        },
        interim(text) {
          if (!current()) return
          noteSound(text)
          setInterim(text)
        },
      })
      if (!current()) return
      if (source === 'microphone') {
        active.current = run
        run.start()
        return
      }
      if (!acceptsTrack()) {
        throw new CaptureProblem('This browser can’t transcribe shared audio. Use current Chrome on macOS or Windows, or choose Microphone.', ['microphone'])
      }
      // The picker answers a click. It must not open because the shared window has closed meanwhile.
      if (kept && !audio.holds(source)) throw new CaptureProblem(disconnected)
      if (!kept) setPhase('Selecting audio')
      const capture = await audio.share(source)
      if (!current()) return
      active.current = run
      shared.current = capture
      capture.track.enabled = true
      setPhase('Starting')
      try {
        run.start(capture.track)
      } catch {
        audio.release()
        throw new CaptureProblem('The shared audio could not be read. Check that the meeting is playing sound and choose it again.')
      }
    } catch (err) {
      if (!current()) return
      if (err instanceof CaptureProblem) {
        active.current = null
        shared.current = null
        resetNotice()
        setProblem(err)
        return
      }
      // Install once per click, then recheck availability before opening the audio source.
      if (err instanceof PackNeeded && !setup) return start(err.quality)
      const denied = err instanceof DOMException && err.name === 'NotAllowedError'
      finish(denied ? 'Access denied. Check microphone and language permissions.' :
        err instanceof SpeechProblem ? err.message : 'Speech recognition could not start. Retry or type the transcript.')
      setPhase('Recognition unavailable')
    }
  }

  function stop() {
    if (stopping.current) return
    stopping.current = true
    freezeTimer()
    const run = active.current
    if (!run) return finish()
    setPhase('Stopping')
    // Let stop() deliver pending finals before invalidating the run.
    limitWait()
    try { run.stop() } catch { warn('Recognition stopped early.'); finish(); run.abort() }
  }

  function chooseSource(to: Source) {
    if (to !== source) {
      setShowSourceHint(to !== 'microphone')
      setCanResume(false)
      audio.release()
    }
    setSource(to)
    resetNotice()
  }

  // Cancels a start. Waits for the last words if a recording is running.
  function afterStop(action: () => void) {
    if (!active.current && phase !== 'Starting' && phase !== 'Installing') return action()
    next.current = action
    stop()
  }

  return {
    interruptedAfterStart: phase === 'Interrupted' && heard.current,
    canResume: canResume && (source === 'microphone' || audio.holds(source)),
    phaseLabel: phase === 'Stopping' ? 'Pausing' : phase === 'Stopped' ? 'Paused' : phase,
    language, mode, source, phase, message, problem, warning, interim, elapsed, recorded, showSourceHint, start, stop,
    dismissWarning(keepMessage = false) {
      setWarning('')
      if (keepMessage) return
      // The line under the toolbar says the same. It must not take over now.
      if (message === disconnected) audio.forget()
      setMessage('')
    },
    chooseMode(next: Processing) { setMode(next); resetNotice() },
    chooseLanguage(next: string) { setLanguage(next); resetNotice() },
    chooseSource: (to: Source) => afterStop(() => chooseSource(to)),
    stopSharing: () => afterStop(audio.release),
    shareAgain: () => afterStop(() => {
      audio.release()
      void start()
    }),
    busy: ['Selecting audio', 'Starting', 'Stopping', 'Installing'].includes(phase),
  }
}
