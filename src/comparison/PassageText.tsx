import { useLayoutEffect, useRef } from 'react'
import { compare } from './compare'
import { markSources } from '../editor/annotations'
import { passages, type DocumentText, type Edit } from '../transcript/transcript'

// A mark on spacing alone has nothing to show. The style sheet adds a sign to it.
export function blank(text: string) {
  return text.trim() ? '' : text.includes('\n') ? 'break' : 'blank'
}

function mark(tag: string, text: string, fixed = false) {
  const node = document.createElement(tag)
  node.textContent = text
  if (fixed) {
    node.dataset.static = ''
    node.contentEditable = 'false'
  }
  return node
}

export function annotatedText(doc: DocumentText, notes: Edit[]) {
  const body = document.createDocumentFragment()
  for (const passage of passages(doc)) {
    for (const { start, end, edit } of passage.pieces) {
      const original = doc.text.slice(start, end)
      if (!edit) {
        body.append(original)
      } else {
        for (const part of compare(original, edit.text)) {
          if (!part.added && !part.removed) body.append(part.value)
          else {
            const node = mark(part.added ? 'ins' : 'del', part.value, part.removed)
            node.className = blank(part.value)
            body.append(node)
          }
        }
      }
    }
    // The line after a final line break shows only if something is on it.
    const last = body.lastChild
    if (passage.end === doc.text.length && last?.nodeName !== 'DEL' && last?.textContent?.endsWith('\n')) {
      body.append(document.createElement('br'))
    }
  }
  markSources(body, notes)
  return body
}

// Keep annotations in the print flow so long answers can span pages.
export function PassageText({ doc }: { doc: DocumentText }) {
  const field = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const notes = doc.edits.filter(edit => edit.intent === 'Reformulate')
    const body = annotatedText(doc, notes)
    // A source can span several correction marks. Label only its last fragment.
    const ends = new Map<number, Element>()
    for (const span of body.querySelectorAll<HTMLElement>('.rewrite-source')) {
      ends.set(Number(span.dataset.source), span)
    }
    for (const note of notes) {
      const end = ends.get(note.start)
      if (!end) continue
      const suggestion = mark('span', note.text)
      suggestion.className = 'alternative'
      // Keep the note outside the green underline, even mid-correction.
      const insertion = end.closest('ins')
      if (insertion) {
        const tail = insertion.cloneNode(false) as HTMLElement
        while (end.nextSibling) tail.append(end.nextSibling)
        if (tail.hasChildNodes()) insertion.after(tail)
        insertion.after(suggestion)
      } else end.after(suggestion)
      // The note already ends the line, so a space or a line break after it would show.
      const rest = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
      rest.currentNode = suggestion.lastChild!
      const text = rest.nextNode()
      if (text && !text.parentElement?.closest('.blank, .break')) text.nodeValue = text.nodeValue!.replace(/^\p{Zs}*\n?/u, '')
    }
    field.current!.replaceChildren(body)
  }, [doc])
  return <div className="sentence" ref={field} />
}
