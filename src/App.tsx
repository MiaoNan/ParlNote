import { languageName } from './speech/languages'
import { useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { AudioLines, BookOpenText, ChevronLeft, ChevronRight, Download, Eye, FilePlus, PencilLine, Redo2, Undo2, X } from 'lucide-react'
import { Review, TranscriptField } from './editor/Editor'
import { Language, Recorder } from './speech/Recorder'
import { Export } from './export/Export'
import { removalNotice, transcript } from './transcript/transcript'
import { useSpeech } from './speech/useSpeech'
import { useCapture, type SharedAudio } from './audio/useCapture'
import { SessionRepository, type Start } from './storage/sessionRepository'
import { useSession, type Session, type SessionAction } from './session/useSession'
import { SessionBar } from './session/SessionBar'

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
  const [current, dispatch] = useReducer(transcript, initial.history)
  const { doc, past, future } = current
  const [arrival, setArrival] = useState(missed)
  const [view, setView] = useState(initial.view)
  const [review, setReview] = useState(initial.review)
  const [example, setExample] = useState(initial.example)
  const [previewing, setPreviewing] = useState(initial.previewing)
  // A question with no duration was never started.
  const origin = useRef<number | null>(initial.duration && !initial.previewing ? performance.now() : null)
  const duration = useRef(initial.duration)
  const pending = useRef<{ id: string; originalTranscript: string; timestampMs: number }[] | null>(null)
  const transition = useRef<Departure | null>(null)
  const shown = useRef('')
  // The text field is open for dictation, not because the teacher chose Fix transcript.
  const dictated = useRef(false)
  const hasText = !!doc.text.trim()
  const canPrint = hasText || questions.some((q, i) => i !== index && q.history.doc.text.trim())
  const reviewing = (review || previewing) && hasText
  const notice = removalNotice(current)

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
    setExample(false)
  }, () => composing(false), settings, initial.recorded, initial.warning, audio)
  const listening = mic.phase === 'Listening'
  const interrupted = mic.phase === 'Interrupted'
  const recording = listening || mic.busy

  function snapshot(leaving = false) {
    return {
      id: initial.id, history: current, view, previewing, example,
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
  }, [doc, review, previewing, view, example, title, mic.language, mic.mode, mic.source, mic.warning, clock, listening])

  const flush = useEffectEvent(() => {
    if (listening) stage()
    void writer.flush()
  })
  useLayoutEffect(() => {
    mounted.current = true
    const hidden = () => { if (document.hidden) flush() }
    const commitDraft = () => {
      window.dispatchEvent(new Event('savedraft'))
      flush()
    }
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', commitDraft)
    window.addEventListener('beforeprint', commitDraft)
    return () => {
      mounted.current = false
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', commitDraft)
      window.removeEventListener('beforeprint', commitDraft)
    }
  }, [writer])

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
      if (canPrint) window.setTimeout(() => window.print())
    } else if (action === 'preview') {
      if (!hasText) return
      duration.current = elapsed()
      origin.current = null
      dispatch({ type: 'dismiss' })
      setPreviewing(true)
      // Preview stops dictation, so Edit opens review as Stop does.
      if (dictated.current) setReview(true)
      setView('Corrections')
    } else {
      // The teacher left before a new warning could appear here.
      const warning = transition.current !== null && mic.warning !== shown.current ? `Question ${index + 1}: ${mic.warning}` : ''
      // A new page goes after the last question, however many follow this one.
      move(action === 'new' ? questions.length - index : action, {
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
    if (mic.phase === 'Stopped') {
      const action = transition.current
      if (action !== null) leave(action)
      if (hasText && (action === null || action === 'print')) beginReview()
      // Nothing was dictated, so what the teacher types next is not a dictation.
      if (!hasText) dictated.current = false
      transition.current = null
    }
  }, [mic.phase])

  useEffect(() => {
    if (!hasText) {
      setReview(false)
      setExample(false)
    }
  }, [hasText])

  // Every teacher edit replaces past. Speech keeps it.
  useEffect(() => {
    if (past === initial.history.past) return
    // Removing the notice moves the page. Wait until a click that saved the edit is over.
    if (!document.querySelector(':active')) return mic.dismissWarning()
    // A disabled button gets no mouseup. Neither does a menu or a dragged word.
    const wait = new AbortController()
    for (const type of ['mouseup', 'pointerup', 'contextmenu', 'dragend']) {
      window.addEventListener(type, () => {
        wait.abort()
        mic.dismissWarning()
      }, { signal: wait.signal })
    }
    return () => wait.abort()
  }, [past])

  function update(text: string, caret: number) {
    origin.current ??= performance.now()
    dispatch({ type: 'fix', text, caret })
    setExample(false)
  }

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (previewing || session.busy || event.isComposing || (event.target instanceof Element && event.target.closest('.session-bar'))) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' })
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [previewing, session.busy])

  return <>
    <div className="app" inert={session.busy}>
      <header className="topbar">
        <div className="frame">
          <div className="flex items-center gap-5">
            <h1><img src="/mark.svg" alt="" />ParlNote</h1>
            <span className="rule" />
            <Language mic={mic} locked={previewing} />
          </div>
          <nav className="pages" aria-label="Questions">
            <button disabled={!index || mic.busy} onClick={() => leave(-1)} aria-label="Previous page" title="Previous page">
              <ChevronLeft size={17} /><span>Previous page</span>
            </button>
            <strong aria-live="polite">Question {index + 1}</strong>
            <button disabled={mic.busy} onClick={() => leave(1)} aria-label="Next page"
              title={index + 1 === questions.length ? 'Start a new question' : 'Next page'}>
              <span>Next page</span><ChevronRight size={17} />
            </button>
          </nav>
          <div className="flex items-center gap-1">
            <button className="icon-btn" disabled={!past.length || previewing} aria-label="Undo" title="Undo (Ctrl/⌘ Z)" onClick={() => dispatch({ type: 'undo' })}><Undo2 size={19} /></button>
            <button className="icon-btn" disabled={!future.length || previewing} aria-label="Redo" title="Redo (Ctrl/⌘ Shift Z)" onClick={() => dispatch({ type: 'redo' })}><Redo2 size={19} /></button>
            <span className="rule mx-3" />
            <button className="secondary" disabled={mic.busy || !canPrint} title="Choose Save as PDF in the print dialog"
              onClick={() => leave('print')}><Download size={16} />Export PDF</button>
          </div>
        </div>
      </header>
      <SessionBar session={session} busy={mic.busy} request={leave} />
      <main className="frame">
        <Recorder mic={mic} audio={audio} locked={previewing}>
          <button className="secondary new-page" disabled={mic.busy} onClick={() => leave('new')}>
            <FilePlus size={16} />New page
          </button>
        </Recorder>
        {[mic.warning, arrival].map(text => text && <div key={text} role="alert" className="notice">{text}</div>)}
        <section className="sheet" aria-label="Transcript workspace" lang={mic.language}>
          <div className="sheet-heading" lang="en">
            <div className="flex items-center gap-3">
              <h2>Transcript</h2>
              {example && !previewing && <button className="example" aria-label="Clear example"
                onClick={() => dispatch({ type: 'clear' })}>Example <X size={13} /></button>}
            </div>
            <div className="sheet-actions">
              {!previewing && (reviewing || (hasText && !recording) ? <div className="switch" role="group" aria-label="Editing mode">
                <button aria-pressed={!reviewing} onClick={() => {
                  dictated.current = false
                  setReview(false)
                }}>Fix transcript</button>
                <button aria-pressed={reviewing} onMouseDown={e => e.preventDefault()}
                  onClick={() => { if (!reviewing) interrupted ? mic.stop() : beginReview() }}>Correct</button>
              </div> : recording ? <span className="fix-label">Fix transcript</span>
                : <button className="link" onClick={() => {
                    dispatch({ type: 'example' })
                    setExample(true)
                    beginReview()
                  }}><BookOpenText size={17} />Try example</button>)}
              {previewing ? <>
                <div className="switch" role="group" aria-label="Transcript view">
                  {(['Original', 'Corrections'] as const).map(name =>
                    <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>)}
                </div>
                <button className="secondary" onClick={() => {
                  if (duration.current) origin.current = performance.now()
                  setPreviewing(false)
                  setView('Corrections')
                }}><PencilLine size={15} />Edit</button>
              </>
                : hasText && <button className="secondary" disabled={mic.busy} onClick={() => leave('preview')}>
                    <Eye size={16} />Preview
                  </button>}
            </div>
          </div>
          {reviewing
            ? <Review doc={doc} view={view} previewing={previewing}
                update={(text, caret) => {
                  origin.current ??= performance.now()
                  dispatch({ type: 'teach', text, caret })
                }}
                begin={() => { origin.current ??= performance.now() }}
                reformulate={(range, text) => dispatch({ type: 'reformulate', range, text })} />
            : <TranscriptField text={doc.text} update={update} composing={composing} />}
          <footer lang="en">
            <div className="live" role="status">
              {listening ? <><AudioLines size={19} /><strong>Listening</strong><span lang={mic.language}>{mic.interim || '…'}</span></>
                : previewing ? 'Preview' : reviewing && !mic.busy ? 'Review' : mic.phase}
            </div>
            {!notice && (!listening || !mic.interim) && <span className="hint">
              {mic.phase === 'Installing' ? `Installing the ${languageName(mic.language)} language pack. Please keep this tab open.`
                : mic.phase === 'Starting' && mic.mode === 'local' ? `Preparing ${languageName(mic.language)} recognition. First use may take a moment.`
                : previewing ? 'Read-only. Choose Edit to make changes.'
                : reviewing ? 'Edit in place to correct. Select text and type to reformulate.'
                : doc.edits.length ? 'Changing marked text clears the affected edit. Undo restores it.'
                : recording ? 'Edits fix the transcript. Stop to review.'
                : 'Type or dictate, then review your text.'}
            </span>}
            <span className="removal" aria-live="polite">{notice}</span>
          </footer>
        </section>
      </main>
    </div>
    <Export language={mic.language} pages={questions.map((q, i) => i === index ? { doc, duration: elapsed }
      : { doc: q.history.doc, duration: () => q.duration })} />
  </>
}
