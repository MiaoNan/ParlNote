import { languageName } from '../speech/languages'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { PassageText } from '../comparison/PassageText'
import { cleanText, handout, time, type DocumentText, type Passage } from '../transcript/transcript'

type Page = { doc: DocumentText; duration: () => number }
type Snapshot = { number: number; doc: DocumentText; duration: number; passages: Passage[] }

export function Export({ pages, language }: { pages: Page[]; language: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot[]>([])
  // The reformulation window can still change the pages in beforeprint.
  const latest = useRef(pages)
  useLayoutEffect(() => { latest.current = pages })

  useEffect(() => {
    const before = () => {
      window.dispatchEvent(new Event('savedraft'))
      const printed = latest.current.flatMap((page, i) => {
        const passages = handout(page.doc)
        return passages.length ? [{ doc: page.doc, duration: page.duration(), number: i + 1, passages }] : []
      })
      flushSync(() => setSnapshot(printed))
    }
    const after = () => setSnapshot([])
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [])

  return snapshot.length > 0 && <article className="print-only">
    <h1>{languageName(language)} speaking practice</h1>
    <p>ParlNote · {new Date().toLocaleDateString('en-CA', { dateStyle: 'long' })} · Duration {time(snapshot.reduce((sum, q) => sum + q.duration, 0))}</p>
    <p className="legend"><del>Removed</del> · <ins>Added</ins> · Reformulation = alternative phrasing</p>
    {snapshot.map(({ number, doc, passages }) => <div className="print-question" key={number}>
      <h2>Question {number}</h2>
      {passages.map(part => <section key={part.start}>
        {part.timestampMs != null && <time>{time(part.timestampMs)}</time>}
        <div><div className="sentence" lang={language}><PassageText doc={doc} passage={part} /></div>
          {cleanText(doc, part).trim() !== doc.text.slice(part.start, part.end).trim() &&
            <div className="clean"><b>Corrected</b> <span lang={language}>{cleanText(doc, part).trim()}</span></div>}
        </div>
      </section>)}
    </div>)}
  </article>
}
