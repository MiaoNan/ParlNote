import type { Preferences as AIPreferences } from '../ai/config'
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { PracticeSession, Preferences } from '../session/model'

type SavedCredential = { wrappingKey: CryptoKey; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer }

export interface Schema extends DBSchema {
  sessions: { key: string; value: PracticeSession; indexes: { updatedAt: string } }
  settings: {
    key: 'active' | 'preferences' | 'ai' | 'geminiCredential'
    value: string | Preferences | AIPreferences | SavedCredential
  }
}

let connection: Promise<IDBPDatabase<Schema>> | undefined

export function database() {
  if (!connection) {
    connection = new Promise<IDBPDatabase<Schema>>((resolve, reject) => {
      let blocked = false
      openDB<Schema>('parlnote', 1, {
        upgrade(db, oldVersion) {
          if (oldVersion < 1) {
            db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt')
            db.createObjectStore('settings')
          }
        },
        blocked() {
          blocked = true
          reject(new Error('Close other ParlNote tabs and retry.'))
        },
        blocking(_, __, event) {
          const previous = event.target as IDBDatabase
          previous.close()
          connection = undefined
        },
        terminated() { connection = undefined },
      }).then(db => blocked ? db.close() : resolve(db), reject)
    }).catch(error => {
      connection = undefined
      throw error
    })
  }
  return connection
}
