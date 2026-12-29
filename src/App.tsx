import { Tooltips } from './editor/Tooltips'
import { SuggestionPanel } from './editor/SuggestionPanel'
import { suggestions, acceptSuggestion } from './editor/suggestions'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { BookOpenText, ChevronLeft, ChevronRight, Download, Eye, FileDiff, FilePlus, FileText, Keyboard, PenLine, Redo2, Sparkles, TextCursorInput, Undo2, X } from 'lucide-react'
import { QuestionPrompt } from './editor/QuestionPrompt'
import { Review, TranscriptField, type Place } from './editor/Editor'
import { Language, Recorder } from './speech/Recorder'
import { Export } from './export/Export'
import { examples, nextExample } from './transcript/examples'
import { correctedText, finalText, removalNotice, transcript, type DocumentText } from './transcript/transcript'
import { useSpeech } from './speech/useSpeech'
import { useCapture, type SharedAudio } from './audio/useCapture'
import { SessionRepository, type Start } from './storage/sessionRepository'
import { useSession, type Session, type SessionAction } from './session/useSession'
import { SessionBar } from './session/SessionBar'

function WordCount({ doc, language, reviewing, previewing }: {
  doc: DocumentText; language: string; reviewing: boolean; previewing: boolean
}) {
  const words = useMemo(() => new Intl.Segmenter(language, { granularity: 'word' }), [language])
  const count = useMemo(() => {
    const text = previewing ? finalText(doc) : reviewing ? correctedText(doc) : doc.text
    let total = 0
    for (const part of words.segment(text)) if (part.isWordLike) total++
    return total
  }, [doc, words, reviewing, previewing])
  return <div className="word-count" lang="en" title={previewing ? 'Final text' : 'Transcript'}>
    {count.toLocaleString('en')} {count === 1 ? 'word' : 'words'}
  </div>
}

function PageFooter() {
  const dialog = useRef<HTMLDialogElement>(null)
  const shortcuts = [
    ['Track changes', 'T'],
    ['Preview', 'P'],
    ['Show markup in preview', 'T'],
    ['Start or pause recording', 'R'],
    ['New page', 'N'],
    ['Previous / next page', '← / →'],
    ['Session history', 'H'],
    ['Focus question', 'Q'],
    ['Focus transcript', 'A'],
    ['Keyboard shortcuts', '?'],
  ]
  return <footer className="page-footer">
    <span>© {new Date().getFullYear()} ParlNote</span>
    <button aria-haspopup="dialog" aria-keyshortcuts="?" data-tip="Keyboard shortcuts" onClick={() => dialog.current?.showModal()}>
      <Keyboard size={15} />Keyboard shortcuts
    </button>
    <dialog className="shortcuts" ref={dialog} aria-labelledby="shortcut-title"
      onKeyDown={event => event.stopPropagation()}>
      <div className="flex items-center justify-between">
        <h2 id="shortcut-title">Keyboard shortcuts</h2>
        <button className="icon-btn" aria-label="Close" onClick={() => dialog.current?.close()}><X size={18} /></button>
      </div>
      <p>Press Esc to leave a text field, then use these keys.</p>
      <dl>{shortcuts.map(([action, keys]) => <div key={action}>
        <dt>{action}</dt><dd><kbd>{keys}</kbd></dd>
      </div>)}</dl>
      <h3>Reformulation</h3>
      <dl>
        <div><dt>Save reformulation</dt><dd><kbd>Enter</kbd></dd></div>
        <div><dt>Cancel reformulation</dt><dd><kbd>Esc</kbd></dd></div>
      </dl>
    </dialog>
  </footer>
}

// A tool used with the mouse leaves the caret in the text. Otherwise the next letters would be shortcuts.
function keepCaret(event: React.MouseEvent) {
  const text = document.activeElement
  if (!(text instanceof HTMLElement) || !text.matches('.manuscript')) return
  event.preventDefault()
  // An accent or a word that is still being composed ends only when the focus goes.
  text.blur()
  text.focus({ preventScroll: true })
}

