import { Conflict, type Removal, type SessionRepository } from '../storage/sessionRepository'
import { persist, type PracticeSession, type Preferences, type Question } from './model'

export type SaveStatus = 'Saving…' | 'Saved' | 'Save failed' | 'Conflict' | 'Local storage unavailable' | 'Not started'

// One writer lives for the whole session, including question changes. Only
// the latest pending snapshot needs to follow a transaction already in flight.
export class Autosave {
  private pending = false
  private preferencesChanged = false
  private timer?: ReturnType<typeof setTimeout>
  private limit?: ReturnType<typeof setTimeout>
  private saving?: Promise<boolean>
  private conflict = false
  private closed = false
  // Until a save works again, the last edits are only in this tab.
  failed = false
  private originalTitle: string

  constructor(
    readonly repository: SessionRepository,
    public session: PracticeSession,
    public settings: Preferences,
    private report: (status: SaveStatus) => void,
  ) {
    this.originalTitle = session.title
  }

  stage(questions: Question[], index: number, title: string, settings: Preferences, immediate = false) {
    if (this.closed) return
    const { language, mode, source } = settings
    this.preferencesChanged ||= language !== this.settings.language || mode !== this.settings.mode
      || source !== this.settings.source
    this.settings = { language, mode, source }
    const used = this.session.revision || title !== this.originalTitle || questions.length > 1
      || questions.some(q => q.prompt?.trim() || q.history.doc.text || q.history.doc.speech.length || q.recorded)
    // An empty launch (or repeated New Session) needs no history entry.
    if (used || this.pending) {
      const updatedAt = new Date().toISOString()
      this.session = {
        ...this.session, title, language, activeQuestionIndex: index, updatedAt,
        // A blank session may have waited for days. The lesson starts with its first words.
        createdAt: this.session.revision || this.pending ? this.session.createdAt : updatedAt,
        questions: questions.map(persist),
        status: questions.every(q => q.previewing) ? 'completed' : 'draft',
      }
      this.pending = true
    }
    if (this.conflict || (!this.pending && !this.preferencesChanged)) return
    if (!this.repository.offline) this.report('Saving…')
    if (immediate) void this.flush()
    else {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => void this.flush(), 700)
      this.limit ??= setTimeout(() => void this.flush(), 4000)
    }
  }

  private clearTimers() {
    clearTimeout(this.timer)
    clearTimeout(this.limit)
    this.timer = this.limit = undefined
  }

  flush(): Promise<boolean> {
    this.clearTimers()
    if (this.closed || this.conflict) return Promise.resolve(false)
    if (this.saving) return this.saving
    if (!this.pending && !this.preferencesChanged) return Promise.resolve(true)
    this.saving = this.drain().finally(() => { this.saving = undefined })
    return this.saving
  }

  private async drain() {
    try {
      while (!this.closed && (this.pending || this.preferencesChanged)) {
        const saved = this.pending ? this.session : undefined
        const settings = this.preferencesChanged ? this.settings : undefined
        await this.repository.save(saved, settings)
        if (saved) {
          this.pending = this.session !== saved
          this.session = { ...this.session, revision: saved.revision + 1 }
        }
        if (settings === this.settings) this.preferencesChanged = false
      }
      this.failed = false
      this.report(this.repository.offline ? 'Local storage unavailable' : 'Saved')
      return true
    } catch (error) {
      this.failed = true
      this.conflict = error instanceof Conflict
      this.report(this.conflict ? 'Conflict' : 'Save failed')
      return false
    }
  }

  async discard(deleting: boolean | 'all', others: Removal[] = [], open?: string) {
    this.closed = true
    this.clearTimers()
    await this.saving
    if (!deleting) return
    try {
      if (deleting === 'all') {
        await this.repository.clearAll()
        return
      }
      const { id, revision } = this.session
      return await this.repository.removeMany([...others, { id, revision }], open)
    } catch (error) {
      this.closed = false
      this.failed = true
      this.conflict = error instanceof Conflict
      this.report(this.conflict ? 'Conflict' : 'Save failed')
      throw error
    }
  }
}
