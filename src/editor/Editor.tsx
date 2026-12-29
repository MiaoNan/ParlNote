import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ArrowDown } from 'lucide-react'
import { movesWithText, moveWithText, positionNotes } from './annotations'
import { annotatedText } from '../comparison/PassageText'
import { across, changedRange, correctedText, draftOf, draftOver, finalText, type DocumentText, type Draft, type Edit, type Span, type View } from '../transcript/transcript'

// The field shows every line break twice. This is what to store after an edit there.
// Comparing the texts can take a pasted break for half of a shown one, so the
// replaced selection is used where it explains the edit.
function store(old: string, value: string, replaced: Span | null, caret: number) {
  const fits = replaced && value.length - old.length >= replaced.start - replaced.end
    && value.startsWith(old.slice(0, replaced.start)) && value.endsWith(old.slice(replaced.end))
  const { start, end } = fits ? replaced : changedRange(old, value, caret)
  // Removing either half of a displayed break removes the whole paragraph break.
  const before = old.slice(0, start).replace(/\n\n?/g, (part, at) =>
    part.length === 2 || (start === end && at === start - 1) ? '\n' : '')
    + value.slice(start, end + value.length - old.length)
  return { text: before + old.slice(end).replace(/\n\n?/g, part => part.length === 2 ? '\n' : ''), caret: before.length }
}

// Where the teacher was. The text field and the review replace each other, and the next one goes on there.
// The caret is counted without corrections. The scroll is a share, because marks make the text longer.
export type Place = { scroll: number; caret: number; focused: boolean }

const share = (el: HTMLElement) => {
  const room = el.scrollHeight - el.clientHeight
  return el.scrollTop <= 0 ? 0 : room - el.scrollTop < 24 ? 1 : el.scrollTop / room
}
const scrollTo = (el: HTMLElement, to: number) => { el.scrollTop = to * (el.scrollHeight - el.clientHeight) }

