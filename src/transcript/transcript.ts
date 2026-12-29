import { examples } from './examples'
import { plain } from '../comparison/compare'

export type View = 'Original' | 'Corrections' | 'Markup'
type Intent = 'Correct' | 'Reformulate'
export type Span = { start: number; end: number }
// Corrections refer to the verified transcript. Reformulations refer to the
// corrected text, including words inserted by a correction.
export type Edit = Span & { intent: Intent; text: string }
type Final = { id: string; originalTranscript: string; timestampMs: number }
export type DocumentText = {
  text: string
  edits: Edit[]
  speech: (Final & Span)[]
  removed: Edit[]
}

export function documentText(text = ''): DocumentText {
  return { text, edits: [], speech: [], removed: [] }
}

const sentences = new Intl.Segmenter('fr', { granularity: 'sentence' })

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
  const start = doc.text.length + space.length
  const text = doc.text + space + phrase
  return { ...doc, text, speech: [...doc.speech, { ...result, start, end: text.length }] }
}

export function overlaps(a: Span, b: Span) {
  return a.start < b.end && b.start < a.end
}

type VerifiedFix = { raw: Span; range: Span }

// Browser selections and JS strings both use UTF-16 offsets. The selection
// hint disambiguates edits to repeated words, e.g. deleting the first "oui".
// Typed text ends at the caret, so it starts its own length before it.
export function fix(doc: DocumentText, text: string, caret = text.length, verified?: VerifiedFix): DocumentText {
  const old = doc.text
  if (text === old) return doc
  const { start, end, delta } = changedRange(old, text, caret)
  const edits: Edit[] = [], removed = doc.removed.slice()
  let offset = 0
  for (const edit of doc.edits) {
    if (edit.intent === 'Reformulate') continue
    if (edit.end <= start) {
      edits.push(edit)
      offset += edit.text.length - (edit.end - edit.start)
    } else if (edit.start >= end) edits.push({ ...edit, start: edit.start + delta, end: edit.end + delta })
    else if (verified) {
      // The suggestion targets unchanged words inside a sentence-level mark.
      // Make the same splice on both sides so only the teacher's changes remain.
      const { raw, range } = verified
      const at = range.start - edit.start - offset
      const until = at + range.end - range.start
      if (raw.start < edit.start || raw.end > edit.end || at < 0 || until > edit.text.length
        || edit.text.slice(at, until) !== old.slice(raw.start, raw.end)) return doc
      const replacement = text.slice(raw.start, raw.end + delta)
      edits.push({ ...edit, end: edit.end + delta, text: edit.text.slice(0, at) + replacement + edit.text.slice(until) })
    } else removed.push(edit)
  }
  // A phrase is often selected together with the space beside it.
  const cut = old.slice(start, end)
  const from = end - cut.trimStart().length, to = start + cut.trimEnd().length
  const speech = doc.speech.map(item => {
    // Words that replace part of a phrase, or land inside it, belong to it.
    if (overlaps(item, { start: from, end: to }) && item.start <= from && item.end >= to) {
      return { ...item, start: Math.min(item.start, start), end: Math.max(item.end, end) + delta }
    }
    return {
      ...item,
      start: item.start < start ? item.start : Math.max(item.start, end) + delta,
      end: item.end > end ? item.end + delta : Math.min(item.end, start),
    }
  })
  const shift = verified ? verified.range.start - verified.raw.start : offset
  return moveAlternatives(doc, { text, edits, speech, removed }, caret + shift, true)
}

function applyEdits(text: string, edits: Edit[], intent: Intent) {
  let cursor = 0, result = ''
  for (const edit of edits) {
    if (edit.intent !== intent) continue
    result += text.slice(cursor, edit.start) + edit.text
    cursor = edit.end
  }
  return result + text.slice(cursor)
}

export function correctedText(doc: DocumentText) {
  return applyEdits(doc.text, doc.edits, 'Correct')
}

// Reformulation offsets refer to the corrected wording.
export function finalText(doc: DocumentText) {
  return applyEdits(correctedText(doc), doc.edits, 'Reformulate')
}

// Track the same selection through changes to the corrected text. At either
// boundary newly typed words belong outside the selection. A transcript fix
// invalidates intersecting feedback, as it does for grammar corrections.
function moveAlternatives(doc: DocumentText, next: DocumentText, caret?: number, fixing = false) {
  const alternatives = doc.edits.filter(edit => edit.intent === 'Reformulate')
  if (!alternatives.length) return next
  const before = correctedText(doc), after = correctedText(next)
  const { start, end, delta } = changedRange(before, after, caret)
  const edits = next.edits.filter(edit => edit.intent === 'Correct')
  for (const edit of alternatives) {
    if (edit.end <= start) edits.push(edit)
    else if (edit.start >= end) edits.push({ ...edit, start: edit.start + delta, end: edit.end + delta })
    else if (fixing) next.removed.push(edit)
    else {
      const left = Math.min(edit.start, start)
      const right = Math.max(edit.end, end) + delta
      if (after.slice(left, right).trim()) edits.push({ ...edit, start: left, end: right })
    }
  }
  return { ...next, edits }
}

