import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { PassageText } from './Editor'
import { cleanText, handout, time, type DocumentText, type Passage } from './transcript'
import type { useSpeech } from './useSpeech'

type Page = { doc: DocumentText; duration: () => number }
type Snapshot = { number: number; doc: DocumentText; duration: number; passages: Passage[] }

export function Export({ pages, index, mic, dialog }: {
  pages: Page[]; index: number
  mic: ReturnType<typeof useSpeech>; dialog: React.RefObject<HTMLDialogElement | null>
}) {
  const [only, setOnly] = useState(false)
  const [all, setAll] = useState(true)
  const [snapshot, setSnapshot] = useState<Snapshot[]>([])
  const listening = mic.phase === 'Listening'
  const canPrint = pages.some(({ doc }, i) =>
    (all || i === index) && (only ? doc.edits.length > 0 : !!doc.text.trim()))

  useEffect(() => {
    const before = () => {
      const selected = pages.flatMap((page, i) => {
        if (!all && i !== index) return []
        const passages = handout(page.doc, only)
        return passages.length ? [{ doc: page.doc, duration: page.duration(), number: i + 1, passages }] : []
      })
      flushSync(() => setSnapshot(selected))
    }
    const after = () => setSnapshot([])
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [pages, index, all, only])

  return <>
    <dialog ref={dialog} aria-labelledby="export-title" onClose={() => { setOnly(false); setAll(true) }}>
      <div className="flex items-center justify-between">
        <h2 id="export-title">Export PDF</h2>
        <button className="icon-btn" aria-label="Close" onClick={() => dialog.current?.close()}><X size={18} /></button>
      </div>
      <p>Choose what to include, then select <b>Save as PDF</b> in the print dialog.</p>
      {pages.length > 1 && <select aria-label="Questions to export" value={all ? 'all' : 'current'}
        onChange={e => setAll(e.target.value === 'all')}>
        <option value="all">All questions</option>
        <option value="current">Question {index + 1} only</option>
      </select>}
      <label><input type="radio" name="scope" checked={!only} onChange={() => setOnly(false)} />Full transcript</label>
      <label><input type="radio" name="scope" checked={only} onChange={() => setOnly(true)} />Educational edits only</label>
      {!canPrint && <p>{only ? 'No corrections or reformulations in this selection.' : 'This question is empty.'}</p>}
      <div className="flex justify-end gap-2 mt-6">
        <button className="quiet" onClick={() => dialog.current?.close()}>Cancel</button>
        {listening ? <button className="primary" onClick={() => mic.stop(true)}>Pause to export</button>
          : <button className="primary" disabled={mic.busy || !canPrint}
            onClick={() => { dialog.current?.close(); window.print() }}><Printer size={17} />Print</button>}
      </div>
    </dialog>
    {snapshot.length > 0 && <article className="print-only">
      <h1>French speaking practice</h1>
      <p>ParlNote · {new Date().toLocaleDateString('en-CA', { dateStyle: 'long' })} · Duration {time(snapshot.reduce((sum, q) => sum + q.duration, 0))}</p>
      <p className="legend"><del>Removed</del> · <ins>Added</ins> · Reformulation = alternative phrasing</p>
      {snapshot.map(({ number, doc, passages }) => <div className="print-question" key={number}>
        <h2>Question {number}</h2>
        {passages.map(part => <section key={part.start}>
          {part.timestampMs != null && <time>{time(part.timestampMs)}</time>}
          <div><div className="sentence" lang="fr"><PassageText doc={doc} passage={part} /></div>
            {cleanText(doc, part).trim() !== doc.text.slice(part.start, part.end).trim() &&
              <div className="clean"><b>Corrected</b> <span lang="fr">{cleanText(doc, part).trim()}</span></div>}
          </div>
        </section>)}
      </div>)}
    </article>}
  </>
}
