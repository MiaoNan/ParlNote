import { useEffect, useRef, useState } from 'react'
import { installPack, PackNeeded, prepareSpeech, SpeechProblem, type Processing, type Quality } from './speech'

type Phase = 'Ready' | 'Starting' | 'Listening' | 'Stopping' | 'Stopped' | 'Interrupted' | 'Installing' | 'Recognition unavailable'
type Run = Awaited<ReturnType<typeof prepareSpeech>>

export type SpeechSettings = { language: string; mode: Processing; unavailable?: boolean }

export function useSpeech(
  onFinal: (text: string) => void, onStop: () => void, settings: SpeechSettings, recordedMs: number, initialWarning: string,
) {
  const [language, setLanguage] = useState(settings.language)
  const [mode, setMode] = useState(settings.mode)
  const [phase, setPhase] = useState<Phase>(settings.unavailable ? 'Recognition unavailable' : 'Ready')
  const [message, setMessage] = useState('')
  const [warning, setWarning] = useState(initialWarning)
  const [needsPack, setNeedsPack] = useState<Quality | null>(null)
  const [interim, setInterim] = useState('')
  const [elapsed, setElapsed] = useState(recordedMs)
  const [basic, setBasic] = useState(false)
  const total = useRef(recordedMs)
  const since = useRef<number | null>(null)
  const heard = useRef(false)
  const failure = useRef<string | null>(null)
  const active = useRef<Run | null>(null)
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
      if (stopping.current) warn('Recognition did not finish in time.')
      finish()
      run?.abort()
    }, 4000)
  }

  function finish(error = failure.current) {
    generation.current++
    failure.current = null
    window.clearTimeout(timeout.current)
    active.current = null
    freezeTimer()
    setInterim('')
    setBasic(false)
    // Review replaces the text field, so an accent still being composed never ends.
    if (stopping.current) onStop()
    setPhase(stopping.current ? 'Stopped' : 'Interrupted')
    setMessage(error ?? (stopping.current ? '' : 'Recognition ended. Continue when you’re ready.'))
    stopping.current = false
  }

  function resetNotice() {
    setMessage('')
    setNeedsPack(null)
    setPhase('Ready')
  }

  async function start(setup = false) {
    const id = ++generation.current
    const current = () => generation.current === id
    resetNotice()
    heard.current = false
    setPhase(setup ? 'Installing' : 'Starting')
    try {
      if (setup && needsPack) {
        await installPack(language, needsPack)
        if (!current()) return
        setPhase('Starting')
      }
      const run = await prepareSpeech(language, mode, {
        started() {
          if (!current() || stopping.current) return
          since.current = performance.now()
          heard.current = true
          setWarning('')
          setPhase('Listening')
        },
        ended: () => { if (current()) finish() },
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
        final: text => { if (current()) onFinal(text) },
        interim: text => { if (current()) setInterim(text) },
      })
      if (!current()) return
      active.current = run
      setBasic(run.basic)
      run.start()
    } catch (err) {
      if (!current()) return
      const denied = err instanceof DOMException && err.name === 'NotAllowedError'
      finish(denied ? 'Access denied. Check microphone and language permissions.' :
        err instanceof SpeechProblem ? err.message : 'Speech recognition could not start. Retry or type the transcript.')
      setPhase('Recognition unavailable')
      setNeedsPack(err instanceof PackNeeded ? err.quality : setup ? needsPack : null)
    }
  }

  function stop() {
    stopping.current = true
    freezeTimer()
    const run = active.current
    if (!run) return finish()
    setPhase('Stopping')
    // Let stop() deliver pending finals before invalidating the run.
    limitWait()
    try { run.stop() } catch { warn('Recognition stopped early.'); finish(); run.abort() }
  }

  return {
    language, mode, phase, message, warning, interim, elapsed, recorded, needsPack, basic, start, stop,
    dismissWarning: () => setWarning(''),
    chooseMode(next: Processing) { setMode(next); resetNotice() },
    chooseLanguage(next: string) { setLanguage(next); resetNotice() },
    busy: ['Starting', 'Stopping', 'Installing'].includes(phase),
  }
}
