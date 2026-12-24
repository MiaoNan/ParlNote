import { expect, it } from 'vitest'
import { PackNeeded, prepareSpeech } from '../src/speech/speech'
import { events, Recognition } from './fixtures/recognition'

it('never starts browser recognition when local recognition is uncertain', async () => {
  const service = new Recognition()
  class API extends Recognition { constructor() { super(); return service } }
  for (const status of ['unavailable', 'downloading', 'downloadable'] as const) {
    API.available.mockResolvedValueOnce(status)
    if (status === 'unavailable') API.available.mockResolvedValueOnce(status)
    await expect(prepareSpeech('fr-FR', 'local', events(), API)).rejects
      .toBeInstanceOf(status === 'downloadable' ? PackNeeded : Error)
  }
  API.available.mockRejectedValueOnce(new Error('Blocked'))
  await expect(prepareSpeech('fr-FR', 'local', events(), API)).rejects.toThrow('Blocked')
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
