import { diffWords } from 'diff'

export type View = 'Original' | 'Corrections'
type Intent = 'Correct' | 'Reformulate'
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

export function compare(original: string, corrected: string) {
  // On a blank line, jsdiff would strike out the line break to add the words.
  const baseline = corrected.trim() && !original.trim() ? '' : original
  return diffWords(baseline.normalize(), corrected.normalize(), { intlSegmenter: words })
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
// Typed text ends at the caret, so it starts its own length before it.
export function fix(doc: DocumentText, text: string, caret = text.length): DocumentText {
  const old = doc.text
  if (text === old) return doc
  const delta = text.length - old.length
  let start = 0
  while (start < Math.min(caret - Math.max(delta, 0), old.length, text.length) && old[start] === text[start]) start++
  let end = old.length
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
function correctedRange(doc: DocumentText, range: Span) {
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
  const { start, end } = range
  let baseline = doc.text.slice(start, end)
  if (!baseline) return doc
  if (intent === 'Reformulate') {
    text = text.trim()
    // The sentence can have grown past the range of its alternative.
    baseline = passages(doc).filter(part => overlaps(part, range)).map(part => cleanText(doc, part)).join('').trim()
  }
  const cleared = intent === 'Reformulate' && !text
  const added = cleared || text.normalize() === baseline.normalize() ? [] : [{ start, end, intent, text }]
  const replaced = doc.edits.filter(edit => edit.intent === intent && overlaps(range, edit))
  if (replaced.length === added.length
    && replaced.every(edit => edit.start === start && edit.end === end && edit.text === text)) return doc
  const edits = [...doc.edits.filter(edit => !replaced.includes(edit)), ...added]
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

// Both kinds of annotation are anchored to the same verified text. The
// corrected wording is the editable layer. Alternatives sit beside it.
export function passages(doc: DocumentText): Passage[] {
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
      if (edit.intent === 'Reformulate') continue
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

// Leave unchanged sentence separators outside the teaching mark. Words typed
// on a blank line keep one, because an edit needs some text to hold on to.
function trimSeparators(doc: DocumentText, range: Span, text: string) {
  while (range.end > range.start + 1 && text && /\s/.test(doc.text[range.end - 1])
    && doc.text[range.end - 1] === text.at(-1)) {
    range.end--
    text = text.slice(0, -1)
  }
  return text
}

// Resolve a replacement in the editable text to the matching sentence(s)
// in the verified baseline. A previous edit can be longer or shorter than
// its original, so the two documents have different character offsets.
export function teach(doc: DocumentText, text: string, caret: number) {
  const parts = passages(doc)
  const previous = parts.map(p => cleanText(doc, p))
  const old = previous.join('')
  if (old === text || !parts.length) return doc
  const delta = text.length - old.length
  let start = 0
  while (start < Math.min(old.length, caret - Math.max(delta, 0)) && old[start] === text[start]) start++
  let end = old.length
  while (end > start && end + delta > start && old[end - 1] === text[end + delta - 1]) end--

  let first = 0, left = 0
  while (first + 1 < parts.length && left + previous[first].length <= start) {
    left += previous[first++].length
  }
  let last = first, right = left + previous[first].length
  while (right < end && last + 1 < parts.length) right += previous[++last].length
  const range = { start: parts[first].start, end: parts[last].end }
  const edits = doc.edits.filter(edit => edit.intent !== 'Correct' || !overlaps(range, edit))
  const replacement = trimSeparators(doc, range, text.slice(left, right + delta))
  return annotate({ ...doc, edits }, range, 'Correct', replacement)
}

// An alternative being written: the verified sentences it belongs to, where
// their corrected wording sits in the editable text, and the text to start from.
export type Draft = { range: Span; wording: Span; text: string; caret: number }

function wordings(doc: DocumentText) {
  let offset = 0
  return passages(doc).map(passage => {
    const text = cleanText(doc, passage)
    const start = offset
    offset += text.length
    return { passage, start, end: start + text.trimEnd().length }
  })
}

// Text typed over a selection starts from the whole corrected sentence(s).
// The selection is measured in the editable text, like the caret in teach().
export function draftOver(doc: DocumentText, selection: Span, typed: string): Draft | null {
  const touched = wordings(doc).filter(part => part.start < part.end && overlaps(part, selection))
  if (!touched.length) return null
  const wording = { start: touched[0].start, end: touched.at(-1)!.end }
  const range = { start: touched[0].passage.start, end: touched.at(-1)!.passage.end }
  const corrected = correctedRange(doc, range).trimEnd()
  // Words typed on a blank line hold on to a line break, so keep whole corrections.
  const held = doc.edits.filter(edit => edit.intent === 'Correct' && overlaps(range, edit)).at(-1)?.end ?? 0
  while (range.end > held && /\s/.test(doc.text[range.end - 1])) range.end--
  const before = corrected.slice(0, Math.max(0, selection.start - wording.start))
    + typed.replace(/\r\n?/g, '\n')
  const after = corrected.slice(Math.min(selection.end, wording.end) - wording.start)
  return { range, wording, text: before + after, caret: before.length }
}

export function draftOf(doc: DocumentText, alternative: Edit): Draft {
  const { start, end } = wordings(doc).find(part => part.passage.alternatives.includes(alternative))!
  const { text } = alternative
  return { range: alternative, wording: { start, end }, text, caret: text.length }
}

export function handout(doc: DocumentText) {
  return passages(doc).filter(p => p.alternatives.length > 0
    || (doc.text.slice(p.start, p.end) + cleanText(doc, p)).trim())
}

export type History = { doc: DocumentText; past: DocumentText[]; future: DocumentText[] }
export type Action =
  | { type: 'speech'; result: Final }
  | { type: 'fix'; text: string; caret?: number }
  | { type: 'teach'; text: string; caret: number }
  | { type: 'reformulate'; range: Span; text: string }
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
    : action.type === 'teach' ? teach(doc, action.text, action.caret)
    : action.type === 'reformulate' ? annotate(doc, action.range, 'Reformulate', action.text)
    : { ...exampleDocument(), speech: doc.speech }
  if (next === doc) return state
  return { doc: next, past: [...past.slice(-99), doc], future: [] }
}
