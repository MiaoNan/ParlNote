import { database, type Schema } from './database'
import { defaults, preferences, summary, validSession, type PracticeSession, type Preferences } from '../session/model'
import type { IDBPTransaction } from 'idb'

export type Removal = Pick<PracticeSession, 'id' | 'revision'>

export class Conflict extends Error {}
export class InvalidSession extends Error {}

type Transaction = IDBPTransaction<Schema, ['sessions', 'settings'], 'readwrite'>
async function write<T>(operation: (tx: Transaction) => Promise<T>) {
  const db = await database()
  const tx = db.transaction(['sessions', 'settings'], 'readwrite')
  try {
    const result = await operation(tx)
    await tx.done
    return result
  } catch (error) {
    try { tx.abort() } catch { /* Already aborted by the browser. */ }
    await tx.done.catch(() => {})
    throw error
  }
}

function checked(value: unknown, revision: number) {
  if (value !== undefined && !validSession(value)) throw new InvalidSession()
  if ((value?.revision ?? 0) !== revision) throw new Conflict()
  return value
}

export type Start = { session?: PracticeSession; settings: Preferences; invalid?: boolean }

// If opening the database fails, keep the same workflow in this tab. Retry
// imports these new IDs atomically with add(), never replacing saved work.
export class SessionRepository {
  private temporary?: Map<string, PracticeSession>
  get offline() { return !!this.temporary }
  // Other lessons that end with this tab.
  hasOthers(id: string) { return [...this.temporary?.keys() ?? []].some(key => key !== id) }

  async start(): Promise<Start> {
    try {
      const db = await database()
      const tx = db.transaction(['settings', 'sessions'])
      const prefs = tx.objectStore('settings')
      const [id, raw] = await Promise.all([prefs.get('active'), prefs.get('preferences')])
      const session = typeof id === 'string' ? await tx.objectStore('sessions').get(id) : undefined
      const settings = preferences(raw)
      if (validSession(session)) return { session, settings: { ...settings, language: session.language } }
      return { settings, invalid: id !== undefined }
    } catch {
      this.temporary = new Map()
      return { settings: defaults }
    }
  }

  async reconnect(active: string, settings: Preferences) {
    const sessions = this.temporary
    if (!sessions) return
    await write(async tx => {
      for (const session of sessions.values()) await tx.objectStore('sessions').add(session)
      if (sessions.has(active)) await tx.objectStore('settings').put(active, 'active')
      await tx.objectStore('settings').put(settings, 'preferences')
    })
    this.temporary = undefined
  }

  async save(session?: PracticeSession, settings?: Preferences) {
    if (this.temporary) {
      if (session) {
        checked(this.temporary.get(session.id), session.revision)
        this.temporary.set(session.id, { ...session, revision: session.revision + 1 })
      }
      return
    }
    // Read, compare and write inside one transaction, also across tabs.
    await write(async tx => {
      const prefs = tx.objectStore('settings')
      if (session) {
        const store = tx.objectStore('sessions')
        checked(await store.get(session.id), session.revision)
        await store.put({ ...session, revision: session.revision + 1 })
        if (!session.revision) await prefs.put(session.id, 'active')
      }
      if (settings) await prefs.put(settings, 'preferences')
    })
  }

  async activate(id?: string) {
    if (this.temporary) return id ? this.temporary.get(id) : undefined
    return write(async tx => {
      const settings = tx.objectStore('settings')
      if (!id) {
        await settings.delete('active')
        return
      }
      const session = await tx.objectStore('sessions').get(id)
      if (!validSession(session)) throw new InvalidSession()
      await settings.put(id, 'active')
      return session
    })
  }

  async list() {
    if (this.temporary) {
      const sessions = Array.from(this.temporary.values(), summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      return { sessions, invalid: false }
    }
    // Retain only metadata as the cursor visits each document.
    const tx = (await database()).transaction('sessions')
    const count = await tx.store.count()
    const sessions = []
    let cursor = await tx.store.index('updatedAt').openCursor(null, 'prev')
    while (cursor) {
      if (validSession(cursor.value)) sessions.push(summary(cursor.value))
      cursor = await cursor.continue()
    }
    return { sessions, invalid: sessions.length !== count }
  }

  async rename(id: string, revision: number, title: string) {
    const renamed = (row?: PracticeSession) => {
      const saved = checked(row, revision)
      if (!saved || !title.trim()) throw new InvalidSession()
      return { ...saved, title: title.trim(), revision: revision + 1, updatedAt: new Date().toISOString() }
    }
    if (this.temporary) {
      this.temporary.set(id, renamed(this.temporary.get(id)))
      return
    }
    await write(async tx => {
      const store = tx.objectStore('sessions')
      await store.put(renamed(await store.get(id)))
    })
  }

  async clearAll() {
    if (this.temporary) return this.temporary.clear()
    await write(async tx => {
      await tx.objectStore('sessions').clear()
      await tx.objectStore('settings').delete('active')
    })
  }

  remove(id: string, revision: number) {
    return this.removeMany([{ id, revision }])
  }

  // Validate every selected revision and any destination before committing the batch.
  async removeMany(rows: Removal[], open?: string) {
    if (this.temporary) {
      const target = open ? this.temporary.get(open) : undefined
      if (open && !target) throw new InvalidSession()
      for (const row of rows) checked(this.temporary.get(row.id), row.revision)
      for (const row of rows) this.temporary.delete(row.id)
      return target
    }
    return write(async tx => {
      const store = tx.objectStore('sessions')
      const target = open ? await store.get(open) : undefined
      if (open && !validSession(target)) throw new InvalidSession()
      for (const row of rows) {
        checked(await store.get(row.id), row.revision)
        await store.delete(row.id)
      }
      const settings = tx.objectStore('settings')
      const active = await settings.get('active')
      if (open) await settings.put(open, 'active')
      else if (rows.some(row => row.id === active)) await settings.delete('active')
      return target
    })
  }
}