export function TranscriptField({ text, spoken, update, composing, place }: {
  text: string
  spoken: number
  place: React.RefObject<Place | null>
  update: (text: string, caret: number) => void
  composing: (active: boolean) => void
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  // A textarea has no paragraph styles. Only its displayed value doubles breaks.
  const display = text.replaceAll('\n', '\n\n')
  const initial = useRef(display)

  const replaced = useRef<Span | null>(null)
  // The field without the words that are being dragged, until they are dropped.
  const lifted = useRef<{ value: string; from: Span | null } | null>(null)
  const settling = useRef(false)
  const heard = useRef(spoken)

  // Change only what differs. Setting the whole text again takes a noticeable
  // moment in a long transcript, and Enter needs its second line break each time.
  function settleField(el: HTMLTextAreaElement, shown: string) {
    const { start, end, delta } = changedRange(el.value, shown, el.selectionEnd)
    const text = shown.slice(start, end + delta)
    // The command goes to the field with the focus. Dragged words can have taken it to another one.
    if (document.activeElement === el && text.length < 2000) {
      settling.current = true
      el.setSelectionRange(start, end)
      if (text) document.execCommand('insertText', false, text)
      else document.execCommand('delete')
      settling.current = false
      replaced.current = null
    }
    // The browser refuses this inside another such command.
    if (el.value !== shown) el.setRangeText(shown, 0, el.value.length, 'preserve')
  }

  function commitInput(el: HTMLTextAreaElement, type = '') {
    const { value, selectionEnd } = el
    const from = replaced.current, rest = lifted.current
    replaced.current = lifted.current = null
    if (type === 'deleteByDrag') {
      // Chrome drops the words next. A change to the field before that would lose the place.
      lifted.current = { value, from }
      setTimeout(() => {
        if (!lifted.current) return
        // They went somewhere else, so this was a deletion.
        lifted.current = null
        replaced.current = from
        commitInput(el)
      })
      return
    }
    if (value === display) return
    let next
    if (rest) {
      // Two edits, so the feedback between the old place and the new one stays.
      const without = store(display, rest.value, rest.from, rest.from?.start ?? 0)
      update(without.text, without.caret)
      next = store(rest.value, value, from, selectionEnd)
    } else next = store(display, value, from, selectionEnd)
    const shown = next.text.replaceAll('\n', '\n\n')
    if (shown !== value) {
      const caret = next.text.slice(0, next.caret).replaceAll('\n', '\n\n').length
      settleField(el, shown)
      el.setSelectionRange(caret, caret)
    }
    update(next.text, next.caret)
  }

  // Text leaves the field with the breaks it is stored with, so it comes back the same way.
  function carry({ value, selectionStart, selectionEnd }: HTMLTextAreaElement, data: DataTransfer) {
    data.setData('text/plain', value.slice(selectionStart, selectionEnd).replaceAll('\n\n', '\n'))
  }

  function copy(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (e.currentTarget.selectionStart === e.currentTarget.selectionEnd) return
    e.preventDefault()
    carry(e.currentTarget, e.clipboardData)
  }
  const [away, setAway] = useState(false)

  function follow() {
    const el = input.current!
    setAway(el.scrollHeight - el.clientHeight - el.scrollTop >= 24)
  }

  useLayoutEffect(() => {
    const el = input.current!
    const observer = new ResizeObserver(follow)
    observer.observe(el)
    if (place.current) {
      const { caret, focused, scroll } = place.current
      const at = text.slice(0, caret).replaceAll('\n', '\n\n').length
      el.setSelectionRange(at, at)
      if (focused) el.focus({ preventScroll: true })
      scrollTo(el, scroll)
    }
    const note = () => { replaced.current = { start: el.selectionStart, end: el.selectionEnd } }
    el.addEventListener('beforeinput', note)
    return () => {
      place.current = {
        caret: el.value.slice(0, el.selectionEnd).replaceAll('\n\n', '\n').length,
        focused: document.activeElement === el, scroll: share(el),
      }
      observer.disconnect()
      el.removeEventListener('beforeinput', note)
    }
  }, [])

  useLayoutEffect(() => {
    const el = input.current!
    const previous = el.value, speech = heard.current !== spoken
    heard.current = spoken
    if (display === previous) return follow()
    const { selectionStart, selectionEnd, selectionDirection, scrollTop } = el
    const atBottom = el.scrollHeight - el.clientHeight - scrollTop < 24
    const reading = document.activeElement === el && (selectionStart !== selectionEnd || selectionEnd < previous.length)
    if (speech && display.startsWith(previous)) {
      // Change only the tail, without assigning .value over the teacher's selection.
      el.setRangeText(display.slice(previous.length), previous.length, previous.length, 'preserve')
      if (document.activeElement === el) el.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
      else el.setSelectionRange(display.length, display.length)
      el.scrollTop = atBottom && !reading ? el.scrollHeight : scrollTop
    } else {
      // A teacher undo/redo can replace display anywhere. The caret goes to the change, as in any text field.
      const { end, delta } = changedRange(previous, display)
      el.value = display
      el.setSelectionRange(end + delta, end + delta)
      el.scrollTop = scrollTop
      // Only the focus brings a caret into view here.
      if (document.activeElement === el) {
        el.blur()
        el.focus()
      }
    }
    follow()
  }, [display])

  return <div className="writing">
    <textarea ref={input} aria-label="Transcript" className="manuscript"
      defaultValue={initial.current} placeholder="Start recording or type here…"
      onCopy={copy}
      onCut={e => {
        copy(e)
        if (e.defaultPrevented) document.execCommand('delete')
      }}
      onDragStart={e => carry(e.currentTarget, e.dataTransfer)}
      onScroll={follow}
      onCompositionStart={() => composing(true)}
      onCompositionEnd={e => {
        // The selection noted last is that of the unfinished word.
        replaced.current = null
        commitInput(e.currentTarget)
        composing(false)
      }}
      // React's onChange misses an edit that returns to the text from before setRangeText.
      onInput={e => {
        // Dropped words stay selected. The hint is where new text ends.
        const { isComposing, inputType } = e.nativeEvent as InputEvent
        if (!isComposing && !settling.current) commitInput(e.currentTarget, inputType)
      }} />
    {away && <button className="secondary jump" onClick={() => {
      const el = input.current!
      el.scrollTop = el.scrollHeight
      el.focus({ preventScroll: true })
      el.setSelectionRange(el.value.length, el.value.length)
    }}><ArrowDown size={15} />Jump to latest</button>}
  </div>
}

// Only the teacher's current wording participates in editing. Deleted words,
// original alternatives and labels are presentation, never input.
function readText(fragment: DocumentFragment) {
  for (const node of fragment.querySelectorAll('[data-static]')) node.remove()
  return fragment.textContent ?? ''
}

function textOffset(root: HTMLElement, node: Node, offset: number) {
  const prefix = document.createRange()
  prefix.selectNodeContents(root)
  prefix.setEnd(node, offset)
  return readText(prefix.cloneContents()).length
}

function caretOffset(root: HTMLElement) {
  const selection = window.getSelection()
  if (!selection?.focusNode || !root.contains(selection.focusNode)) return null
  return textOffset(root, selection.focusNode, selection.focusOffset)
}

function selectedSpan(root: HTMLElement): Span | null {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return null
  const range = selection.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return null
  const start = textOffset(root, range.startContainer, range.startOffset)
  const end = textOffset(root, range.endContainer, range.endOffset)
  return start < end ? { start, end } : null
}

// A position between two nodes is the end of the first, unless a range opens
// there. Then it's the start of the second.
export function locate(root: HTMLElement, position: number, opening = false): [Node, number] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let last: Node | null = null
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('[data-static]')) continue
    last = node
    const length = node.textContent?.length ?? 0
    if (opening ? position < length : position <= length) return [node, position]
    position -= length
  }
  return [last ?? root, last?.textContent?.length ?? root.childNodes.length]
}

