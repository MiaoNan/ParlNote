import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PackNeeded, prepareSpeech, SpeechProblem } from '../src/speech/speech'
import { events, Recognition } from './fixtures/recognition'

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

describe('a shared track', () => {
  const result = (transcript: string, isFinal = true) => ({ resultIndex: 0, results: [{ isFinal, 0: { transcript } }] })
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  async function share(mode: 'local' | 'browser' = 'browser') {
    const service = new Recognition()
    class API extends Recognition { constructor() { super(); return service } }
    const callbacks = events()
    const run = await prepareSpeech('fr-FR', mode, callbacks, API)
    const track = { readyState: 'live' } as { readyState: MediaStreamTrackState }
    run.start(track as MediaStreamTrack)
    service.onstart()
    return { service, callbacks, run, track }
  }

  it('is passed to every start, while the microphone gets no argument at all', async () => {
    const { service, callbacks, track } = await share()
    vi.advanceTimersByTime(8000)
    service.onerror({ error: 'no-speech' })
    service.onend()
    service.onstart()
    vi.advanceTimersByTime(60_000)
    service.onend()
    expect(service.start.mock.calls).toEqual([[track], [track], [track]])
    expect(service.start.mock.calls.every(([given]) => given === track)).toBe(true)
    // The teacher sees one recording.
    expect(callbacks.started).toHaveBeenCalledTimes(1)
    expect(callbacks.error).not.toHaveBeenCalled()
    expect(callbacks.ended).not.toHaveBeenCalled()

    const microphone = new Recognition()
    class API extends Recognition { constructor() { super(); return microphone } }
    const spoken = events()
    const run = await prepareSpeech('fr-FR', 'browser', spoken, API)
    run.start()
    vi.advanceTimersByTime(8000)
    microphone.onerror({ error: 'no-speech' })
    microphone.onend()
    vi.advanceTimersByTime(8000)
    expect(microphone.start.mock.calls).toEqual([[]])
    expect(spoken.error).toHaveBeenCalledWith(expect.any(String), 'no-speech')
    expect(spoken.ended).toHaveBeenCalledTimes(1)
  })

  it('accepts new phrases after a restart, although their numbers begin again', async () => {
    const { service, callbacks } = await share()
    service.onresult(result('Bonjour.'))
    service.onend()
    service.onresult(result('Bonjour.'))
    expect(callbacks.final.mock.calls).toEqual([['Bonjour.'], ['Bonjour.']])
  })

  it('gives up after three quick failures and says why', async () => {
    const { service, callbacks } = await share()
    for (let i = 0; i < 3; i++) {
      expect(callbacks.ended).not.toHaveBeenCalled()
      service.onerror({ error: 'network' })
      service.onend()
      vi.advanceTimersByTime(1000)
    }
    expect(service.start).toHaveBeenCalledTimes(3)
    expect(callbacks.error.mock.calls).toEqual([[expect.stringContaining('connection lost'), 'network']])
    expect(callbacks.ended).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000)
    expect(service.start).toHaveBeenCalledTimes(3)
  })

  it('gives up on a service that never answers, but not on its limit or on silence', async () => {
    const { service, callbacks } = await share()
    const fail = (error: string, after: number) => {
      vi.advanceTimersByTime(after)
      service.onerror({ error })
      service.onend()
    }
    for (let i = 0; i < 10; i++) fail('network', 300_000)
    for (let i = 0; i < 100; i++) fail('no-speech', 8000)
    expect(service.start).toHaveBeenCalledTimes(111)
    expect(callbacks.ended).not.toHaveBeenCalled()
    fail('network', 30_000)
    fail('network', 30_000)
    // Silence between two failures doesn't show that the service works.
    fail('no-speech', 8000)
    fail('network', 30_000)
    expect(callbacks.error.mock.calls).toEqual([[expect.stringContaining('connection lost'), 'network']])
    expect(callbacks.ended).toHaveBeenCalledTimes(1)
  })

  it('counts only failures in a row', async () => {
    const { service, callbacks } = await share()
    for (let i = 0; i < 12; i++) {
      if (i % 2) service.onresult(result('Oui.'))
      service.onend()
      vi.advanceTimersByTime(1000)
    }
    expect(service.start).toHaveBeenCalledTimes(13)
    expect(callbacks.ended).not.toHaveBeenCalled()
  })

  it('does not restart after Stop, a real error or the end of sharing', async () => {
    const stopped = await share()
    stopped.run.stop()
    stopped.service.onend()
    const denied = await share()
    denied.service.onerror({ error: 'not-allowed' })
    denied.service.onend()
    const gone = await share()
    gone.track.readyState = 'ended'
    gone.service.onend()
    vi.advanceTimersByTime(60_000)
    for (const { service, callbacks } of [stopped, denied, gone]) {
      expect(service.start).toHaveBeenCalledTimes(1)
      expect(callbacks.ended).toHaveBeenCalledTimes(1)
    }
    // It must not send the teacher to the microphone settings.
    expect(denied.callbacks.error.mock.calls[0][0]).toContain('shared audio')
  })

  it('ends at once when stopped while it waits to try again', async () => {
    for (const end of ['stop', 'abort'] as const) {
      const { service, callbacks, run } = await share()
      service.onend()
      run[end]()
      expect(callbacks.ended).toHaveBeenCalledTimes(end === 'stop' ? 1 : 0)
      vi.advanceTimersByTime(60_000)
      expect(service.start).toHaveBeenCalledTimes(1)
    }
  })

  it('reports a track that can no longer be read', async () => {
    const { service, callbacks } = await share()
    vi.advanceTimersByTime(8000)
    service.start.mockImplementationOnce(() => { throw new DOMException('', 'InvalidStateError') })
    service.onend()
    expect(callbacks.error).toHaveBeenCalledWith(expect.stringContaining('could not be read'), 'audio-capture')
    expect(callbacks.ended).toHaveBeenCalledTimes(1)
  })

  it('keeps the last guess that on-device recognition never makes final', async () => {
    const { service, callbacks, run } = await share('local')
    service.onresult(result('je voudrais partir', false))
    run.stop()
    service.onend()
    expect(callbacks.final.mock.calls).toEqual([['je voudrais partir']])
    expect(callbacks.interim).toHaveBeenLastCalledWith('')
    expect(callbacks.final.mock.invocationCallOrder[0]).toBeLessThan(callbacks.ended.mock.invocationCallOrder[0])

    const settled = await share('local')
    settled.service.onresult(result('je voudrais', false))
    settled.service.onresult(result('Je voudrais partir.'))
    settled.service.onend()
    expect(settled.callbacks.final.mock.calls).toEqual([['Je voudrais partir.']])
  })

  it('renews the browser service after a phrase, before its limit of five minutes', async () => {
    const { service, callbacks } = await share()
    vi.advanceTimersByTime(200_000)
    service.onresult(result('Un.'))
    expect(service.stop).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50_000)
    service.onresult({ resultIndex: 1, results: [{ isFinal: true, 0: { transcript: 'Un.' } }, { isFinal: false, 0: { transcript: 'deux' } }] })
    expect(service.stop).not.toHaveBeenCalled()
    service.onresult({ resultIndex: 1, results: [{ isFinal: true, 0: { transcript: 'Un.' } }, { isFinal: true, 0: { transcript: 'Deux.' } }] })
    expect(service.stop).toHaveBeenCalledTimes(1)
    service.onend()
    expect(service.start).toHaveBeenCalledTimes(2)
    expect(callbacks.ended).not.toHaveBeenCalled()

    const local = await share('local')
    vi.advanceTimersByTime(3_000_000)
    local.service.onresult(result('Un.'))
    expect(local.service.stop).not.toHaveBeenCalled()
  })
})
