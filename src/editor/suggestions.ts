import { correctedText, overlaps, type Action, type DocumentText, type Edit, type Span } from '../transcript/transcript'
import { compare } from '../comparison/compare'
import { fingerprint, version, type Input } from '../ai/config'
import { suggestionLimit, validProposal, type Proposal } from '../ai/schema'

type Anchored = Proposal & { raw: Span }
export type Suggestion = Anchored & { range: Span }
export type Analysis = {
  version: number
  fingerprint: string
  analyzedAt: number
  // Resolved suggestions are removed, so both acceptance and dismissal survive a reload.
  pending: Anchored[]
}

export function restoreAnalysis(data?: Analysis): Analysis | undefined {
  if (data?.version === version && typeof data.fingerprint === 'string' && Number.isFinite(data.analyzedAt)
    && Array.isArray(data.pending) && data.pending.length <= suggestionLimit && data.pending.every(item =>
      validProposal(item) && Number.isSafeInteger(item.raw?.start) && item.raw.start >= 0
      && item.raw.end === item.raw.start + item.original.length)) return data
}

// One character stays one character, so positions in both texts are the same.
const alike = (text: string) => text.replace(/’/g, "'").replace(/\s/g, ' ')
const inWord = (text: string, at: number) => /[\p{L}\p{M}\p{N}]{2}/u.test(text.slice(Math.max(0, at - 1), at + 1))

// A model can swap an apostrophe or drop the space beside the words. The words
// must still be there, as whole words, and only one place may fit. The only
// place still needs one side that agrees, or the model meant other words.
function similarPhrase(source: string, proposal: Proposal) {
  const text = alike(source), words = alike(proposal.original)
  const before = alike(proposal.contextBefore).trim(), after = alike(proposal.contextAfter).trim()
  const places: number[] = []
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) {
    if (!inWord(text, at) && !inWord(text, at + words.length)) places.push(at)
  }
  const fitting = places.filter(at => {
    const left = text.slice(0, at).trimEnd().endsWith(before)
    const right = text.slice(at + words.length).trimStart().startsWith(after)
    return (left && right) || (places.length < 2 && ((left && before) || (right && after)))
  })
  return fitting.length === 1 ? fitting[0] : undefined
}

function locatePhrase(source: string, proposal: Proposal) {
  const { original, contextBefore, contextAfter } = proposal
  const phrase = contextBefore + original + contextAfter
  const match = source.indexOf(phrase)
  if (match >= 0 && source.indexOf(phrase, match + 1) >= 0) return
  const start = match < 0 ? similarPhrase(source, proposal) : match + contextBefore.length
  if (start === undefined) return
  const end = start + original.length
  // A model must not split a surrogate pair or a combining sequence.
  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(source)
  if (segments.containing(start)?.index !== start || (end < source.length && segments.containing(end)?.index !== end)) return
  return { start, end }
}

