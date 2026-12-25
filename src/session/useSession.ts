import { useState } from 'react'
import { Autosave, type SaveStatus } from './autosave'
import { blankQuestion, newSession, restore, type Question } from './model'
import { InvalidSession, type SessionRepository, type Start } from '../storage/sessionRepository'
import type { SpeechSettings } from '../speech/useSpeech'

export type SessionAction = { type: 'new' | 'delete' | 'retry' | 'reload' } | { type: 'open'; id: string }

export function useSession(repository: SessionRepository, initial: Start, replace: (next: Start) => void) {
  const [status, setStatus] = useState<SaveStatus>(repository.offline ? 'Local storage unavailable'
    : initial.session ? 'Saved' : 'Not started')
  const [writer] = useState(() => new Autosave(repository, initial.session ?? newSession(initial.settings.language),
    initial.settings, setStatus))
  const [questions, setQuestions] = useState(() => writer.session.questions.map(restore))
  const [index, setIndex] = useState(writer.session.activeQuestionIndex)
  const [title, setTitle] = useState(writer.session.title)
  const [settings, setSettings] = useState<SpeechSettings>(initial.settings)
  const [missed, setMissed] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(initial.invalid ? 'The previous session could not be read. Its data was left untouched.' : '')

  function move(step: number, snapshot: Question, preferences: SpeechSettings, warning: string) {
    const next = questions.slice()
    next[index] = snapshot
    if (index + step === next.length) next.push(blankQuestion())
    writer.stage(next, index + step, title, preferences, true)
    setQuestions(next)
    setIndex(index + step)
    setSettings(preferences)
    setMissed(warning)
  }

  async function change(action: SessionAction) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (action.type === 'delete') {
        await writer.discard(true)
        replace({ settings: writer.settings })
        return
      }
      if (action.type !== 'reload' && !await writer.flush()) return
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
