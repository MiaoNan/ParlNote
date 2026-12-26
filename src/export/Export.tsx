import { languageName } from '../speech/languages'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { PassageText } from '../comparison/PassageText'
import { finalText, time, type DocumentText } from '../transcript/transcript'

type Page = { doc: DocumentText; prompt?: string; duration: () => number }
type Snapshot = { number: number; doc: DocumentText; prompt?: string; duration: number }

export function Export({ pages, language, date }: { pages: Page[]; language: string; date: () => string }) {
  const [snapshot, setSnapshot] = useState<Snapshot[]>([])
  // The reformulation window can still change the pages in beforeprint.
  const latest = useRef(pages)
  useLayoutEffect(() => { latest.current = pages })

  useEffect(() => {
    const before = () => {
      window.dispatchEvent(new Event('savedraft'))
      const printed = latest.current.flatMap((page, i) => {
        return page.doc.text.trim() || page.prompt?.trim() ? [{ doc: page.doc, prompt: page.prompt, duration: page.duration(), number: i + 1 }] : []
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
    <h1>{languageName(language)} Practice</h1>
    <p>ParlNote · {new Date(date()).toLocaleDateString('en-CA', { dateStyle: 'long' })} · Duration {time(snapshot.reduce((sum, q) => sum + q.duration, 0))}</p>
    {snapshot.some(({ doc }) => doc.edits.length > 0) && <p className="legend"><del>Removed</del> · <ins>Added</ins> · <span className="rewrite-source">Selected text</span> <span className="alternative">Reformulation</span></p>}
    {snapshot.map(({ number, doc, prompt }) => <div className="print-question" key={number}>
      <h2>Question {number}</h2>
      {prompt?.trim() && <p className="print-prompt" lang={language}>{prompt}</p>}
      {doc.text.trim() && <>
      <section>
        <h3>Annotated transcript</h3>
        <div lang={language}><PassageText doc={doc} /></div>
      </section>
      <section className="clean">
        <h3>Final version</h3>
        <div className="sentence" lang={language}>{finalText(doc)}</div>
      </section>
      </>}
    </div>)}
  </article>
}
