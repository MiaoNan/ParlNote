import { useEffect, useReducer, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { AudioLines, BookOpenText, Check, ChevronLeft, ChevronRight, Download, FilePlus, PencilLine, Redo2, Undo2, X } from 'lucide-react'
import { Review, TranscriptField } from './editor/Editor'
import { Language, Recorder } from './speech/Recorder'
import { Export } from './export/Export'
import { history, removalNotice, transcript, type History, type View } from './transcript/transcript'
import { useSpeech, type SpeechSettings } from './speech/useSpeech'

type Question = {
  history: History
  view: View
  review: boolean
  finished: boolean
  example: boolean
  duration: number
  recorded: number
  warning: string
}

function blankQuestion(): Question {
  return {
    history: history(), view: 'Corrections', review: false,
    finished: false, example: false, duration: 0, recorded: 0,
    warning: '',
  }
}

export default function App() {
  const [questions, setQuestions] = useState(() => [blankQuestion()])
  const [index, setIndex] = useState(0)
  const [settings, setSettings] = useState<SpeechSettings>({ language: 'fr-FR', mode: 'local' })
  const [missed, setMissed] = useState('')

  function move(step: number, snapshot: Question, preferences: SpeechSettings, warning: string) {
    const next = questions.slice()
    next[index] = snapshot
    if (index + step === next.length) next.push(blankQuestion())
    setQuestions(next)
    setIndex(index + step)
    setSettings(preferences)
    setMissed(warning)
  }

  return <Workspace key={index} questions={questions} index={index} settings={settings} missed={missed} move={move} />
}

function Workspace({ questions, index, settings, missed, move }: {
  questions: Question[]; index: number; settings: SpeechSettings; missed: string
  move: (step: number, snapshot: Question, preferences: SpeechSettings, warning: string) => void
}) {
  const initial = questions[index]
  const [current, dispatch] = useReducer(transcript, initial.history)
  const { doc, past, future } = current
  const [arrival, setArrival] = useState(missed)
  const [view, setView] = useState(initial.view)
  const [review, setReview] = useState(initial.review)
  const [example, setExample] = useState(initial.example)
  const [finished, setFinished] = useState(initial.finished)
  // A question with no duration was never started.
  const origin = useRef<number | null>(initial.duration && !initial.finished ? performance.now() : null)
  const duration = useRef(initial.duration)
  const pending = useRef<{ id: string; originalTranscript: string; timestampMs: number }[] | null>(null)
  const transition = useRef<'finish' | 'print' | 'new' | -1 | 1 | null>(null)
  const shown = useRef('')
  // The text field is open for dictation, not because the teacher chose Fix transcript.
  const dictated = useRef(false)
  const hasText = !!doc.text.trim()
  const canPrint = hasText || questions.some((q, i) => i !== index && q.history.doc.text.trim())
  const reviewing = (review || finished) && hasText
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
  }, () => composing(false), settings, initial.recorded, initial.warning)
  const listening = mic.phase === 'Listening'
  const interrupted = mic.phase === 'Interrupted'
  const recording = listening || mic.busy

  function beginReview() {
    dispatch({ type: 'dismiss' })
    setReview(true)
    setView('Corrections')
  }

  function leave(action: 'finish' | 'print' | 'new' | -1 | 1) {
    if (recording || (interrupted && action !== 'print')) {
      // Wait for any final result from stop() before snapshotting this question.
      // After an interruption there is none, but stop() clears it and opens review.
      transition.current = action
      shown.current = mic.warning
      mic.stop()
    } else if (action === 'print') {
      // Export's flushSync renders nothing if the dialog opens from inside an effect.
      if (canPrint) window.setTimeout(() => window.print())
    } else if (action === 'finish') {
      if (!hasText) return
      duration.current = elapsed()
      origin.current = null
      dispatch({ type: 'dismiss' })
      setFinished(true)
      // Finishing a dictation ends it, so Edit opens review as Stop does.
      if (dictated.current) setReview(true)
      setView('Corrections')
    } else {
      // The teacher left before a new warning could appear here.
      const warning = transition.current !== null && mic.warning !== shown.current ? `Question ${index + 1}: ${mic.warning}` : ''
      // A new page goes after the last question, however many follow this one.
      move(action === 'new' ? questions.length - index : action, {
        history: transcript(current, { type: 'dismiss' }), view, finished, example,
        review: review || (hasText && dictated.current),
        duration: elapsed(), recorded: mic.elapsed,
        warning: mic.warning,
      }, { language: mic.language, mode: mic.mode, unavailable: mic.phase === 'Recognition unavailable' }, warning)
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
      if (finished || event.isComposing) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        dispatch({ type: event.shiftKey ? 'redo' : 'undo' })
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [finished])

  return <>
    <div className="app">
      <header className="topbar">
        <div className="frame">
          <div className="flex items-center gap-5">
            <h1><img src="/mark.svg" alt="" width="36" height="36" />ParlNote</h1>
            <span className="rule" />
            <Language mic={mic} locked={finished} />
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
            <button className="icon-btn" disabled={!past.length || finished} aria-label="Undo" title="Undo (Ctrl/⌘ Z)" onClick={() => dispatch({ type: 'undo' })}><Undo2 size={19} /></button>
            <button className="icon-btn" disabled={!future.length || finished} aria-label="Redo" title="Redo (Ctrl/⌘ Shift Z)" onClick={() => dispatch({ type: 'redo' })}><Redo2 size={19} /></button>
            <span className="rule mx-3" />
            <button className="secondary" disabled={mic.busy || !canPrint} title="Choose Save as PDF in the print dialog"
              onClick={() => leave('print')}><Download size={16} />Export PDF</button>
          </div>
        </div>
      </header>
      <main className="frame">
        <Recorder mic={mic} locked={finished}>
          {finished && <button className="secondary" disabled={mic.busy} onClick={() => leave('new')}>
            <FilePlus size={16} />New page
          </button>}
        </Recorder>
        {[mic.warning, arrival].map(text => text && <div key={text} role="alert" className="notice">{text}</div>)}
        <section className="sheet" aria-label="French transcript">
          <div className="sheet-heading">
            <div className="flex items-center gap-3">
              <h2>Transcript</h2>
              {example && !finished && <button className="example" aria-label="Clear example"
                onClick={() => dispatch({ type: 'clear' })}>Example <X size={13} /></button>}
            </div>
            <div className="sheet-actions">
              {!finished && (reviewing || (hasText && !recording) ? <div className="switch" role="group" aria-label="Editing mode">
                <button aria-pressed={!reviewing} onClick={() => {
                  dictated.current = false
                  setReview(false)
                }}>Fix transcript</button>
                <button aria-pressed={reviewing} onMouseDown={e => e.preventDefault()}
                  onClick={() => { if (!reviewing) interrupted ? mic.stop() : beginReview() }}>Correct</button>
              </div> : recording ? <span className="fix-label"><PencilLine size={16} />Fix transcript</span>
                : <button className="link" onClick={() => {
                    dispatch({ type: 'example' })
                    setExample(true)
                    beginReview()
                  }}><BookOpenText size={17} />Try example</button>)}
              {finished ? <>
                <div className="switch" role="group" aria-label="Transcript view">
                  {(['Original', 'Corrections'] as const).map(name =>
                    <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>)}
                </div>
                <button className="secondary finish" onClick={() => {
                  if (duration.current) origin.current = performance.now()
                  setFinished(false)
                  setView('Corrections')
                }}><PencilLine size={15} />Edit</button>
              </>
                : hasText && <button className="primary finish" disabled={mic.busy} onClick={() => leave('finish')}>
                    <Check size={16} />Finish
                  </button>}
            </div>
          </div>
          {reviewing
            ? <Review doc={doc} view={view} finished={finished}
                update={(text, caret) => {
                  origin.current ??= performance.now()
                  dispatch({ type: 'teach', text, caret })
                }}
                begin={() => { origin.current ??= performance.now() }}
                reformulate={(range, text) => dispatch({ type: 'reformulate', range, text })} />
            : <TranscriptField text={doc.text} update={update} composing={composing} />}
          <footer>
            <div className="live" role="status">
              {listening ? <><AudioLines size={19} /><strong>Listening</strong><span lang="fr">{mic.interim || '…'}</span></>
                : <><span className="dot" />{finished ? 'Finished' : reviewing && !mic.busy ? 'Review' : mic.phase}</>}
            </div>
            {!notice && (!listening || !mic.interim) && <span className="hint">
              {finished ? 'Read-only. Choose Edit to make changes.'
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
    <Export pages={questions.map((q, i) => i === index ? { doc, duration: elapsed }
      : { doc: q.history.doc, duration: () => q.duration })} />
  </>
}
