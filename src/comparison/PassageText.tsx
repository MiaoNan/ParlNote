import { CornerDownRight } from 'lucide-react'
import { compare } from './compare'
import { correctedText, cleanText, type DocumentText, type Passage } from '../transcript/transcript'

// A mark on spacing alone has nothing to show. The style sheet adds a sign to it.
export function blank(text: string) {
  return text.trim() ? '' : text.includes('\n') ? 'break' : 'blank'
}

export function Difference({ original, corrected }: { original: string; corrected: string }) {
  return <>{compare(original, corrected).map((part, i) => {
    if (!part.added && !part.removed) return part.value
    const Mark = part.added ? 'ins' : 'del'
    const spacing = blank(part.value)
    if (spacing) return <Mark key={i} className={spacing}>{part.value}</Mark>
    const [, start, word, end] = /^(\s*)([\s\S]*?)(\s*)$/.exec(part.value)!
    return <span key={i}>{start}<Mark>{word}</Mark>{end}</span>
  })}</>
}

// The print handout uses the same stored edits as the live document.
export function PassageText({ doc, passage }: { doc: DocumentText; passage: Passage }) {
  const wording = passage.alternatives.length ? correctedText(doc) : ''
  return <>
    {passage.pieces.map(({ start, end, edit }) => {
      const original = doc.text.slice(start, end)
      return edit ? <Difference key={start} original={original} corrected={edit.text} /> : original
    })}
    {passage.alternatives.map(edit => {
      const source = wording.slice(edit.start, edit.end)
      return <span className="alternative" key={edit.start}>
        <span className="alt-label" lang="en"><CornerDownRight size={16} /> Reformulation</span>
        {source !== cleanText(doc, passage).trim() && <span className="source">{source} → </span>}
        <span className="sentence">{edit.text}</span>
      </span>
    })}
  </>
}
