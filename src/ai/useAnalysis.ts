import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { acceptSuggestion, analyzeSnapshot, dismiss, suggestions, type Analysis, type Suggestion } from '../editor/suggestions'
import type { DocumentText, Action } from '../transcript/transcript'
import { fingerprint, inputFor, supported } from './config'
import { gemini } from './gemini'
import { RequestSlot } from './request'
import { useAISettings } from './Settings'

// The workspace is keyed by session and question. Only intentional button
// actions start a request. Effects can cancel one, never initiate one.
export function useAnalysis(doc: DocumentText, prompt: string, language: string, initial: Analysis | undefined,
  ready: boolean, tracking: boolean, dispatch: (action: Action) => void) {
  const { prefs, key } = useAISettings()
  const french = supported(language)
  const enabled = ready && french
  const dialog = useRef<HTMLDialogElement>(null)
  const [analysis, save] = useState(initial)
  const [request] = useState(() => new RequestSlot())
  const [loading, setLoading] = useState(false)
  const [completed, setCompleted] = useState(0)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const input = useMemo(() => inputFor(doc.text, prompt.trim(), language, prefs), [doc.text, prompt, language, prefs])
  const id = useMemo(() => fingerprint(input), [input])
  const cached = analysis?.fingerprint === id ? analysis : undefined
  // Never retain a copy of deleted lesson text in a stale saved fingerprint.
  // An accepted recognition fix already has the matching updated fingerprint.
  const previous = useRef(input)
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = input
    if (!cached && (before.transcript !== input.transcript || before.question !== input.question)) save(undefined)
  }, [input, cached])
  const items = useMemo(() => suggestions(doc, cached), [doc, cached])
  const configured = !!key && prefs.mode !== 'Off'
  const setup = !key ? 'API key required' : 'AI assistance is off'
  const showing = open && enabled && tracking

  useLayoutEffect(() => {
    setLoading(false)
    setError('')
    return () => request.cancel()
  }, [id, key, prefs.mode, enabled, request])
  useLayoutEffect(() => {
    if (!tracking || !enabled) setOpen(false)
  }, [tracking, enabled])

  function analyze(force = false) {
    if (!enabled || loading) return
    if (!configured) return dialog.current?.showModal()
    if (!force && cached) return
    setLoading(true)
    setError('')
    void request.run(signal => gemini.analyze(input, key, signal), data => {
      save(analyzeSnapshot(input, data))
      setCompleted(count => count + 1)
      setLoading(false)
    }, message => {
      setError(message)
      setLoading(false)
    })
  }

  function toggle(begin: () => void) {
    if (!french) return
    if (showing) return setOpen(false)
    if (!cached && !configured) return dialog.current?.showModal()
    if (!tracking) begin()
    setOpen(true)
    if (!cached && !error) analyze()
  }

  function apply(item: Suggestion, value: string) {
    if (!cached || loading || !showing) return
    const result = acceptSuggestion(doc, input, cached, item, value)
    if (!result) return
    dispatch(result.action)
    save(result.analysis)
  }

  const hint = !french ? 'AI suggestions · French only for now'
    : showing ? 'Close AI suggestions' : loading ? 'Analyzing…' : error ? 'Analysis failed · Review and retry'
    : cached ? items.length ? 'AI suggestions · ' + items.length + ' pending' : 'No pending suggestions'
    : configured ? 'Analyze with Gemini' : 'AI suggestions · ' + setup
  return {
    analysis, cached, french, items, dialog, loading, completed, error, showing, toggle, hint,
    explanation: input.explanation, setup: configured ? '' : setup,
    enableTracking() {
      if (prefs.mode === 'Automatic' && key && !cached && enabled) analyze()
    },
    close: () => setOpen(false),
    regenerate: () => analyze(true),
    apply,
    dismiss: (item: Suggestion) => { if (cached) save(dismiss(cached, item)) },
  }
}
