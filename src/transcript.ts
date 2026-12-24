import { diffArrays } from 'diff'

export type View = 'Original' | 'Corrections'
export type Intent = 'Correct' | 'Reformulate'
export type Span = { start: number; end: number }
export type Edit = Span & { intent: Intent; text: string }
type Final = { id: string; originalTranscript: string; timestampMs: number }
export type DocumentText = {
  text: string
  edits: Edit[]
  speech: (Final & { offset: number })[]
}

export function documentText(text = ''): DocumentText {
  return { text, edits: [], speech: [] }
}

const words = new Intl.Segmenter('fr', { granularity: 'word' })
const sentences = new Intl.Segmenter('fr', { granularity: 'sentence' })

// Spaces of any width, breaking or not, count as the same space.
function spaced(text: string) {
  return text.replace(/\p{Zs}/gu, ' ')
}

// Texts that read the same are equal here, however their accents and spaces are stored.
function plain(text: string) {
  return spaced(text).normalize()
}

function sameSpace(a = '', b = '') {
  return /\s/.test(a) && spaced(a) === spaced(b)
}

// Split a changed stretch into its opening space, words and closing space, so
// each can be marked. A space that only comes with a word joins it: one beside
// an added or removed word, and one that a word or "?" needs but a comma doesn't.
function pieces(original: string, corrected: string) {
  const [a, b] = [original, corrected].map(text => /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!.slice(1))
  const join = (side: string[], at: number) => side.splice(at, 2, side[at] + side[at + 1])
  if (a[1] && b[1]) {
    const apart = (char = '') => /[\p{L}\p{M}\p{N}?!:;«»–—]/u.test(char)
    const swapped = (at: number) => apart(a[1].at(at)) !== apart(b[1].at(at))
    if (spaced(a[2] + b[2]) === ' ' && swapped(-1)) [a, b].forEach(side => join(side, 1))
    if (spaced(a[0] + b[0]) === ' ' && swapped(0)) [a, b].forEach(side => join(side, 0))
  } else {
    const [word, gap] = a[1] ? [a, b] : [b, a]
    join(word, word[0] && !gap[0] ? 0 : 1)
  }
  return [a, b]
}

// Match the words, then read everything between two matches from the raw texts.
// The kept and added parts always join to the corrected text exactly.
export function compare(original: string, corrected: string) {
  const parts: { value: string; added: boolean; removed: boolean }[] = []
  function push(value: string, added = false, removed = false) {
    const last = parts.at(-1)
    if (!added && !removed && last && !last.added && !last.removed) last.value += value
    else if (value) parts.push({ value, added, removed })
  }
  function between(from: string, to: string) {
    let start = 0, end = 0
    while (sameSpace(from[start], to[start])) start++
    const room = Math.min(from.length, to.length) - start
    while (end < room && sameSpace(from.at(-1 - end), to.at(-1 - end))) end++
    push(to.slice(0, start))
    const [removed, added] = pieces(from.slice(start, from.length - end), to.slice(start, to.length - end))
    for (const value of removed) push(value, false, true)
    for (const value of added) push(value, true)
    push(to.slice(to.length - end))
  }
  // The segmenter takes a narrow no-break space for part of a word.
  const [old, now] = [original, corrected].map(text =>
    [...words.segment(spaced(text))].filter(word => word.segment.trim()))
  let i = 0, j = 0, oldEnd = 0, newEnd = 0
  for (const run of diffArrays(old.map(word => plain(word.segment)), now.map(word => plain(word.segment)))) {
    if (run.removed) i += run.count
    else if (run.added) j += run.count
    else for (const last = i + run.count; i < last; i++, j++) {
      between(original.slice(oldEnd, old[i].index), corrected.slice(newEnd, now[j].index))
      oldEnd = old[i].index + old[i].segment.length
      newEnd = now[j].index + now[j].segment.length
      push(corrected.slice(now[j].index, newEnd))
    }
  }
  between(original.slice(oldEnd), corrected.slice(newEnd))
  return parts
}

export function time(ms: number) {
  const seconds = Math.floor(ms / 1000)
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  return parts.map(n => String(n).padStart(2, '0')).join(':')
}

// A browser final is a source record, not a visual or educational boundary.
function append(doc: DocumentText, result: Final): DocumentText {
  const phrase = result.originalTranscript.trim()
  if (!phrase) return doc
  const space = doc.text && !/[\s'’‑-]$/.test(doc.text) && !/^[.,…)’']/.test(phrase) ? ' ' : ''
  const offset = doc.text.length + space.length
  return {
    ...doc, text: doc.text + space + phrase,
    speech: [...doc.speech, { ...result, offset }],
  }
}

