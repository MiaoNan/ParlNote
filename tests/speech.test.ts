import { expect, it, vi } from 'vitest'
import { PackNeeded, prepareSpeech, SpeechProblem } from '../src/speech'

const events = () => ({ started: vi.fn(), ended: vi.fn(), error: vi.fn(), interim: vi.fn(), final: vi.fn() })

class Recognition {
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

it('never starts browser recognition when local recognition is uncertain', async () => {
  const service = new Recognition()
  class API extends Recognition { constructor() { super(); return service } }
  for (const status of ['unavailable', 'downloading', 'downloadable'] as const) {
    API.available.mockResolvedValueOnce(status)
    if (status === 'unavailable') API.available.mockResolvedValueOnce(status)
    await expect(prepareSpeech('fr-FR', 'local', events(), API)).rejects
      .toBeInstanceOf(status === 'downloadable' ? PackNeeded : SpeechProblem)
  }
  API.available.mockRejectedValueOnce(new Error('Blocked'))
  await expect(prepareSpeech('fr-FR', 'local', events(), API)).rejects.toThrow('Blocked')
  Object.defineProperty(service, 'processLocally', { get: () => false, set() {} })
  await expect(prepareSpeech('fr-FR', 'local', events(), API)).rejects.toBeInstanceOf(SpeechProblem)
  expect(service.start).not.toHaveBeenCalled()
  expect(API.install).not.toHaveBeenCalled()
})

it('separates changing interim text from final results and ignores replays', async () => {
  const service = new Recognition()
  class API extends Recognition { constructor() { super(); return service } }
  const callbacks = events()
  const run = await prepareSpeech('fr-FR', 'local', callbacks, API)
  run.start()
  expect(service).toMatchObject({ processLocally: true, lang: 'fr-FR', continuous: true, interimResults: true })
  const final = { isFinal: true, 0: { transcript: 'Bonjour.' } }
  const pending = { isFinal: false, 0: { transcript: 'Au' } }
  service.onresult({ resultIndex: 0, results: [final, pending] })
  expect(callbacks.interim).toHaveBeenLastCalledWith('Au')
  service.onresult({ resultIndex: 1, results: [final] })
  expect(callbacks.interim).toHaveBeenLastCalledWith('')
  service.onresult({ resultIndex: 0, results: [final, final] })
  expect(callbacks.final.mock.calls).toEqual([['Bonjour.'], ['Bonjour.']])
})

it('names a next step for a blocked service and an unsupported language', async () => {
  const service = new Recognition()
  class API extends Recognition { constructor() { super(); return service } }
  const callbacks = events()
  await prepareSpeech('fr-FR', 'local', callbacks, API)
  service.onerror({ error: 'service-not-allowed' })
  service.onerror({ error: 'language-not-supported' })
  expect(callbacks.error.mock.calls).toEqual([
    [expect.stringContaining('Try the other recognition mode or type the transcript.'), 'service-not-allowed'],
    [expect.stringContaining('Try the other French locale or recognition mode, or type the transcript.'), 'language-not-supported'],
  ])
})
