import { useEffect, useRef, useState } from 'react'
import { installPack, PackNeeded, prepareSpeech, type Processing, type Quality } from './speech'

type Phase = 'Ready' | 'Starting' | 'Listening' | 'Stopping' | 'Stopped' | 'Interrupted' | 'Installing'
type Run = Awaited<ReturnType<typeof prepareSpeech>>

export type SpeechSettings = { language: string; mode: Processing }

export function useSpeech(
  onFinal: (text: string) => void, onStop: () => void, settings: SpeechSettings, recordedMs: number,
) {
  const [language, setLanguage] = useState(settings.language)
  const [mode, setMode] = useState(settings.mode)
  const [phase, setPhase] = useState<Phase>('Ready')
  const [message, setMessage] = useState('')
  const [needsPack, setNeedsPack] = useState<Quality | null>(null)
  const [interim, setInterim] = useState('')
  const [elapsed, setElapsed] = useState(recordedMs)
  const [basic, setBasic] = useState(false)
  const total = useRef(recordedMs)
  const since = useRef<number | null>(null)
  const active = useRef<Run | null>(null)
  const stopping = useRef(false)
  const generation = useRef(0)
  const timeout = useRef<number | undefined>(undefined)

  useEffect(() => () => {
    generation.current++
    window.clearTimeout(timeout.current)
    active.current?.abort()
  }, [])

  useEffect(() => {
    if (phase !== 'Listening') return
    const timer = window.setInterval(() => {
      if (since.current !== null) {
        const ms = total.current + performance.now() - since.current
        setElapsed(Math.floor(ms / 1000) * 1000)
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

  function finish(error?: string) {
    generation.current++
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
          setPhase('Listening')
        },
        ended: () => { if (current()) finish() },
        error: message => { if (current()) finish(message) },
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
        err instanceof Error ? err.message : 'Unable to start recognition. Try adding text manually.')
      setPhase('Ready')
      setNeedsPack(err instanceof PackNeeded ? err.quality : null)
    }
  }

  function stop() {
    stopping.current = true
    freezeTimer()
    const run = active.current
    if (!run) return finish()
    setPhase('Stopping')
    // Let stop() deliver pending finals before invalidating the run.
    timeout.current = window.setTimeout(() => {
      finish('Recognition did not finish in time. The last phrase may be incomplete.')
      run.abort()
    }, 4000)
    try { run.stop() } catch { finish(); run.abort() }
  }

  return {
    language, mode, phase, message, interim, elapsed, needsPack, basic, start, stop,
    chooseMode(next: Processing) { setMode(next); resetNotice() },
    chooseLanguage(next: string) { setLanguage(next); resetNotice() },
    busy: ['Starting', 'Stopping', 'Installing'].includes(phase),
  }
}