export function overlaps(a: Span, b: Span) {
  return a.start < b.end && b.start < a.end
}

// Browser selections and JS strings both use UTF-16 offsets. The selection
// hint disambiguates edits to repeated words, e.g. deleting the first "oui".
export function fix(doc: DocumentText, text: string, caret = text.length): DocumentText {
  const old = doc.text
  if (text === old) return doc
  let start = 0
  while (start < Math.min(caret, old.length, text.length) && old[start] === text[start]) start++
  let end = old.length
  const delta = text.length - old.length
  while (end > start && end + delta > start && old[end - 1] === text[end + delta - 1]) end--
  const edits: Edit[] = []
  for (const edit of doc.edits) {
    if (edit.end <= start) edits.push(edit)
    else if (edit.start >= end) edits.push({ ...edit, start: edit.start + delta, end: edit.end + delta })
    // A changed baseline invalidates only intersecting teaching marks.
  }
  const speech = doc.speech.map(item => {
    if (item.offset < start) return item
    const offset = item.offset < end ? start : item.offset + delta
    return { ...item, offset }
  })
  return { text, edits, speech }
}

// Reformulations are alternatives to the corrected wording. Never include
// other reformulations when reconstructing that wording.
export function correctedRange(doc: DocumentText, range: Span) {
  let cursor = range.start
  let result = ''
  for (const edit of doc.edits) {
    if (edit.intent !== 'Correct' || edit.start < range.start || edit.end > range.end) continue
    result += doc.text.slice(cursor, edit.start) + edit.text
    cursor = edit.end
  }
  return result + doc.text.slice(cursor, range.end)
}

export function annotate(doc: DocumentText, range: Span, intent: Intent, text: string): DocumentText {
  const original = doc.text.slice(range.start, range.end)
  if (!original.length) return doc
  const edits = doc.edits.filter(edit => edit.intent !== intent || !overlaps(range, edit))
  const cleared = intent === 'Reformulate' && !text.trim()
  const baseline = intent === 'Reformulate' ? correctedRange(doc, range) : original
  if (!cleared && plain(text) !== plain(baseline)) edits.push({ ...range, intent, text })
  return { ...doc, edits: edits.sort((a, b) => a.start - b.start) }
}

export function exampleDocument() {
  let doc = documentText("Le week-end dernier, je suis allé à Lyon avec des amis. Samedi matin, j'ai allé au marché du quartier. J'ai acheté beaucoup fruits et du fromage.\n\nEnsuite, on a pique-niqué au bord du Rhône. Le soir, on est allés à le cinéma. J'ai beaucoup aimé le film.")
  function mark(original: string, replacement: string, intent: Intent = 'Correct') {
    const start = doc.text.indexOf(original)
    doc = annotate(doc, { start, end: start + original.length }, intent, replacement)
  }
  mark("Samedi matin, j'ai allé au marché du quartier.", 'Samedi matin, je suis allé au marché du quartier.')
  mark("J'ai acheté beaucoup fruits et du fromage.", "J'ai acheté beaucoup de fruits et du fromage.")
  mark('Le soir, on est allés à le cinéma.', 'Le soir, on est allés au cinéma.')
  mark("J'ai beaucoup aimé le film.", "Le film m'a beaucoup plu.", 'Reformulate')
  return doc
}

export type Piece = Span & { edit?: Edit }
export type Passage = Span & { pieces: Piece[]; alternatives: Edit[]; timestampMs?: number }

// Both kinds of annotation are anchored to the same verified text. Project
// one editable layer at a time. A handout also includes the alternatives.
export function passages(doc: DocumentText, intent: Intent = 'Correct'): Passage[] {
  const parts: Passage[] = []
  let start = 0, editIndex = 0, source = -1, coveredUntil = 0
  const edits: Edit[] = []
  for (const sentence of sentences.segment(doc.text)) {
    const end = sentence.index + sentence.segment.length
    while (editIndex < doc.edits.length && doc.edits[editIndex].start < end) {
      const next = doc.edits[editIndex++]
      coveredUntil = Math.max(coveredUntil, next.end)
      edits.push(next)
    }
    if (end < coveredUntil) continue
    const pieces: Piece[] = []
    let cursor = start
    const alternatives = edits.filter(edit => edit.intent === 'Reformulate')
    for (const edit of edits) {
      if (intent === 'Correct' && edit.intent === 'Reformulate') continue
      if (intent === 'Reformulate' && edit.intent === 'Correct' && alternatives.some(alt => overlaps(alt, edit))) continue
      if (cursor < edit.start) pieces.push({ start: cursor, end: edit.start })
      pieces.push({ start: edit.start, end: edit.end, edit })
      cursor = edit.end
    }
    if (cursor < end) pieces.push({ start: cursor, end })
    while (source + 1 < doc.speech.length && doc.speech[source + 1].offset <= start) source++
    parts.push({ start, end, pieces, alternatives, timestampMs: doc.speech[source]?.timestampMs })
    edits.length = 0
    start = end
  }
  return parts
}

