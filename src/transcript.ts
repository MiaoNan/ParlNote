import { diffWords } from 'diff'

export type View = 'Original' | 'Corrections'
export type Intent = 'Correct' | 'Reformulate'
export type Span = { start: number; end: number }
export type Edit = Span & { intent: Intent; text: string }
type Final = { id: string; originalTranscript: string; timestampMs: number }
export type DocumentText = {
  text: string
  edits: Edit[]
  speech: (Final & { offset: number })[]
  removed: Edit[]
}

export function documentText(text = ''): DocumentText {
  return { text, edits: [], speech: [], removed: [] }
}

const words = new Intl.Segmenter('fr', { granularity: 'word' })
const sentences = new Intl.Segmenter('fr', { granularity: 'sentence' })

export function compare(original: string, corrected: string) {
  return diffWords(original.normalize(), corrected.normalize(), { intlSegmenter: words })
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
  const edits: Edit[] = [], removed = doc.removed.slice()
  for (const edit of doc.edits) {
    if (edit.end <= start) edits.push(edit)
    else if (edit.start >= end) edits.push({ ...edit, start: edit.start + delta, end: edit.end + delta })
    // A changed baseline invalidates only intersecting teaching marks.
    else removed.push(edit)
  }
  const speech = doc.speech.map(item => {
    if (item.offset < start) return item
    const offset = item.offset < end ? start : item.offset + delta
    return { ...item, offset }
  })
  return { text, edits, speech, removed }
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
  if (!cleared && text.normalize() !== baseline.normalize()) edits.push({ ...range, intent, text })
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

export type History = { doc: DocumentText; past: DocumentText[]; future: DocumentText[]; dismissed: Edit[] }
export type Action =
  | { type: 'speech'; result: Final }
  | { type: 'fix'; text: string; caret?: number }
  | { type: 'teach'; intent: Intent; text: string; caret: number }
  | { type: 'undo' | 'redo' | 'example' | 'clear' | 'dismiss' }

export function history(doc = documentText()): History {
  return { doc, past: [], future: [], dismissed: [] }
}

// Speech never consumes an undo step. Reapply just the finals received
// since a snapshot so undo/redo also preserves later dictation.
function restore(snapshot: DocumentText, current: DocumentText) {
  return current.speech.slice(snapshot.speech.length).reduce(append, snapshot)
}

export function transcript(state: History, action: Action): History {
  const { doc, past, future, dismissed } = state
  if (action.type === 'speech') return { ...state, doc: append(doc, action.result) }
  if (action.type === 'dismiss') return { ...state, dismissed: doc.removed }
  if (action.type === 'undo') {
    const last = past.at(-1)
    if (!last) return state
    return {
      doc: restore(last, doc), past: past.slice(0, -1), future: [...future, doc],
      // Redo can remove the restored feedback again, which needs a new notice.
      dismissed: dismissed.filter(edit => last.removed.includes(edit)),
    }
  }
  if (action.type === 'redo') {
    const last = future.at(-1)
    if (!last) return state
    return { ...state, doc: restore(last, doc), past: [...past, doc], future: future.slice(0, -1) }
  }
  const next = action.type === 'fix' ? fix(doc, action.text, action.caret)
    : action.type === 'teach' ? teach(doc, action.text, action.intent, action.caret)
    // Clearing the example is a request, so its feedback doesn't count as removed.
    : action.type === 'clear' ? { ...fix(doc, ''), removed: doc.removed }
    : { ...exampleDocument(), speech: doc.speech, removed: doc.removed }
  if (next === doc) return state
  return { ...state, doc: next, past: [...past.slice(-99), doc], future: [] }
}

// Each document carries what fixes have removed from it, so Undo and Redo
// also bring back the notice that belongs to that wording.
export function removalNotice({ doc, past, dismissed }: History) {
  const removed = doc.removed.filter(edit => !dismissed.includes(edit))
  if (!removed.length) return ''
  const corrections = removed.filter(edit => edit.intent === 'Correct').length
  const alternatives = removed.length - corrections
  const names = []
  if (corrections) names.push(corrections > 1 ? corrections + ' corrections' : 'a correction')
  if (alternatives) names.push(alternatives > 1 ? alternatives + ' alternatives' : 'an alternative')
  // Every keystroke is an undo step, so a long fix can outlast the history.
  const oldest = past[0] ?? doc
  const lost = removed.some(edit => oldest.removed.includes(edit))
  return `Removed ${names.join(' and ')}.` + (lost ? '' : ' Undo to restore.')
}