function ModeToggle({ label, shortcut, active, hint, toggle, disabled, icon }: {
  label: string
  shortcut: string
  active: boolean
  hint: string
  toggle: (event: React.MouseEvent) => void
  disabled?: boolean
  icon?: React.ReactNode
}) {
  return <button type="button" className={`mode-toggle mode-${shortcut}`} role="switch" aria-checked={active}
    aria-label={label} aria-keyshortcuts={shortcut} data-tip={hint} disabled={disabled} onMouseDown={keepCaret} onClick={toggle}>
    <span className={icon ? 'sr-only' : undefined}>{label}</span>
    {icon ?? <span className="mode-state" aria-hidden="true" />}
  </button>
}

export default function App() {
  const [repository] = useState(() => new SessionRepository())
  const [start, setStart] = useState<Start & { key: string }>()
  const replace = (next: Start) => setStart({ ...next, key: crypto.randomUUID() })
  useEffect(() => {
    let mounted = true
    void repository.start().then(result => { if (mounted) replace(result) })
    return () => { mounted = false }
  }, [repository])
  // No editable workspace or autosave exists until recovery has finished.
  if (!start) return <div className="frame py-6">Opening ParlNote…</div>
  return <Lesson key={start.key} initial={start} repository={repository} replace={replace} />
}

function Lesson({ initial, repository, replace }: {
  initial: Start; repository: SessionRepository; replace: (next: Start) => void
}) {
  const session = useSession(repository, initial, replace)
  // Shared audio outlasts a question, but never the session.
  const audio = useCapture()
  return <Workspace key={session.index} session={session} audio={audio} />
}

type Departure = 'preview' | 'print' | 'new' | -1 | 1 | SessionAction