export function cleanText(doc: DocumentText, passage: Passage) {
  return passage.pieces.map(p => p.edit?.text ?? doc.text.slice(p.start, p.end)).join('')
}

// Resolve a replacement in the editable text to the matching sentence(s)
// in the verified baseline. A previous edit can be longer or shorter than
// its original, so the two documents have different character offsets.
export function teach(doc: DocumentText, text: string, intent: Intent, caret: number) {
  const parts = passages(doc, intent)
  const previous = parts.map(p => cleanText(doc, p))
  const old = previous.join('')
  if (old === text || !parts.length) return doc
  let start = 0
  while (start < Math.min(old.length, caret) && old[start] === text[start]) start++
  let end = old.length
  const delta = text.length - old.length
  while (end > start && end + delta > start && old[end - 1] === text[end + delta - 1]) end--

  let first = 0, left = 0
  while (first + 1 < parts.length && left + previous[first].length <= start) {
    // A space or an end mark typed where a sentence lost its ending goes back to it.
    if (start === end && left + previous[first].length === start && /[\s.!?…]/.test(text[start])) {
      const own = { start: parts[first].start, end: parts[first].end }
      const sentence = doc.text.slice(own.start, own.end)
      if (text.slice(left, start + delta) === sentence) return annotate(doc, own, intent, sentence)
      const [ending] = /[\s.!?…]*$/.exec(sentence)!
      if (sentence.trim() && !previous[first].endsWith(ending)) break
    }
    left += previous[first++].length
  }
  let last = first, right = left + previous[first].length
  while (right < end && last + 1 < parts.length) right += previous[++last].length
  const range = { start: parts[first].start, end: parts[last].end }
  let replacement = text.slice(left, right + delta)
  // Leave unchanged sentence separators outside the teaching mark.
  while (range.end > range.start && replacement && /\s/.test(doc.text[range.end - 1])
    && doc.text[range.end - 1] === replacement.at(-1)) {
    range.end--
    replacement = replacement.slice(0, -1)
  }
  return annotate(doc, range, intent, replacement)
}

export function handout(doc: DocumentText, only: boolean) {
  return passages(doc).filter(p => only
    ? p.pieces.some(piece => piece.edit) || p.alternatives.length > 0
    : doc.text.slice(p.start, p.end).trim())
}

export type History = { doc: DocumentText; past: DocumentText[]; future: DocumentText[] }
export type Action =
  | { type: 'speech'; result: Final }
  | { type: 'fix'; text: string; caret?: number }
  | { type: 'teach'; intent: Intent; text: string; caret: number }
  | { type: 'undo' | 'redo' | 'example' }

export function history(doc = documentText()): History {
  return { doc, past: [], future: [] }
}

// Speech never consumes an undo step. Reapply just the finals received
// since a snapshot so undo/redo also preserves later dictation.
function restore(snapshot: DocumentText, current: DocumentText) {
  return current.speech.slice(snapshot.speech.length).reduce(append, snapshot)
}

export function transcript(state: History, action: Action): History {
  const { doc, past, future } = state
  if (action.type === 'speech') return { ...state, doc: append(doc, action.result) }
  if (action.type === 'undo') {
    const last = past.at(-1)
    if (!last) return state
    return { doc: restore(last, doc), past: past.slice(0, -1), future: [...future, doc] }
  }
  if (action.type === 'redo') {
    const last = future.at(-1)
    if (!last) return state
    return { doc: restore(last, doc), past: [...past, doc], future: future.slice(0, -1) }
  }
  const next = action.type === 'fix' ? fix(doc, action.text, action.caret)
    : action.type === 'teach' ? teach(doc, action.text, action.intent, action.caret)
    : { ...exampleDocument(), speech: doc.speech }
  if (next === doc) return state
  return { doc: next, past: [...past.slice(-99), doc], future: [] }
}