// Every difference is shown to the student as a correction, so the words that
// stay keep the apostrophes and spaces of the transcript.
function inStyle(original: string, replacement: string) {
  const curly = original.includes('’')
  if (curly !== original.includes("'")) replacement = replacement.replace(/['’]/g, curly ? '’' : "'")
  const room = Math.min(original.length, replacement.length)
  let from = 0, to = 0
  // Equal characters come first, or a line break is taken for the space of an added word.
  for (const [a, b] of [[original, replacement], [alike(original), alike(replacement)]]) {
    while (from < room - to && a[from] === b[from]) from++
    while (to < room - from && a.at(-1 - to) === b.at(-1 - to)) to++
  }
  return original.slice(0, from) + replacement.slice(from, replacement.length - to) + original.slice(original.length - to)
}

// "ai" to "suis" also turns "j’" into "je", and "vais" to "aille" turns "je" into "j’".
// Gemini can leave the short word out. Before h and most words with y, both exist.
function withShortWord(source: string, raw: Span, replacement: string) {
  const [short, letters, end] = /(?<![\p{L}\p{M}-])(j|m|n|d|qu)(e |['’])$/iu.exec(source.slice(0, raw.start)) ?? []
  const elided = !/e/i.test(end), vowel = /^((?!onz|oui)[aàâæeéèêëiîïoôœuùûü]|y\b)/i.test(replacement)
  if (!short || elided === vowel || !/^([^\P{L}hy]|y\b)/iu.test(replacement)) return { raw, replacement }
  const apostrophe = source.includes('’') ? '’' : "'"
  return { raw: { ...raw, start: raw.start - short.length }, replacement: letters + (elided ? 'e ' : apostrophe) + replacement }
}

// Nobody hears these endings: an/ans, arrive/arrivent, aller/allé, parti/partie, voyagerai/voyagerait.
// A mistake that can be heard must stay one, so the plurals heard before a vowel (ils aiment) are left out.
const sound = (text: string) => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.map(word => word
  .replace(/(?<=.{3}|[^e])(?<!^(il|elle|leur|autre|quel|quelle|quelque))s$/, '')
  .replace(/(?<=.{3})(?<!^comm|[tv]i)ent$/, 'e')
  .replace(/e[rz]$/, 'é')
  .replace(/(?<=[ié]|[^q]u)e$/, '')
  .replace(/(?<=[^e])(?<!^au)[tx]$/, '')).join(' ')

export function analyzeSnapshot(input: Input, proposals: Proposal[]): Analysis {
  const pending: Anchored[] = []
  // An error matters more than a nicer wording of the same words.
  const errorsFirst = [...proposals].sort((a, b) => Number(a.kind === 'reformulate') - Number(b.kind === 'reformulate'))
  for (const proposal of errorsFirst) {
    const place = locatePhrase(input.transcript, proposal)
    if (!place) continue
    const { raw, replacement } = withShortWord(input.transcript, place, proposal.replacement)
    if (pending.some(other => overlaps(other.raw, raw))) continue
    // Later checks compare with the transcript, so keep its spelling and not the model's copy.
    const original = input.transcript.slice(raw.start, raw.end)
    const item = { ...proposal, original, replacement: inStyle(original, replacement), raw }
    // The recognizer chose the spelling, so it is never marked as the student's mistake.
    if (item.kind === 'teach' && sound(original) === sound(replacement)) item.kind = 'fix'
    if (validProposal(item)) pending.push(item)
  }
  pending.sort((a, b) => a.raw.start - b.raw.start)
  return { version, fingerprint: fingerprint(input), analyzedAt: Date.now(), pending }
}

type Change = Span & { delta: number }

// A teacher edit can store a whole sentence. Use the same changed words as
// the red/green rendering, including unchanged gaps between multiple edits.
function changesWithin(source: string, edit: Edit): Change[] {
  const changes: Change[] = []
  let cursor = edit.start
  let change: Change | undefined
  for (const part of compare(source.slice(edit.start, edit.end), edit.text)) {
    if (!part.added && !part.removed) {
      change = undefined
      cursor += part.value.length
      continue
    }
    if (!change) {
      change = { start: cursor, end: cursor, delta: 0 }
      changes.push(change)
    }
    if (part.removed) {
      cursor += part.value.length
      change.end = cursor
    }
    change.delta += part.added ? part.value.length : -part.value.length
  }
  // Equivalent Unicode spellings can have different UTF-16 lengths.
  if (cursor !== edit.end) return [{ start: edit.start, end: edit.end, delta: edit.text.length - (edit.end - edit.start) }]
  return changes
}

function project(item: Anchored, changes: Change[], source: string): Span | undefined {
  const { raw, original, replacement } = item
  let start = raw.start, end = raw.end
  for (const change of changes) {
    // An insertion is anchored to a neighbouring word. The renderer may
    // assign the shared space to either side of that word.
    if (change.start === change.end && (
      (change.end <= raw.start && replacement.endsWith(original) && !source.slice(change.end, raw.start).trim())
      || (change.start >= raw.end && replacement.startsWith(original) && !source.slice(raw.end, change.start).trim())
    )) return
    if (change.end <= raw.start) {
      start += change.delta
      end += change.delta
    } else if (change.start < raw.end) {
      // Only a wider alternative may include a correction. Never guess a
      // boundary inside a replaced word or compete for the same phrase.
      if (item.kind !== 'reformulate' || change.start < raw.start || change.end > raw.end
        || (change.start === raw.start && change.end === raw.end)) return
      end += change.delta
    }
  }
  return { start, end }
}

// Filtering is reversible. Only Accept and Dismiss remove a cached anchor.
export function suggestions(doc: DocumentText, analysis?: Analysis): Suggestion[] {
  if (!analysis?.pending.length) return []
  const corrected = correctedText(doc)
  const corrections = doc.edits.filter(e => e.intent === 'Correct')
  const changes = corrections.flatMap(edit => analysis.pending.some(p => overlaps(edit, p.raw))
    ? changesWithin(doc.text, edit)
    : [{ start: edit.start, end: edit.end, delta: edit.text.length - (edit.end - edit.start) }])
  const result: Suggestion[] = []
  for (const item of analysis.pending) {
    const { raw, original } = item
    if (doc.text.slice(raw.start, raw.end) !== original) continue
    const range = project(item, changes, doc.text)
    if (!range || doc.edits.some(e => e.intent === 'Reformulate' && overlaps(e, range))) continue
    const wording = corrected.slice(range.start, range.end)
    if (item.kind !== 'reformulate' && wording !== original) continue
    // A source fix cannot safely splice across separate correction records, or
    // delete all the words of one: a correction of nothing makes the session unreadable.
    if (item.kind === 'fix' && corrections.some(e => overlaps(e, raw) && (raw.start < e.start || raw.end > e.end
      || (!item.replacement && raw.start === e.start && raw.end === e.end)))) continue
    const suggestion = { ...item, original: wording, range }
    if (validProposal(suggestion)) result.push(suggestion)
  }
  return result
}

export function dismiss(analysis: Analysis, item: Suggestion): Analysis {
  return { ...analysis, pending: analysis.pending.filter(p => !overlaps(p.raw, item.raw)) }
}

export function acceptSuggestion(doc: DocumentText, input: Input, analysis: Analysis, item: Suggestion, value: string) {
  if (doc.text !== input.transcript || analysis.fingerprint !== fingerprint(input)
    || !validProposal({ ...item, replacement: value })) return
  const match = suggestions(doc, analysis).find(p => p.raw === item.raw && p.kind === item.kind && p.original === item.original)
  if (!match) return
  const { raw, range, kind } = match
  let next = dismiss(analysis, match)
  let action: Action
  if (kind === 'fix') {
    const text = doc.text.slice(0, raw.start) + value + doc.text.slice(raw.end)
    const delta = text.length - doc.text.length
    next = {
      ...next, fingerprint: fingerprint({ ...input, transcript: text }),
      pending: next.pending.map(p => p.raw.start < raw.end ? p : {
        ...p, raw: { start: p.raw.start + delta, end: p.raw.end + delta },
      }),
    }
    action = { type: 'fix', text, caret: raw.start + value.length, verified: { raw, range } }
  } else if (kind === 'reformulate') {
    action = { type: 'reformulate', range, text: value }
  } else if (doc.edits.some(e => e.intent === 'Correct' && overlaps(e, raw))) {
    // A manual correction can cover the entire sentence. Preserve its other edits.
    const source = correctedText(doc)
    action = { type: 'teach', text: source.slice(0, range.start) + value + source.slice(range.end), caret: range.start + value.length }
  } else {
    action = { type: 'correct', range: raw, text: value, caret: range.start + value.length }
  }
  return { action, analysis: next }
}