function Workspace({ session, audio }: { session: Session; audio: SharedAudio }) {
  const { questions, index, settings, missed, move, writer, title } = session
  const initial = questions[index]
  const [current, dispatch] = useReducer(transcript, {
    ...initial.history, prompt: initial.prompt ?? '', example: initial.example,
  })
  const { doc, past, future, example = false } = current
  const [promptCollapsed, setPromptCollapsed] = useState(initial.promptCollapsed ?? false)
  const [foldOffset, setFoldOffset] = useState(0)
  const pageScroll = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (pageScroll.current === null) return
    window.scrollTo({ top: pageScroll.current, behavior: 'instant' })
    pageScroll.current = null
  }, [example, promptCollapsed])
  const [draft, setDraft] = useState<string | null>(null)
  const prompt = draft ?? current.prompt ?? ''
  // The question of an example keeps its room after the first edit, so the text below stays in place.
  const sample = example || examples.some(item => item.prompt === current.prompt)
  const promptChanged = draft !== null && draft.trim() !== (current.prompt ?? '')

  function finishPrompt() {
    if (draft !== null) dispatch({ type: 'prompt', text: draft.trim() })
    setDraft(null)
  }

  function travel(type: 'undo' | 'redo') {
    if (type === 'redo' && promptChanged) return
    finishPrompt()
    dispatch({ type })
    if (!hasText && !promptChanged && tracked.current && (type === 'undo' ? past : future).at(-1)?.doc.text.trim()) setReview(true)
  }

  // Every question draws the page anew. The arrow that turned it keeps the focus.
  const [arrow] = useState(() => document.activeElement?.closest('.pages button')?.getAttribute('aria-label'))
  useLayoutEffect(() => {
    if (arrow) document.querySelector<HTMLElement>(`.pages [aria-label="${arrow}"]`)?.focus()
  }, [])

  const [arrival, setArrival] = useState(missed)
  const [view, setView] = useState(initial.view)
  const [review, setReview] = useState(initial.review)
  const [previewing, setPreviewing] = useState(initial.previewing)
  // A question with no duration was never started.
  const origin = useRef<number | null>(initial.duration && !initial.previewing ? performance.now() : null)
  const duration = useRef(initial.duration)
  const pending = useRef<{ id: string; originalTranscript: string; timestampMs: number }[] | null>(null)
  const transition = useRef<Departure | null>(null)
  const place = useRef<Place | null>(null)
  // The caret was in the text when a click opened the preview.
  const wrote = useRef(false)
  // Track changes was on when the text went away. Undo and Redo bring back both.
  const tracked = useRef(false)
  const shown = useRef('')
  // The text field is open for dictation, not because the teacher chose Fix transcript.
  const dictated = useRef(false)
  const [pageHint, setPageHint] = useState(0)
  const hasText = !!doc.text.trim()
  const hasPageContent = hasText || !!prompt.trim()
  const hasSessionContent = hasPageContent || questions.some((q, i) =>
    i !== index && (q.history.doc.text.trim() || q.prompt?.trim()))

  function elapsed() {
    return duration.current + (origin.current === null ? 0 : performance.now() - origin.current)
  }

  function composing(active: boolean) {
    if (active) pending.current = []
    else {
      for (const result of pending.current ?? []) dispatch({ type: 'speech', result })
      pending.current = null
    }
  }

  const mic = useSpeech(text => {
    origin.current ??= performance.now()
    const result = { id: crypto.randomUUID(), originalTranscript: text, timestampMs: elapsed() }
    if (pending.current) pending.current.push(result)
    // Draw it before the next key: the field sends its whole text, so a phrase
    // that it does not show yet would count as deleted.
    else flushSync(() => dispatch({ type: 'speech', result }))
  }, () => composing(false), settings, initial.recorded, initial.warning, audio)
  // In the place of the hint, so that neither the switches nor the text move.
  const status = [mic.message, removalNotice(current)].filter(Boolean).join(' ')
  const listening = mic.phase === 'Listening'
  const interrupted = mic.phase === 'Interrupted'
  const recording = listening || mic.busy
  const tracking = review && !recording
  const canTrack = !previewing && !recording && hasText
  const reviewing = (tracking || previewing) && hasPageContent

  const assistant = useRef<HTMLButtonElement>(null)
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  const [dismissed, setDismissed] = useState<string[]>([])
  const showingSuggestions = suggestionsOpen && canTrack && tracking
  const items = useMemo(() => showingSuggestions
    ? suggestions(doc).filter(item => !dismissed.includes(item.id)) : [], [showingSuggestions, doc, dismissed])
  useEffect(() => {
    if (!showingSuggestions) setSuggestionsOpen(false)
    if (!hasText) setDismissed([])
  }, [showingSuggestions, hasText])

  function snapshot(leaving = false) {
    return {
      id: initial.id, prompt, promptCollapsed, history: current, view, previewing, example,
      review: review || (hasText && leaving && dictated.current),
      duration: elapsed(), recorded: mic.recorded(), warning: mic.warning,
    }
  }

  // The question in the array is the one we arrived with. Always overlay
  // the live reducer's document, even when the teacher never changes pages.
  function stage(leaving = false, immediate = false) {
    const next = questions.slice()
    next[index] = snapshot(leaving)
    writer.stage(next, index, title, mic, immediate)
  }

  // During silence, checkpoint the timer without saving on every tick.
  const clock = listening ? Math.floor(mic.elapsed / 5000) : mic.elapsed
  const lastPreview = useRef(previewing)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    if (mounted.current) stage(false, previewing && !lastPreview.current)
    lastPreview.current = previewing
  }, [doc, prompt, promptCollapsed, review, previewing, view, example, title, mic.language, mic.mode, mic.source, mic.warning, clock, listening])

  const flush = useEffectEvent(() => {
    if (listening) stage()
    void writer.flush()
  })
  // The example is for practice, so it is no loss.
  const unsaved = useEffectEvent(() => (writer.failed || writer.repository.offline)
    && ((hasPageContent && !example) || writer.repository.hasOthers(writer.session.id)
      || questions.some((q, i) => i !== index && !q.example && (q.history.doc.text.trim() || q.prompt?.trim()))))
  useLayoutEffect(() => {
    mounted.current = true
    const hidden = () => { if (document.hidden) flush() }
    const commitDraft = () => {
      window.dispatchEvent(new Event('savedraft'))
      flush()
    }
    // A save that starts on pagehide may be too late to finish.
    const leaving = (event: BeforeUnloadEvent) => {
      commitDraft()
      if (unsaved()) event.preventDefault()
    }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', commitDraft)
    window.addEventListener('beforeunload', leaving)
    window.addEventListener('beforeprint', commitDraft)
    return () => {
      mounted.current = false
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', commitDraft)
      window.removeEventListener('beforeunload', leaving)
      window.removeEventListener('beforeprint', commitDraft)
    }
  }, [writer])

  function exitPreview() {
    if (!previewing) return
    if (duration.current) origin.current = performance.now()
    setPreviewing(false)
    setView('Corrections')
  }

  function beginReview() {
    dispatch({ type: 'dismiss' })
    setReview(true)
    setView('Corrections')
  }

  function leave(action: Departure) {
    if (recording || (interrupted && action !== 'print')) {
      // Wait for any final result from stop() before snapshotting this question.
      // After an interruption there is none, but stop() clears it and opens review.
      transition.current = action
      shown.current = mic.warning
      mic.stop()
    } else if (typeof action === 'object') {
      if (transition.current && dictated.current && hasText) stage(true)
      void session.change(action)
    } else if (action === 'print') {
      void writer.flush()
      // Export's flushSync renders nothing if the dialog opens from inside an effect.
      if (hasSessionContent) window.setTimeout(() => window.print())
    } else if (action === 'preview') {
      if (!hasPageContent) return
      duration.current = elapsed()
      origin.current = null
      dispatch({ type: 'dismiss' })
      setPreviewing(true)
      // Preview stops dictation, so Edit opens review as Pause does.
      if (dictated.current) setReview(true)
      setView('Corrections')
    } else {
      // The teacher left before a new warning could appear here.
      const warning = transition.current !== null && mic.warning !== shown.current ? `Question ${index + 1}: ${mic.warning}` : ''
      move(action, {
        ...snapshot(true), history: transcript(current, { type: 'dismiss' }),
      }, { language: mic.language, mode: mic.mode, source: mic.source, unavailable: mic.phase === 'Recognition unavailable' }, warning)
    }
  }

  useEffect(() => {
    if (mic.phase === 'Listening') {
      origin.current ??= performance.now()
      dictated.current = true
      setReview(false)
      setArrival('')
    }
    // A teacher who is typing keeps the text field. Without it, the next letters would be shortcuts.
    const typing = document.activeElement?.matches('.manuscript')
    if (interrupted && dictated.current && hasText && !pending.current && !typing) beginReview()
    if (mic.phase === 'Stopped') {
      const action = transition.current
      if (action !== null) leave(action)
      if (hasText && (action === 'print' || (action === null && !typing))) beginReview()
      // Nothing was dictated, so what the teacher types next is not a dictation.
      if (!hasText) dictated.current = false
      transition.current = null
    }
  }, [mic.phase])

  useEffect(() => {
    if (hasText) return
    tracked.current = review
    setReview(false)
  }, [hasText])

  // Only transcript edits dismiss speech warnings.
  const previousEdit = useRef({ doc, past })
  useEffect(() => {
    const previous = previousEdit.current
    previousEdit.current = { doc, past }
    if (previous.doc === doc || previous.past === past) return
    // Whoever is typing when recording ends would never see why, so that message stays.
    const dismiss = () => mic.dismissWarning(interrupted && !review)
    // Removing the notice moves the page. Wait until a click that saved the edit is over.
    if (!document.querySelector(':active')) return dismiss()
    // A disabled button gets no mouseup. Neither does a menu or a dragged word.
    const wait = new AbortController()
    for (const type of ['mouseup', 'pointerup', 'contextmenu', 'dragend']) {
      window.addEventListener(type, () => {
        wait.abort()
        dismiss()
      }, { signal: wait.signal })
    }
    return () => wait.abort()
  }, [doc, past])

  function update(text: string, caret: number) {
    origin.current ??= performance.now()
    dispatch({ type: 'fix', text, caret })
  }

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (session.busy || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('dialog, [role="dialog"]')) return
    if (event.metaKey || event.ctrlKey) {
      const letter = event.key.toLowerCase(), redo = letter === 'z' ? event.shiftKey : letter === 'y' && event.ctrlKey
      if (previewing || target?.closest('.session-bar') || (letter !== 'z' && !redo)) return
      if (target?.matches('.prompt-text')) {
        // The browser undoes what is being typed there. A step that left the question alone is not undone from it.
        if (promptChanged) return
        const step = (redo ? future : past).at(-1)
        if (!step || (step.prompt ?? '') === (current.prompt ?? '')) return event.preventDefault()
      }
      event.preventDefault()
      travel(redo ? 'redo' : 'undo')
      return
    }
    if (event.altKey || (event.shiftKey && event.key !== '?') || transition.current !== null) return
    if (event.key === 'Escape' && target instanceof HTMLElement && target.matches('.manuscript, .prompt-text')) {
      target.blur()
      return
    }
    // Arrows choose in a menu. Letters are shortcuts there too, or R would do nothing after a choice.
    if (target?.matches('select') && event.key.length !== 1) return
    if (target?.closest('input, textarea:not(:read-only), [contenteditable]:not([contenteditable="false"]), [aria-expanded="true"][aria-haspopup]')) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const direction = event.key === 'ArrowLeft' ? -1 : 1
      if (mic.busy || index + direction < 0 || index + direction >= questions.length) return
      event.preventDefault()
      return leave(direction)
    }
    if (event.repeat || event.key.length !== 1) return
    const key = event.key.toUpperCase()
    if (key === 'Q' || key === 'A') {
      if (previewing) return
      event.preventDefault()
      if (key === 'Q' && promptCollapsed) flushSync(() => setPromptCollapsed(false))
      document.querySelector<HTMLElement>(key === 'Q' ? '#question-text' : '.manuscript')?.focus()
      return
    }
    // Use the visible control so shortcuts respect the same mode and availability rules.
    const button = document.querySelector<HTMLButtonElement>(`.app button[aria-keyshortcuts="${CSS.escape(key)}"]`)
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return
    event.preventDefault()
    button.click()
  })

  // The browser's own undo, from its menu, knows neither phrases nor feedback, so the page's
  // takes its place. Chrome keeps one stack for all fields: once another field has nothing
  // left to undo, it would go on to the transcript.
  const handleHistory = useEffectEvent((event: InputEvent) => {
    if (!event.inputType.startsWith('history') || !(event.target as Element).matches('.manuscript')) return
    event.preventDefault()
    const active = document.activeElement
    if (previewing || (active !== event.target && active?.matches('input, textarea'))) return
    travel(event.inputType === 'historyUndo' ? 'undo' : 'redo')
  })

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => handleShortcut(event)
    const beforeInput = (event: InputEvent) => handleHistory(event)
    window.addEventListener('keydown', keydown)
    window.addEventListener('beforeinput', beforeInput)
    return () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('beforeinput', beforeInput)
    }
  }, [])

  return <>
    <div className="app" inert={session.busy}
      onPointerDownCapture={e => { e.currentTarget.dataset.pointer = '' }}
      onKeyDownCapture={e => { if (e.key === 'Tab') delete e.currentTarget.dataset.pointer }}
      style={promptCollapsed && foldOffset ? { minHeight: `calc(100dvh + ${foldOffset}px)` } : undefined}>
      <Tooltips />
      <header className="topbar">
        <div className="frame">
          <div className="flex items-center gap-5">
            <h1><img src={import.meta.env.BASE_URL + 'mark.svg'} alt="" />ParlNote</h1>
            <span className="rule" />
            <Language mic={mic} locked={previewing} />
          </div>
          <div className="flex items-center gap-1">
            <button className="secondary" disabled={mic.busy || !hasSessionContent} data-tip="Choose Save as PDF in the print dialog"
              onClick={() => leave('print')}><Download size={16} />Export PDF</button>
          </div>
        </div>
      </header>
      <SessionBar empty={!hasSessionContent && !mic.interim} session={session} busy={mic.busy} request={leave} />
      <main className="frame">
        <Recorder mic={mic} audio={audio} onStart={exitPreview} />
        {[mic.warning, arrival].map(text => text && <div key={text} role="alert" className="notice">{text}</div>)}
        <section className="sheet" data-example={sample || undefined} aria-label="Transcript workspace" lang={mic.language}>
          <QuestionPrompt number={index + 1} total={questions.length}
            text={prompt} collapsed={promptCollapsed} locked={previewing}
            editing={draft !== null} edit={() => { setPromptCollapsed(false); setDraft(prompt) }}
            change={setDraft} finish={finishPrompt} toggle={() => {
              // Let the transcript grow if collapsing the question would shorten the page past the current scroll position.
              pageScroll.current = window.scrollY
              if (!promptCollapsed) setFoldOffset(window.scrollY)
              setPromptCollapsed(!promptCollapsed)
            }}>
            <button disabled={!index || mic.busy} onClick={() => leave(-1)} aria-label="Previous page" data-key="←">
              <ChevronLeft size={17} />
            </button>
            <button disabled={mic.busy || index === questions.length - 1} onClick={() => leave(1)} aria-label="Next page"
              data-key="→">
              <ChevronRight size={17} />
            </button>
            <span className="rule" aria-hidden="true" />
            <div className="new-page">
              <button aria-keyshortcuts="N" aria-label="New page" onClick={event => {
                if (index === questions.length - 1 && !hasPageContent && !mic.interim) {
                  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                    event.currentTarget.animate(
                      [0, -4, 4, -3, 3, -1, 0].map(x => ({ transform: `translateX(${x}px)` })),
                      { duration: 300, easing: 'ease-out' },
                    )
                  }
                  setPageHint(value => value + 1)
                } else if (transition.current === null) leave('new')
              }}>
                <FilePlus size={17} aria-hidden="true" />
              </button>
              {pageHint > 0 && <span key={pageHint} role="status" className="page-hint"
                onAnimationEnd={() => setPageHint(0)}>You’re already on the last blank page.</span>}
            </div>
          </QuestionPrompt>
          <div className="sheet-heading" lang="en" role="group" aria-label="Transcript tools">
            <div className="sheet-actions">
              <h2 className="section-label transcript-label"><FileText size={16} aria-hidden="true" />Transcript</h2>
              {example && !previewing && <button className="example" aria-label="Clear example"
                onClick={event => {
                  if (event.detail > 1) return
                  pageScroll.current = window.scrollY
                  setDraft(null)
                  setPromptCollapsed(false)
                  dispatch({ type: 'clear' })
                }}>Example <X size={13} /></button>}
              {!previewing && !recording && !hasPageContent && !example && <button className="link" data-tip="Load a practice question and annotated answer" onClick={event => {
                    if (event.detail > 1) return
                    pageScroll.current = window.scrollY
                    setDraft(null)
                    setPromptCollapsed(false)
                    dispatch({ type: 'example', sample: nextExample() })
                    beginReview()
                  }}><BookOpenText size={16} />Try example</button>}
            </div>
            {recording && mic.interim && !mic.message
              ? <div className="live" role="status" lang={mic.language}><span>{mic.interim}</span></div>
              : status && <span key={mic.message} className="removal" role={mic.message ? 'alert' : 'status'} title={status}>{status}</span>}
            <span className="tracking-hint">
              {previewing || (!recording && !hasText) ? null
                : recording ? <>Edit directly. <br />Changes aren’t marked.</>
                : tracking ? 'Mark corrections · Select text to reformulate.'
                : 'Fix transcript · Edits won’t be marked.'}
            </span>
            <div className="sheet-options">
              <div className="edit-history" role="group" aria-label="Edit history"
                onMouseDown={e => { if (draft !== null) e.preventDefault(); else keepCaret(e) }}>
                <span data-tip="Undo" data-key="Ctrl/⌘ Z">
                  <button className="icon-btn" disabled={previewing || (!past.length && !promptChanged)} aria-label="Undo"
                    onClick={() => travel('undo')}><Undo2 size={18} /></button>
                </span>
                <span data-tip="Redo" data-key="Ctrl/⌘ Shift Z">
                  <button className="icon-btn" disabled={previewing || !future.length || promptChanged} aria-label="Redo"
                    onClick={() => travel('redo')}><Redo2 size={18} /></button>
                </span>
              </div>
              {previewing
                ? <ModeToggle label="Show markup" shortcut="T" active={view === 'Markup'}
                    icon={<FileDiff size={17} />}
                    hint={view === 'Markup' ? 'Show the clean final text' : 'Show corrections and reformulations'}
                    toggle={() => setView(view === 'Markup' ? 'Corrections' : 'Markup')} />
                : <ModeToggle label={canTrack ? 'Track changes' : 'Fix transcript'}
                    shortcut="T" active={canTrack && tracking} disabled={!canTrack}
                    icon={canTrack ? <PenLine size={17} /> : <TextCursorInput size={17} />}
                    hint={recording ? 'Fix transcript · Pause recording to mark corrections'
                      : hasText ? 'Track changes' : 'Fix transcript · Add text to enable corrections'}
                    toggle={() => {
                      if (tracking) {
                        dictated.current = false
                        setReview(false)
                      } else {
                        if (interrupted) mic.stop()
                        beginReview()
                      }
                    }} />}
              <button ref={assistant} className="icon-btn assistant" aria-label="AI suggestions" aria-haspopup="dialog"
                aria-expanded={showingSuggestions} disabled={!canTrack}
                data-tip={showingSuggestions ? 'Close suggestions' : 'AI suggestions · Offline demo'}
                onClick={() => {
                  if (!tracking) {
                    if (interrupted) mic.stop()
                    beginReview()
                  }
                  setSuggestionsOpen(!showingSuggestions)
                }}>
                <Sparkles size={17} />
                {showingSuggestions && items.length > 0 && <span>{items.length}</span>}
              </button>
              <ModeToggle label="Preview" shortcut="P" active={previewing && !recording}
                icon={<Eye size={18} />} disabled={recording || (!hasPageContent && !previewing)}
                hint={recording ? 'Pause recording to preview' : previewing ? 'Return to editing'
                  : hasPageContent ? 'Preview the revised text' : 'Add text to preview'}
                toggle={event => {
                  if (!previewing) {
                    wrote.current = !!document.activeElement?.matches('.manuscript')
                    return leave('preview')
                  }
                  flushSync(exitPreview)
                  // The preview can't hold the caret. A click that ends it gives it back, and nothing scrolls.
                  const text = event.detail > 0 && wrote.current && document.querySelector<HTMLElement>('.manuscript')
                  if (!text) return
                  const area = text.closest('.review-surface') ?? text, top = area.scrollTop
                  text.focus({ preventScroll: true })
                  area.scrollTop = top
                }} />
            </div>
          </div>
          {reviewing
            ? <Review place={place} doc={doc} view={view} previewing={previewing}
                update={(text, caret) => {
                  origin.current ??= performance.now()
                  dispatch({ type: 'teach', text, caret })
                }}
                begin={() => { origin.current ??= performance.now() }}
                reformulate={(range, text) => dispatch({ type: 'reformulate', range, text })} />
            : <TranscriptField place={place} text={doc.text} spoken={doc.speech.length} update={update} composing={composing} />}
          <WordCount doc={doc} language={mic.language} reviewing={reviewing} previewing={previewing} />
        </section>
        <PageFooter />
      </main>
      {showingSuggestions && <SuggestionPanel items={items}
        apply={(item, value) => {
          origin.current ??= performance.now()
          dispatch(acceptSuggestion(doc, item, value))
        }}
        dismiss={item => setDismissed([...dismissed, item.id])}
        close={() => { setSuggestionsOpen(false); assistant.current?.focus({ preventScroll: true }) }} />}
    </div>
    <Export date={() => writer.session.createdAt} language={mic.language} pages={questions.map((q, i) => i === index ? { doc, prompt, duration: elapsed }
      : { doc: q.history.doc, prompt: q.prompt, duration: () => q.duration })} />
  </>
}
