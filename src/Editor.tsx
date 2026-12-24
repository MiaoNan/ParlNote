import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, CornerDownRight } from 'lucide-react'
import { compare, cleanText, correctedRange, passages, type DocumentText, type Intent, type Passage, type View } from './transcript'

export function TranscriptField({ text, update, composing }: {
  text: string
  update: (text: string, caret: number) => void
  composing: (active: boolean) => void
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const initial = useRef(text)
  const [away, setAway] = useState(false)

  useLayoutEffect(() => {
    const el = input.current!
    const previous = el.value
    if (text === previous) return
    const { selectionStart, selectionEnd, selectionDirection, scrollTop } = el
    const atBottom = el.scrollHeight - el.clientHeight - scrollTop < 24
    const reading = document.activeElement === el && (selectionStart !== selectionEnd || selectionEnd < previous.length)
    if (text.startsWith(previous)) {
      // Change only the tail, without assigning .value over the teacher's selection.
      el.setRangeText(text.slice(previous.length), previous.length, previous.length, 'preserve')
      if (document.activeElement === el) el.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
      else el.setSelectionRange(text.length, text.length)
      el.scrollTop = atBottom && !reading ? el.scrollHeight : scrollTop
    } else {
      // A teacher undo/redo can replace text anywhere.
      el.value = text
      el.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
      el.scrollTop = scrollTop
    }
    setAway(el.scrollHeight - el.clientHeight - el.scrollTop >= 24)
  }, [text])

  return <div className="writing">
    <textarea ref={input} aria-label="Transcript" lang="fr" className="manuscript"
      defaultValue={initial.current} placeholder="Start recording or type French here…"
      onScroll={e => {
        const el = e.currentTarget
        setAway(el.scrollHeight - el.clientHeight - el.scrollTop >= 24)
      }}
      onCompositionStart={() => composing(true)}
      onCompositionEnd={e => {
        update(e.currentTarget.value, e.currentTarget.selectionStart)
        composing(false)
      }}
      onChange={e => {
        if (!(e.nativeEvent as InputEvent).isComposing) update(e.target.value, e.target.selectionStart)
      }} />
    {away && <button className="secondary jump" onClick={() => {
      const el = input.current!
      el.scrollTop = el.scrollHeight
      el.focus({ preventScroll: true })
      el.setSelectionRange(el.value.length, el.value.length)
    }}><ArrowDown size={15} />Jump to latest</button>}
  </div>
}

// A mark on spacing alone has nothing to show. The style sheet adds a sign to it.
function blank(text: string) {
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

// Only the teacher's current wording participates in editing. Deleted words,
// original alternatives and labels are presentation, never input.
function readText(fragment: DocumentFragment) {
  for (const node of fragment.querySelectorAll('[data-static]')) node.remove()
  return fragment.textContent ?? ''
}

function caretOffset(root: HTMLElement) {
  const selection = window.getSelection()
  if (!selection?.focusNode || !root.contains(selection.focusNode)) return null
  const prefix = document.createRange()
  prefix.selectNodeContents(root)
  prefix.setEnd(selection.focusNode, selection.focusOffset)
  return readText(prefix.cloneContents()).length
}

function placeCaret(root: HTMLElement, position: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let last: Node | null = null
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('[data-static]')) continue
    last = node
    const length = node.textContent?.length ?? 0
    if (position <= length) {
      window.getSelection()?.collapse(node, position)
      return
    }
    position -= length
  }
  window.getSelection()?.collapse(last ?? root, last?.textContent?.length ?? root.childNodes.length)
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

function draw(root: HTMLElement, doc: DocumentText, view: View, intent: Intent) {
  if (view === 'Original') {
    root.textContent = doc.text
    return
  }
  const body = document.createDocumentFragment()
  for (const passage of passages(doc, intent)) {
    for (const { start, end, edit } of passage.pieces) {
      const original = doc.text.slice(start, end)
      if (!edit) {
        body.append(original)
      } else if (intent === 'Reformulate' && edit.intent === 'Correct') {
        body.append(edit.text)
      } else if (intent === 'Reformulate') {
        const baseline = mark('span', correctedRange(doc, edit), true)
        baseline.className = 'rephrased'
        const label = mark('span', 'Reformulation', true)
        label.className = 'alt-label'
        label.lang = 'en'
        const alternative = mark('span', edit.text)
        alternative.className = 'rewritten'
        body.append(baseline, label, alternative)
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
    if (intent === 'Correct') {
      for (const alternative of passage.alternatives) {
        const line = mark('span', '', true)
        line.className = 'alternative'
        const label = mark('span', 'Reformulation')
        label.lang = 'en'
        label.className = 'alt-label'
        const text = mark('span', alternative.text)
        text.className = 'rewritten'
        line.append(label, text)
        body.append(line)
      }
    }
  }
  root.replaceChildren(body)
}

// Wording put back as it was returns with the accents it was stored with. One
// can be longer than the one typed, so count each letter and accent on its own.
function settle({ value, caret }: { value: string; caret: number }, text: string) {
  let left = value.slice(0, caret).normalize('NFD').length, position = 0
  for (const char of text) {
    if (left <= 0) break
    left -= char.normalize('NFD').length
    position += char.length
  }
  return position
}

// Chrome takes a mark after the caret for the end of the line. Delete would stop
// at it, and Enter would add a second line break. Start from behind the mark.
// At the start of the text the caret is in the editor itself, not in a text node.
function passMarkers(event: InputEvent) {
  const selection = window.getSelection()
  const node = selection?.focusNode
  if (!/Forward$|^insert(LineBreak|Paragraph)$/.test(event.inputType)
    || !node || !selection.isCollapsed || node instanceof Text && selection.focusOffset < node.length) return false
  const after = node instanceof Text ? (node.parentElement?.closest('ins') ?? node).nextSibling
    : node.childNodes[selection.focusOffset]
  let next: Node | null = after
  while (next instanceof HTMLElement && next.matches('[data-static]')) next = next.nextSibling
  if (!next || next === after) return false
  selection.collapse(next.firstChild ?? next, 0)
  return true
}

// Chrome can remove a non-editable child as one unit. A deletion whose
// target consists solely of tracked markup must leave the document alone.
function protectMarkers(event: InputEvent) {
  if (passMarkers(event)) return
  if (!event.inputType.startsWith('delete')) return
  for (const target of event.getTargetRanges?.() ?? []) {
    const range = document.createRange()
    range.setStart(target.startContainer, target.startOffset)
    range.setEnd(target.endContainer, target.endOffset)
    const fragment = range.cloneContents()
    if (fragment.querySelector('[data-static]') && !readText(fragment)) {
      event.preventDefault()
      return
    }
  }
}

export function Review({ doc, view, intent, finished, update }: {
  doc: DocumentText; view: View; intent: Intent; finished: boolean
  update: (text: string, caret: number) => void
}) {
  const field = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const typed = useRef<{ value: string; caret: number } | null>(null)
  const locked = finished || view === 'Original'
  const layer = finished ? 'Correct' : intent

  useLayoutEffect(() => {
    const el = field.current!
    el.addEventListener('beforeinput', protectMarkers)
    return () => el.removeEventListener('beforeinput', protectMarkers)
  }, [])

  useLayoutEffect(() => {
    const el = field.current!
    const caret = typed.current
      ? settle(typed.current, passages(doc, layer).map(part => cleanText(doc, part)).join('')) : caretOffset(el)
    typed.current = null
    const top = el.scrollTop
    draw(el, doc, view, layer)
    if (!locked && caret !== null && document.activeElement === el) placeCaret(el, caret)
    el.scrollTop = top
  }, [doc, view, layer, locked])

  function commit() {
    if (composing.current || locked) return
    const el = field.current!
    const range = document.createRange()
    range.selectNodeContents(el)
    const value = readText(range.cloneContents())
    const caret = caretOffset(el) ?? value.length
    // Some engines omit beforeinput ranges for a cut or a deletion. Restore
    // damaged decorations even if the underlying text didn't change.
    const previous = passages(doc, layer).map(part => cleanText(doc, part)).join('')
    if (value === previous) {
      draw(el, doc, view, layer)
      placeCaret(el, caret)
      return
    }
    typed.current = { value, caret }
    update(value, caret)
  }

  return <div ref={field} className="manuscript review" role="textbox" lang="fr"
    aria-label="Transcript" aria-multiline="true" aria-readonly={locked}
    contentEditable={locked ? false : 'plaintext-only'} spellCheck={false}
    onInput={commit}
    onCompositionStart={() => { composing.current = true }}
    onCompositionEnd={() => { composing.current = false; commit() }} />
}
