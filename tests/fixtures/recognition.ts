import { vi } from 'vitest'

export const events = () => ({ started: vi.fn(), ended: vi.fn(), error: vi.fn(), interim: vi.fn(), final: vi.fn() })

export class Recognition {
  static available = vi.fn(async (): Promise<'unavailable' | 'available' | 'downloadable' | 'downloading'> => 'available')
  static install = vi.fn(async () => true)
  lang = ''
  processLocally = false
  continuous = false
  interimResults = false
  onstart = vi.fn()
  onresult = vi.fn()
  onerror = vi.fn()
  onend = vi.fn()
  start = vi.fn()
  stop = vi.fn()
  abort = vi.fn()
}