export function changedRange(old: string, text: string, caret = text.length) {
  const delta = text.length - old.length
  let start = 0
  while (start < Math.min(old.length, caret - Math.max(delta, 0)) && old[start] === text[start]) start++
  let end = old.length
  while (end > start && end + delta > start && old[end - 1] === text[end + delta - 1]) end--
  return { start, end, delta }
}

// The same place in the corrected wording, or back in the transcript.
export function across(doc: DocumentText, at: number, corrected: boolean) {
  let shift = 0
  for (const edit of doc.edits) {
    if (edit.intent !== 'Correct') continue
    const old = doc.text.slice(edit.start, edit.end)
    const [from, to] = corrected ? [old, edit.text] : [edit.text, old]
    const inside = at - edit.start - (corrected ? 0 : shift)
    if (inside <= 0) break
    if (inside < from.length) {
      // A correction can hold a whole sentence of which one word changed.
      const { start, end, delta } = changedRange(from, to)
      return edit.start + (corrected ? shift : 0) + (inside <= start ? inside : inside >= end ? inside + delta : start)
    }
    shift += edit.text.length - old.length
  }
  return corrected ? at + shift : at - shift
}

export function annotate(doc: DocumentText, range: Span, intent: Intent, text: string, caret?: number, replace = range): DocumentText {
  const { start, end } = range
  let baseline = (intent === 'Reformulate' ? correctedText(doc) : doc.text).slice(start, end)
  if (!baseline) return doc
  if (intent === 'Reformulate') {
    text = text.trim()
    baseline = baseline.trim()
  }
  const cleared = intent === 'Reformulate' && !text
  const added = cleared || plain(text) === plain(baseline) ? [] : [{ start, end, intent, text }]
  const replaced = doc.edits.filter(edit => edit.intent === intent && overlaps(replace, edit))
  if (replaced.length === added.length
    && replaced.every(edit => edit.start === start && edit.end === end && edit.text === text)) return doc
  const edits = [...doc.edits.filter(edit => !replaced.includes(edit)), ...added]
  const next = { ...doc, edits: edits.sort((a, b) => a.start - b.start) }
  return intent === 'Correct' ? moveAlternatives(doc, next, caret) : next
}

export function exampleDocument(example = examples[0]) {
  let doc = documentText(example.answer)
  for (const [original, replacement, intent = 'Correct'] of example.marks) {
    const start = (intent === 'Correct' ? doc.text : correctedText(doc)).indexOf(original)
    doc = annotate(doc, { start, end: start + original.length }, intent, replacement)
  }
  return doc
}

export type Piece = Span & { edit?: Edit }
export type Passage = Span & { pieces: Piece[]; alternatives: Edit[]; timestampMs?: number }

