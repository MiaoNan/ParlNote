import { restoreAnalysis, type Analysis } from '../editor/suggestions'
import { languages } from '../speech/languages'
import { history, type DocumentText, type Edit, type History, type View } from '../transcript/transcript'
import type { Processing } from '../speech/speech'
import { sources, type Source } from '../audio/capture'

export type Preferences = { language: string; mode: Processing; source: Source }
export const defaults: Preferences = { language: 'fr-FR', mode: 'browser', source: 'microphone' }

export type PersistedQuestion = {
  id: string
  doc: DocumentText
  analysis?: Analysis
  prompt?: string
  promptCollapsed?: boolean
  view: View
  review: boolean
  previewing: boolean
  example: boolean
  duration: number
  recorded: number
  warning: string
}
export type Question = Omit<PersistedQuestion, 'doc'> & { history: History }
export type PracticeSession = {
  schemaVersion: 1
  id: string
  revision: number
  title: string
  createdAt: string
  updatedAt: string
  language: string
  status: 'draft' | 'completed'
  activeQuestionIndex: number
  questions: PersistedQuestion[]
}

export function blankQuestion(): Question {
  return {
    id: crypto.randomUUID(), history: history(), view: 'Corrections', review: false,
    previewing: false, example: false, duration: 0, recorded: 0, warning: '',
  }
}

export function restore({ doc, ...question }: PersistedQuestion): Question {
  return { ...question, analysis: restoreAnalysis(question.analysis), history: history(doc) }
}

export function persist({ history, ...question }: Question): PersistedQuestion {
  // Removed annotations only support the current undo stack and its notices.
  return { ...question, doc: { ...history.doc, removed: [] } }
}

export function newSession(language: string): PracticeSession {
  const date = new Date()
  const title = 'Speaking Practice — ' + date.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
  return {
    schemaVersion: 1, id: crypto.randomUUID(), revision: 0, title, language,
    createdAt: date.toISOString(), updatedAt: date.toISOString(), status: 'draft',
    activeQuestionIndex: 0, questions: [persist(blankQuestion())],
  }
}

export function summary({ questions, ...session }: PracticeSession) {
  return { ...session, count: questions.length, recorded: questions.reduce((n, q) => n + q.recorded, 0) }
}
export type Summary = ReturnType<typeof summary>

const locale = (v: unknown) => languages.some(item => item.code === v)
export function preferences(value: unknown): Preferences {
  const p = value as Preferences | undefined
  return {
    language: p && locale(p.language) ? p.language : defaults.language,
    mode: p?.mode === 'local' ? 'local' : defaults.mode,
    source: sources.find(source => source === p?.source) ?? defaults.source,
  }
}

const positive = (value: number) => Number.isFinite(value) && value >= 0
const offset = (value: number) => Number.isSafeInteger(value) && value >= 0
const date = (value: string) => typeof value === 'string' && Number.isFinite(Date.parse(value))
const identifier = (value: string) => typeof value === 'string' && !!value.trim()

function validDocument(doc: DocumentText) {
  if (!doc || typeof doc.text !== 'string' || !Array.isArray(doc.edits) || !Array.isArray(doc.speech)
    || !Array.isArray(doc.removed)) return false
  // Corrections address verified text. Suggestions address its corrected projection.
  let length = doc.text.length
  const ends = { Correct: 0, Reformulate: 0 }
  for (const edit of doc.edits as Edit[]) {
    if (!edit || (edit.intent !== 'Correct' && edit.intent !== 'Reformulate')
      || typeof edit.text !== 'string' || !offset(edit.start) || !offset(edit.end)
      || edit.start >= edit.end || edit.start < ends[edit.intent]) return false
    ends[edit.intent] = edit.end
    if (edit.intent === 'Correct') length += edit.text.length - (edit.end - edit.start)
  }
  return ends.Correct <= doc.text.length && ends.Reformulate <= length && doc.speech.every(s =>
    s && identifier(s.id) && typeof s.originalTranscript === 'string' && positive(s.timestampMs)
    && offset(s.start) && offset(s.end) && s.start <= doc.text.length && s.end <= doc.text.length)
}

export function validSession(value: unknown): value is PracticeSession {
  const s = value as PracticeSession
  if (!s || s.schemaVersion !== 1 || !identifier(s.id) || !identifier(s.title)
    || !offset(s.revision) || !s.revision || !date(s.createdAt) || !date(s.updatedAt)
    || !locale(s.language) || !['draft', 'completed'].includes(s.status)
    || !Array.isArray(s.questions) || !offset(s.activeQuestionIndex)
    || s.activeQuestionIndex >= s.questions.length) return false
  const ids = new Set<string>()
  for (const q of s.questions) {
    if (!q || !identifier(q.id) || ids.has(q.id) || !validDocument(q.doc)
      || (q.prompt !== undefined && typeof q.prompt !== 'string')
      || (q.promptCollapsed !== undefined && typeof q.promptCollapsed !== 'boolean')
      || !positive(q.duration) || !positive(q.recorded) || typeof q.warning !== 'string'
      || !['Original', 'Corrections', 'Markup'].includes(q.view)
      || ![q.review, q.previewing, q.example].every(v => typeof v === 'boolean')) return false
    ids.add(q.id)
  }
  return true
}
