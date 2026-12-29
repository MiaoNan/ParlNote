import { useEffect, useRef, useState } from 'react'
import { database } from '../storage/database'

const entry = 'geminiCredential'

// Keep plaintext out of IndexedDB. Same-origin code can still use the stored
// CryptoKey, so remembering a key is opt-in and only for trusted devices.
async function store(value: string) {
  const db = await database()
  if (!value) return db.delete('settings', entry)
  const wrappingKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrappingKey, new TextEncoder().encode(value))
  await db.put('settings', { wrappingKey, iv, ciphertext }, entry)
}

async function restore() {
  const record = await (await database()).get('settings', entry)
  if (!record || typeof record !== 'object' || !('wrappingKey' in record)) return ''
  const { wrappingKey, iv, ciphertext } = record
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrappingKey, ciphertext)
  return new TextDecoder().decode(bytes)
}

export function useCredential() {
  const [key, setKey] = useState('')
  const [remembered, setRemembered] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [storageError, setStorageError] = useState('')
  const queue = useRef(Promise.resolve())

  useEffect(() => {
    let active = true
    void restore().then(value => {
      if (!active) return
      setKey(value)
      setRemembered(!!value)
    }).catch(() => {
      if (active) setStorageError('This browser could not read its storage. A key you enter works until you reload or close this page.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  function remember(rememberKey: boolean) {
    const value = rememberKey ? key : ''
    setRemembered(!!value)
    setSaving(true)
    setStorageError('')
    // A clear during encryption must run after the pending write.
    const task: Promise<void> = queue.current.then(() => store(value)).catch(() => {
      if (queue.current !== task) return
      setRemembered(false)
      setStorageError(value ? 'Could not save the key. It works until you reload or close this page.'
        : 'This browser’s storage did not respond, so a saved key may still be there. Press Clear API key to try again.')
    }).finally(() => {
      if (queue.current === task) setSaving(false)
    })
    queue.current = task
  }

  function changeKey(value: string) {
    if (!value || (remembered && key !== value)) remember(false)
    setKey(value)
  }

  return { key, changeKey, remembered, remember, loading, saving, storageError }
}