// A reformulation belongs to the passage where its selection starts. It
// never changes the sentence boundaries used for teaching edits.
export function passages(doc: DocumentText): Passage[] {
  const parts: Passage[] = []
  const corrections = doc.edits.filter(edit => edit.intent === 'Correct')
  const notes = doc.edits.filter(edit => edit.intent === 'Reformulate')
  let note = 0, offset = 0
  let start = 0, editIndex = 0, source = 0, coveredUntil = 0
  const edits: Edit[] = []
  for (const sentence of sentences.segment(doc.text)) {
    const end = sentence.index + sentence.segment.length
    while (editIndex < corrections.length && corrections[editIndex].start < end) {
      const next = corrections[editIndex++]
      coveredUntil = Math.max(coveredUntil, next.end)
      edits.push(next)
    }
    if (end < coveredUntil) continue
    const pieces: Piece[] = []
    let cursor = start
    const alternatives: Edit[] = []
    offset += end - start
    for (const edit of edits) {
      offset += edit.text.length - (edit.end - edit.start)
      if (cursor < edit.start) pieces.push({ start: cursor, end: edit.start })
      pieces.push({ start: edit.start, end: edit.end, edit })
      cursor = edit.end
    }
    if (cursor < end) pieces.push({ start: cursor, end })
    while (note < notes.length && notes[note].start < offset) alternatives.push(notes[note++])
    let timestampMs: number | undefined
    for (; source < doc.speech.length; source++) {
      const phrase = doc.speech[source]
      const shared = doc.text.slice(Math.max(start, phrase.start), Math.min(end, phrase.end))
      if (/[\p{L}\p{N}]/u.test(shared)) timestampMs = phrase.timestampMs
      if (timestampMs !== undefined || phrase.end > end) break
    }
    parts.push({ start, end, pieces, alternatives, timestampMs })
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
  const { start, end, delta } = changedRange(old, text, caret)

  let first = 0, left = 0
  while (first + 1 < parts.length && left + previous[first].length <= start) {
    // A space or an end mark typed where a sentence lost its ending goes back to it.
    if (start === end && left + previous[first].length === start && /[\s.!?…]/.test(text[start])) {
      const own = { start: parts[first].start, end: parts[first].end }
      const sentence = doc.text.slice(own.start, own.end)
      if (text.slice(left, start + delta) === sentence) return annotate(doc, own, 'Correct', sentence, caret)
      const [ending] = /[\s.!?…]*$/.exec(sentence)!
      if (sentence.trim() && !previous[first].endsWith(ending)) break
    }
    left += previous[first++].length
  }
  let last = first, right = left + previous[first].length
  while (right < end && last + 1 < parts.length) right += previous[++last].length
  const range = { start: parts[first].start, end: parts[last].end }
  const replace = { ...range }
  const replacement = trimSeparators(doc, range, text.slice(left, right + delta))
  return annotate(doc, range, 'Correct', replacement, caret, replace)
}

export type Draft = { range: Span; source: string; text: string; caret: number }

export function draftOver(doc: DocumentText, selection: Span, typed: string): Draft | null {
  const corrected = correctedText(doc)
  const selected = corrected.slice(selection.start, selection.end)
  const trimmed = selected.trim()
  if (!trimmed) return null
  const start = selection.start + selected.length - selected.trimStart().length
  const span = { start, end: start + trimmed.length }
  const existing = doc.edits
    .filter(edit => edit.intent === 'Reformulate' && overlaps(span, edit))
    .sort((a, b) => a.start - b.start)
  const range = existing.length
    ? {
        start: Math.min(span.start, ...existing.map(edit => edit.start)),
        end: Math.max(span.end, ...existing.map(edit => edit.end)),
      }
    : span
  const text = existing.map(edit => edit.text).join(' ') + typed.replace(/\r\n?/g, '\n')
  return { range, source: corrected.slice(range.start, range.end), text, caret: text.length }
}

export function draftOf(doc: DocumentText, { start, end, text }: Edit): Draft {
  return { range: { start, end }, source: correctedText(doc).slice(start, end), text, caret: text.length }
}

export function handout(doc: DocumentText) {
  return passages(doc).filter(p => p.alternatives.length > 0
    || p.pieces.some(piece => piece.edit) || doc.text.slice(p.start, p.end).trim())
}

type Revision = { doc: DocumentText; prompt?: string; example?: boolean }
export type History = Revision & { past: Revision[]; future: Revision[]; dismissed: Edit[] }
export type Action =
  | { type: 'prompt'; text: string }
  | { type: 'speech'; result: Final }
  | { type: 'fix'; text: string; caret?: number; verified?: VerifiedFix }
  | { type: 'correct'; range: Span; text: string; caret: number }
  | { type: 'teach'; text: string; caret: number }
  | { type: 'reformulate'; range: Span; text: string }
  | { type: 'example'; sample?: typeof examples[number] }
  | { type: 'undo' | 'redo' | 'clear' | 'dismiss' }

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
  if (action.type === 'speech') return { ...state, example: false, doc: append(doc, action.result) }
  if (action.type === 'dismiss') return { ...state, dismissed: doc.removed }
  const before = { doc, prompt: state.prompt, example: state.example }
  if (action.type === 'undo' || action.type === 'redo') {
    const undo = action.type === 'undo'
    const last = (undo ? past : future).at(-1)
    if (!last) return state
    return {
      ...last, doc: restore(last.doc, doc),
      example: last.example && last.doc.speech.length === doc.speech.length,
      past: undo ? past.slice(0, -1) : [...past, before],
      future: undo ? [...future, before] : future.slice(0, -1),
      dismissed: undo ? dismissed.filter(edit => last.doc.removed.includes(edit)) : dismissed,
    }
  }
  if (action.type === 'prompt') {
    if (action.text === (state.prompt ?? '')) return state
    return { ...state, prompt: action.text, past: [...past.slice(-99), before], future: [] }
  }
  const sample = action.type === 'example' ? action.sample ?? examples[0] : undefined
  const next = action.type === 'fix' ? fix(doc, action.text, action.caret, action.verified)
    : action.type === 'correct' ? annotate(doc, action.range, 'Correct', action.text, action.caret)
    : action.type === 'teach' ? teach(doc, action.text, action.caret)
    : action.type === 'reformulate' ? annotate(doc, action.range, 'Reformulate', action.text)
    // Clearing the example is a request, so its feedback doesn't count as removed.
    : action.type === 'clear' ? { ...fix(doc, ''), removed: doc.removed }
    // restore() counts the speech records, so keep them without any words.
    : { ...exampleDocument(sample), speech: doc.speech.map(item => ({ ...item, start: 0, end: 0 })), removed: doc.removed }
  if (next === doc) return state
  const prompt = sample ? sample.prompt : action.type === 'clear' ? '' : state.prompt
  const example = action.type === 'example' || (action.type !== 'clear' && action.type !== 'fix' && state.example)
  return { ...state, doc: next, prompt, example, past: [...past.slice(-99), before], future: [] }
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
  if (alternatives) names.push(alternatives > 1 ? alternatives + ' reformulations' : 'a reformulation')
  // Every keystroke is an undo step, so a long fix can outlast the history.
  const oldest = past[0]?.doc ?? doc
  const lost = removed.some(edit => oldest.removed.includes(edit))
  return `Removed ${names.join(' and ')}.` + (lost ? '' : ' Undo to restore.')
}
