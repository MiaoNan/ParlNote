import { CornerDownRight } from 'lucide-react'
import { compare } from './compare'
import type { DocumentText, Passage } from '../transcript/transcript'

export function Difference({ original, corrected }: { original: string; corrected: string }) {
  return <>{compare(original, corrected).map((part, i) => {
    if (!part.added && !part.removed) return part.value
    const Mark = part.added ? 'ins' : 'del'
    const [, start, word, end] = /^(\s*)([\s\S]*?)(\s*)$/.exec(part.value)!
    return <span key={i}>{start}<Mark>{word}</Mark>{end}</span>
  })}</>
}

// The print handout uses the same stored edits as the live document.
export function PassageText({ doc, passage }: { doc: DocumentText; passage: Passage }) {
  return <>
    {passage.pieces.map(({ start, end, edit }) => {
      const original = doc.text.slice(start, end)
      return edit ? <Difference key={start} original={original} corrected={edit.text} /> : original
    })}
    {passage.alternatives.map(edit =>
      <span className="alternative" key={edit.start}>
        <span className="alt-label" lang="en"><CornerDownRight size={16} /> Reformulation</span>
        <span className="sentence">{edit.text}</span>
      </span>)}
  </>
}
