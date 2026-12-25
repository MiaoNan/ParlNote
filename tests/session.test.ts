import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { database } from '../src/storage/database'
import { Conflict, SessionRepository } from '../src/storage/sessionRepository'
import { Autosave } from '../src/session/autosave'
import { defaults, newSession, persist, restore, validSession } from '../src/session/model'
import { annotate, correctedText, fix, transcript } from '../src/transcript/transcript'

function lesson(title = 'A2 — L’été') {
  const session = newSession('fr-CA')
  session.title = title
  return session
}
const repo = new SessionRepository()
beforeEach(async () => {
  const db = await database()
  await db.clear('sessions')
  await db.clear('settings')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('IndexedDB sessions', () => {
  it('creates, lists, updates, renames and deletes by revision', async () => {
    const a = lesson(), b = lesson('B1')
    a.updatedAt = '2025-10-01T00:00:00.000Z'
    b.updatedAt = '2025-10-02T00:00:00.000Z'
    await repo.save(a, { language: 'fr-CA', mode: 'browser', source: 'meeting' })
    await repo.save(b)
    expect((await repo.list()).sessions.map(s => s.title)).toEqual([b.title, a.title])
    await repo.rename(a.id, 1, 'Voyage')
    expect((await repo.list()).sessions[0].title).toBe('Voyage')
    expect((await repo.start()).session?.id).toBe(b.id)
    const updated = (await repo.activate(a.id))!
    await repo.save({ ...updated, title: 'Voyage à Québec' })
    expect(await repo.start()).toMatchObject({ settings: { mode: 'browser', language: 'fr-CA' },
      session: { title: 'Voyage à Québec', revision: 3 } })
    await repo.remove(a.id, 3)
    expect((await repo.start()).session).toBeUndefined()
    expect((await repo.list()).sessions).toHaveLength(1)
  })

  it('round trips source, fix, overlapping feedback, ordering and clocks with clean history', async () => {
    const s = lesson()
    const q = restore(s.questions[0])
    const result = { id: 'final-1', timestampMs: 640, originalTranscript: 'Je vais à le cinéma à Lille.' }
    const heard = transcript(q.history, { type: 'speech', result })
    const fixed = fix(heard.doc, 'Je vais à le cinéma à Lyon.')
    const corrected = annotate(fixed, { start: 8, end: 12 }, 'Correct', 'au')
    const doc = annotate(corrected, { start: 8, end: 17 }, 'Reformulate', 'voir un film d’été')
    s.questions.push(persist({ ...q, id: 'two', history: { ...heard, doc }, recorded: 1212, duration: 1623, previewing: true }))
    s.activeQuestionIndex = 1
    await repo.save(s)
    const read = (await repo.start()).session!
    expect(read).toEqual({ ...s, revision: 1 })
    const restored = restore(read.questions[1])
    expect(restored.history).toEqual({ doc, past: [], future: [], dismissed: [] })
    expect(correctedText(restored.history.doc)).toBe('Je vais au cinéma à Lyon.')
    expect(restored.history.doc.speech[0]).toMatchObject(result)
  })

  it('rejects stale updates, renames, deletes and resurrection after deletion across connections', async () => {
    const s = lesson()
    await repo.save(s)
    const other = new SessionRepository()
    const copy = (await other.start()).session!
    const results = await Promise.allSettled([repo.save(copy), other.save(copy)])
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    await expect(other.rename(s.id, 1, 'Stale')).rejects.toThrow(Conflict)
    await expect(other.remove(s.id, 1)).rejects.toThrow(Conflict)
    await repo.remove(s.id, 2)
    await expect(other.save(copy)).rejects.toThrow(Conflict)
    expect((await repo.list()).sessions).toHaveLength(0)
  })

  it('leaves unreadable data alone, including invalid annotations and newer schemas', async () => {
    const row = { ...lesson(), revision: 1 }
    row.questions[0].doc.edits.push({ start: 0, end: 10, text: 'Au', intent: 'Correct' })
    expect(validSession(row)).toBe(false)
    expect(validSession({ ...lesson(), revision: 1, schemaVersion: 2 })).toBe(false)
    const db = await database()
    await db.put('sessions', row)
    await db.put('settings', row.id, 'active')
    expect(await repo.start()).toMatchObject({ invalid: true })
    expect(await repo.list()).toEqual({ sessions: [], invalid: true })
    await expect(repo.save(row)).rejects.toThrow()
    expect(await db.get('sessions', row.id)).toEqual(row)
  })
})

function setup() {
  const s = newSession('fr-FR')
  const status = vi.fn()
  const writer = new Autosave(repo, s, defaults, status)
  const q = restore(s.questions[0])
  const type = (text: string) => {
    const history = transcript(q.history, { type: 'fix', text })
    writer.stage([{ ...q, history }], 0, s.title, defaults)
  }
  return { writer, type, status }
}

describe('Autosave', () => {
  it('debounces a burst and never creates a record for an unused session', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { writer, type } = setup()
    const save = vi.spyOn(repo, 'save')
    type('')
    await writer.flush()
    type('J')
    vi.advanceTimersByTime(600)
    type('J’aime')
    vi.advanceTimersByTime(699)
    expect(save).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(save).toHaveBeenCalledTimes(1)
    await writer.flush()
    expect((await repo.start()).session?.questions[0].doc.text).toBe('J’aime')
  })

  it('serializes a delayed transaction with newer snapshots and flushes the last edit', async () => {
    const { writer, type } = setup()
    let release!: () => void
    const delay = new Promise<void>(resolve => { release = resolve })
    const save = repo.save.bind(repo)
    const spy = vi.spyOn(repo, 'save').mockImplementationOnce(async row => { await delay; await save(row) })
    type('a')
    const first = writer.flush()
    type('ab')
    type('abc')
    const last = writer.flush()
    expect(spy).toHaveBeenCalledTimes(1)
    release()
    await Promise.all([first, last])
    expect((await repo.start()).session).toMatchObject({ revision: 2, questions: [{ doc: { text: 'abc' } }] })
  })

  it('cancels the pending snapshot and waits for an in-flight write on delete', async () => {
    const { writer, type } = setup()
    type('a')
    void writer.flush()
    type('ab')
    await writer.discard(true)
    type('abc')
    await writer.flush()
    expect((await repo.list()).sessions).toEqual([])
  })

  it('keeps the dirty snapshot for retry after quota exhaustion', async () => {
    const { writer, type, status } = setup()
    vi.spyOn(repo, 'save').mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'))
    type('Mon travail.')
    expect(await writer.flush()).toBe(false)
    expect(status).toHaveBeenLastCalledWith('Save failed')
    expect(await writer.flush()).toBe(true)
    expect((await repo.start()).session?.questions[0].doc.text).toBe('Mon travail.')
  })
})
