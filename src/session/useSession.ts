import { useEffect, useState } from 'react'
import { Autosave, type SaveStatus } from './autosave'
import { blankQuestion, newSession, restore, type Question } from './model'
import { InvalidSession, type Removal, type SessionRepository, type Start } from '../storage/sessionRepository'
import type { SpeechSettings } from '../speech/useSpeech'

export type SessionAction = { type: 'new' | 'clearAll' | 'retry' | 'reload' }
  | { type: 'open'; id: string }
  | { type: 'delete'; others: Removal[]; open?: string }

const unreadable = 'The previous session could not be read. Its data was left untouched.'

export function useSession(repository: SessionRepository, initial: Start, replace: (next: Start) => void) {
  const [status, setStatus] = useState<SaveStatus>(repository.offline ? 'Local storage unavailable'
    : initial.session ? 'Saved' : 'Not started')
  const [writer] = useState(() => new Autosave(repository, initial.session ?? newSession(initial.settings.language),
    initial.settings, next => {
      setStatus(next)
      if (next === 'Saved') setError(old => old === unreadable ? old : '')
    }))
  const [questions, setQuestions] = useState(() => writer.session.questions.map(restore))
  const [index, setIndex] = useState(writer.session.activeQuestionIndex)
  const [title, setTitle] = useState(writer.session.title)
  useEffect(() => { document.title = title + ' · ParlNote' }, [title])
  const [settings, setSettings] = useState<SpeechSettings>(initial.settings)
  const [missed, setMissed] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(initial.invalid ? unreadable : '')

  function move(step: -1 | 1 | 'new', snapshot: Question, preferences: SpeechSettings, warning: string) {
    const next = questions.slice()
    next[index] = snapshot
    const last = next[next.length - 1]
    if (step === 'new' && (last.history.doc.text.trim() || last.prompt?.trim())) {
      next.push(blankQuestion())
    }
    const target = step === 'new' ? next.length - 1 : index + step
    if (!next[target] || target === index) return
    if (next[target].promptCollapsed) next[target] = { ...next[target], promptCollapsed: false }
    writer.stage(next, target, title, preferences, true)
    setQuestions(next)
    setIndex(target)
    setSettings(preferences)
    setMissed(warning)
  }

  async function change(action: SessionAction) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (action.type === 'delete' || action.type === 'clearAll') {
        const session = action.type === 'delete'
          ? await writer.discard(true, action.others, action.open)
          : await writer.discard('all')
        replace({ session, settings: { ...writer.settings, language: session?.language ?? writer.settings.language } })
        return
      }
      if (action.type !== 'reload' && !await writer.flush()) {
        setError(action.type === 'retry' ? 'Still not saved. Free some space or check the browser’s permissions, or export a PDF.'
          : 'This session is not saved yet, so it stays open. Export a PDF to keep a copy.')
        return
      }
      if (action.type === 'retry') {
        await repository.reconnect(writer.session.id, writer.settings)
        setStatus('Saved')
        return
      }
      let session
      if (action.type === 'reload') {
        try {
          session = await repository.activate(writer.session.id)
        } catch (error) {
          if (!(error instanceof InvalidSession)) throw error
          // Another tab may have deleted the session.
          replace(await repository.start())
          return
        }
      } else {
        session = await repository.activate(action.type === 'open' ? action.id : undefined)
      }
      await writer.discard(false)
      replace({ session, settings: { ...writer.settings, language: session?.language ?? writer.settings.language } })
    } catch (error) {
      setError(error instanceof InvalidSession ? 'This session is missing or incompatible. Reopen History to refresh.'
        : 'Could not update local storage. Check available space and browser permissions, then try again.')
    } finally {
      setBusy(false)
    }
  }

  return { questions, index, settings, missed, move, writer, status, title, setTitle, change, busy, error, setError }
}

export type Session = ReturnType<typeof useSession>