function placeCaret(root: HTMLElement, position: number) {
  window.getSelection()?.collapse(...locate(root, position))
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
  let edge: Node = node
  while (!edge.nextSibling && edge.parentElement?.matches('ins, .rewrite-source')) edge = edge.parentElement
  const after = node instanceof Text ? edge.nextSibling : node.childNodes[selection.focusOffset]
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

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max))
}

// A key that opens or closes the window may still be down when the focus moves.
// Its repeats are not meant for the text that gets them.
function dropRepeats() {
  window.addEventListener('keydown', function drop(event) {
    if (!event.repeat) return window.removeEventListener('keydown', drop, true)
    event.preventDefault()
    event.stopPropagation()
  }, true)
}

// Floats over the page, so opening it never moves the transcript.
function Reformulation({ draft, field, surface, input, begin, close, cancel }: {
  draft: Draft
  field: React.RefObject<HTMLDivElement | null>
  surface: React.RefObject<HTMLDivElement | null>
  input: React.RefObject<HTMLTextAreaElement | null>
  begin: () => void
  close: (next?: EventTarget | null) => void
  cancel: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)

  function sourceRange() {
    const range = document.createRange()
    range.setStart(...locate(field.current!, draft.range.start, true))
    range.setEnd(...locate(field.current!, draft.range.end))
    return range
  }

  function place() {
    const el = panel.current!, text = surface.current!, gap = 8
    const { clientWidth, clientHeight } = document.documentElement
    const { offsetHeight: height } = el, { scrollTop } = text
    const area = text.getBoundingClientRect()
    const target = sourceRange().getBoundingClientRect()
    const topAt = (scroll: number) => {
      const moved = scrollTop - scroll
      const below = clamp(target.bottom + moved, area.top, area.bottom) + gap
      const above = clamp(target.top + moved, area.top, area.bottom) - gap - height
      return clamp(below + height + gap <= clientHeight ? below : above, gap, clientHeight - height - gap)
    }
    const top = topAt(scrollTop)
    el.style.top = top + 'px'
    el.style.left = clamp(target.left, gap, clientWidth - el.offsetWidth - gap) + 'px'
    // It follows the text, and turns where the text passes an edge or the window changes sides.
    const turns = [
      target.bottom - area.top, target.bottom - area.bottom, target.bottom,
      target.top - area.top, target.top - area.bottom, target.top - clientHeight,
      target.bottom + height + 2 * gap - clientHeight, target.top - height - 2 * gap,
    ].flatMap(moved => [scrollTop + moved - .01, scrollTop + moved + .01])
    moveWithText(el, text, scroll => topAt(scroll) - top, [scrollTop, ...turns])
  }

  function scrolled(event: Event) {
    if (event.target !== surface.current || !movesWithText(panel.current!)) place()
  }

  useLayoutEffect(() => {
    const el = input.current!
    place()
    el.setSelectionRange(draft.caret, draft.caret)
    el.focus()
    CSS.highlights.set('reformulating', new Highlight(sourceRange()))
    // A notice above the transcript moves it by making it shorter or the page longer.
    const resized = new ResizeObserver(place)
    resized.observe(document.body)
    resized.observe(surface.current!)
    resized.observe(field.current!)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', scrolled, true)
    // On its way the window may be between two pixels, which blurs it. At rest it is placed exactly.
    window.addEventListener('scrollend', place, true)
    // Printing from the browser does not move focus, so Export asks for the text.
    const save = () => close()
    window.addEventListener('savedraft', save)
    return () => {
      resized.disconnect()
      CSS.highlights.delete('reformulating')
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('scrollend', place, true)
      window.removeEventListener('savedraft', save)
    }
  }, [])

  return <div ref={panel} className="reformulation" role="dialog" aria-label="Reformulation"
    onMouseDown={e => { if (e.target !== input.current) e.preventDefault() }}
    onBlur={e => {
      // Switching to another browser window blurs the box but leaves it active.
      if (document.activeElement !== e.target && !e.currentTarget.contains(e.relatedTarget)) {
        close(e.relatedTarget)
      }
    }}
    onKeyDown={e => {
      e.stopPropagation() // Undo in the box is its own, not the lesson's.
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) cancel()
    }}>
    <span className="alt-label">Reformulation</span>
    <div className="selection-preview">{draft.source}</div>
    <textarea ref={input} aria-label="Reformulation text" spellCheck={false}
      defaultValue={draft.text}
      onInput={() => {
        begin()
        place()
      }}
      onKeyDown={e => {
        if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
        e.preventDefault()
        close()
      }} />
    <div className="reformulation-actions">
      <span>Enter to save, Esc to cancel</span>
      <button type="button" className="link" onClick={cancel}>Cancel</button>
      <button className="primary" onClick={() => close()}>Done</button>
    </div>
  </div>
}

export function Review({ doc, view, previewing, update, begin, reformulate, place }: {
  doc: DocumentText; view: View; previewing: boolean
  place: React.RefObject<Place | null>
  update: (text: string, caret: number) => void
  // The first key of an alternative. Reading one is not an edit.
  begin: () => void
  reformulate: (range: Span, text: string) => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const cleanPreview = previewing && view !== 'Markup'
  const notes = cleanPreview ? [] : doc.edits.filter(edit => edit.intent === 'Reformulate')
  const composing = useRef(false)
  const composedOver = useRef<Span | null>(null)
  const selecting = useRef(false)
  const typed = useRef<{ value: string; caret: number } | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const discarded = useRef(false)
  const drawn = useRef<{ doc: DocumentText; text: string; view: View; locked: boolean } | null>(null)
  // Where the caret goes when the review gets the focus. It has none before.
  const remembered = useRef<number | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [pressed, setPressed] = useState(false)
  const locked = previewing

  useLayoutEffect(() => {
    if (locked) return
    const el = field.current!
    function beforeInput(event: InputEvent) {
      protectMarkers(event)
      if (/^insert(LineBreak|Paragraph)$/.test(event.inputType)) return insert(event, '\n')
      if (event.inputType !== 'insertText' && event.inputType !== 'insertFromPaste') return
      const typed = event.data ?? event.dataTransfer?.getData('text/plain')
      const selection = chosenSpan()
      const next = typed && selection && draftOver(doc, selection, typed)
      if (!next) {
        if (typed && event.inputType === 'insertFromPaste') insert(event, typed.replace(/\r\n?/g, '\n'))
        return
      }
      event.preventDefault()
      begin()
      open(next)
    }
    el.addEventListener('beforeinput', beforeInput)
    document.addEventListener('selectionchange', noteSelection)
    return () => {
      el.removeEventListener('beforeinput', beforeInput)
      document.removeEventListener('selectionchange', noteSelection)
    }
  }, [doc, locked])

  // Whatever closes the window saves it, even recording taking over the review.
  useLayoutEffect(() => {
    if (!draft) return
    const el = input.current!
    discarded.current = false
    return () => { if (!discarded.current) reformulate(draft.range, el.value) }
  }, [draft])

  useLayoutEffect(() => {
    if (pressed) return
    const el = field.current!
    const text = correctedText(doc), old = drawn.current ?? { text, view, locked }
    drawn.current = { doc, text, view, locked }
    const switched = old.view !== view || old.locked !== locked
    // Undo and Redo change the wording without a key in it. The caret goes to the change.
    const jumped = !typed.current && !switched && old.text !== text
    const { end, delta } = changedRange(old.text, text)
    const caret = typed.current ? settle(typed.current, text) : jumped ? end + delta : caretOffset(el)
    typed.current = null
    // The text of the preview is not the one the caret was in.
    if (locked && !old.locked) remembered.current = caret
    const viewport = surface.current!
    const top = viewport.scrollTop, before = share(viewport)
    redraw()
    if (!locked && caret !== null && document.activeElement === el) placeCaret(el, caret)
    if (switched) scrollTo(viewport, before)
    else viewport.scrollTop = top
    if (jumped && document.activeElement === el) reveal()
  }, [doc, view, locked, pressed])

  useLayoutEffect(() => {
    const el = field.current!
    if (place.current) {
      remembered.current = across(doc, place.current.caret, true)
      if (place.current.focused) el.focus({ preventScroll: true })
      // In development this runs twice, and the second time the caret is there already.
      if (document.activeElement === el) remembered.current = null
      scrollTo(surface.current!, place.current.scroll)
    }
    return () => {
      const at = el.isContentEditable ? caretOffset(el) : null
      place.current = {
        caret: at === null ? remembered.current ?? 0 : across(drawn.current!.doc, at, false),
        focused: document.activeElement === el, scroll: share(surface.current!),
      }
    }
  }, [])

  function reveal() {
    const viewport = surface.current!, area = viewport.getBoundingClientRect()
    const range = document.createRange()
    const caret = caretOffset(field.current!)!
    // The letter before the caret. A caret beside a line break has no place of its own.
    range.setStart(...locate(field.current!, Math.max(0, caret - 1), true))
    range.setEnd(...locate(field.current!, caret))
    const rect = range.getBoundingClientRect()
    if (rect.top < area.top || rect.bottom > area.bottom) viewport.scrollTop += rect.top - area.top - area.height / 2
  }

  function redraw() {
    const root = field.current!
    if (cleanPreview) root.textContent = finalText(doc).replaceAll('\n', '\n\n')
    else root.replaceChildren(annotatedText(doc, notes))
    positionNotes(field.current!, layer.current!)
  }

  useLayoutEffect(() => {
    const el = field.current!, overlay = layer.current!
    const layout = () => positionNotes(el, overlay)
    const observer = new ResizeObserver(layout)
    observer.observe(el)
    document.fonts.addEventListener('loadingdone', layout)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', layout)
    }
  }, [])

  function noteSelection() {
    selecting.current = window.getSelection()?.isCollapsed === false
  }

  // The accent menu on a Mac selects the letter at the caret and replaces it at
  // once. That's typing, so one selected letter counts only if it was seen before.
  function chosenSpan() {
    const span = selectedSpan(field.current!)
    return span && (selecting.current || span.end - span.start > 1) ? span : null
  }

  // Render before the next key arrives, so that it lands in the text box.
  function open(next: Draft) {
    flushSync(() => setDraft(next))
  }

  // Focus returns to the transcript unless it's on its way to something else.
  function close(next?: EventTarget | null) {
    const el = field.current!
    flushSync(() => setDraft(null))
    if (next === null || (next instanceof Node && next !== el && next.isConnected)) return
    dropRepeats()
    remembered.current = null
    el.focus({ preventScroll: true })
    placeCaret(el, draft!.range.end)
  }

  function cancel() {
    discarded.current = true
    close()
  }

  // At the very end, Chrome adds a second line break to show the first, and can
  // lose the caret after a paste. A break over a selection can double too.
  function insert(event: InputEvent, text: string) {
    const el = field.current!, at = caretOffset(el)
    const previous = correctedText(doc)
    const { start, end } = selectedSpan(el) ?? { start: at, end: at }
    if (start === null || end === null || start === end && end < previous.length) return
    event.preventDefault()
    const value = previous.slice(0, start) + text + previous.slice(end), caret = start + text.length
    if (value === previous) return placeCaret(el, caret)
    typed.current = { value, caret }
    flushSync(() => update(value, caret))
    if (end === previous.length) surface.current!.scrollTop = surface.current!.scrollHeight
  }

  function commit() {
    if (locked) return
    // The document waits for the finished accent. The text on screen may already have a line more.
    if (composing.current) return positionNotes(field.current!, layer.current!)
    const el = field.current!
    const range = document.createRange()
    range.selectNodeContents(el)
    const value = readText(range.cloneContents())
    const caret = caretOffset(el) ?? value.length
    // Some engines omit beforeinput ranges for a cut or a deletion. Restore
    // damaged decorations even if the underlying text didn't change.
    const previous = correctedText(doc)
    if (value === previous) {
      redraw()
      placeCaret(el, caret)
      return
    }
    typed.current = { value, caret }
    update(value, caret)
  }

  function editAlternative(event: React.SyntheticEvent) {
    if (locked) return
    const line = (event.target as Element).closest<HTMLElement>('.alternative[data-start]')
    if (!line) return
    event.preventDefault()
    if (draft) {
      close()
      // Saving redrew the lines, or replaced this one.
      layer.current!.querySelector<HTMLElement>(`[data-start="${line.dataset.start}"]`)?.click()
      return
    }
    dropRepeats()
    const note = notes.find(edit => edit.start === Number(line.dataset.start))
    if (note) open(draftOf(doc, note))
  }

  // Leaving the window saves it, and redrawing the text at once would end the
  // selection being dragged. So wait for the release of the button, which never
  // comes when a context menu opens.
  function press(event: React.MouseEvent) {
    if (!locked) remembered.current = null
    if (!draft) return
    const el = field.current!
    const menu = event.button !== 0 || event.ctrlKey
    setPressed(!menu)
    close()
    if (menu) return
    window.addEventListener('mouseup', () => {
      const { anchorNode, anchorOffset } = window.getSelection()!
      const anchor = el.contains(anchorNode) ? textOffset(el, anchorNode!, anchorOffset) : null
      flushSync(() => setPressed(false))
      const { focusNode, focusOffset } = window.getSelection()!
      if (anchor !== null) window.getSelection()!.setBaseAndExtent(...locate(el, anchor), focusNode!, focusOffset)
    }, { once: true })
  }

  return <div className="writing annotated">
    {/* One native scroll surface keeps annotations aligned even during elastic overscroll. */}
    <div className="review-surface" ref={surface}>
      <div ref={field} className="manuscript review" role="textbox"
        aria-label="Transcript" aria-multiline="true" aria-readonly={locked}
        contentEditable={locked ? false : 'plaintext-only'} spellCheck={false}
        onInput={commit}
        onMouseDown={press}
        onDrop={() => { remembered.current = null }}
        onFocus={() => {
          if (remembered.current === null) return
          placeCaret(field.current!, remembered.current)
          remembered.current = null
          reveal()
        }}
        onKeyDown={noteSelection}
        onCompositionStart={() => {
          composing.current = true
          composedOver.current = chosenSpan()
        }}
        onCompositionEnd={e => {
          composing.current = false
          const selection = composedOver.current
          const next = selection && draftOver(doc, selection, e.data)
          if (!next) return commit()
          // The composition can't be cancelled, so put back what it replaced.
          redraw()
          if (!e.data) return placeCaret(field.current!, selection.end)
          begin()
          open(next)
        }} />
      <div className="notes" ref={layer}
        onMouseDown={e => {
          if (draft && e.button === 0 && !e.ctrlKey) editAlternative(e)
          else if (draft) close()
        }}
        onClick={e => {
          // Switching directly between two notes was already handled on press.
          if (!draft || !e.detail) editAlternative(e)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') editAlternative(e)
        }}>
        {notes.map(note => <span className="alternative" data-start={note.start} key={note.start}
          data-editing={draft && note.start >= draft.range.start && note.start < draft.range.end || undefined}
          role={locked ? undefined : 'button'} tabIndex={locked || draft ? undefined : 0}
          title={locked ? undefined : 'Edit reformulation'}
          onFocus={event => {
            const el = surface.current!, area = el.getBoundingClientRect()
            const rect = event.currentTarget.getBoundingClientRect()
            if (rect.top < area.top) el.scrollTop += rect.top - area.top - 42
            else if (rect.bottom > area.bottom) el.scrollTop += rect.bottom - area.bottom + 8
          }}>
          <span className="rewritten">{note.text}</span>
        </span>)}
      </div>
    </div>
    {draft && <Reformulation draft={draft} field={field} surface={surface} input={input} begin={begin} close={close} cancel={cancel} />}
  </div>
}
