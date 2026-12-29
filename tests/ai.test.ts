import { afterEach, describe, expect, it, vi } from 'vitest'
import { fingerprint, inputFor, model, preferences, version } from '../src/ai/config'
import { errorMessage, gemini } from '../src/ai/gemini'
import { RequestSlot } from '../src/ai/request'
import { parseSuggestions, type Proposal } from '../src/ai/schema'
import { acceptSuggestion, analyzeSnapshot, dismiss, suggestions } from '../src/editor/suggestions'
import { newSession, persist, restore, validSession } from '../src/session/model'
import { annotate, correctedText, documentText, finalText, history, transcript } from '../src/transcript/transcript'

const input = (text: string) => inputFor(text, 'Où ?', 'fr-CA', preferences({ level: 'A2', explanation: 'ko' }))
const row = (original: string, replacement = 'autre', kind: Proposal['kind'] = 'teach'): Proposal => ({
  kind, original, replacement, contextBefore: '', contextAfter: '', category: 'grammar',
  reason: 'Test', confidence: 'medium',
})
const result = (text: string) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] })
const key = 'dummy-credential'
const signal = new AbortController().signal
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('Gemini boundary', () => {
  it('uses one structured request with a header, and a separate content-free connection check', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(result('{"suggestions":[]}')))
      .mockResolvedValueOnce(Response.json(result('OK')))
    vi.stubGlobal('fetch', fetch)
    const data = input('Je vais au cinéma.')
    expect(await gemini.analyze(data, key, signal)).toEqual([])
    const [url, options] = fetch.mock.calls[0]
    expect(url).toMatch(new RegExp(model.id + ':generateContent$'))
    expect(url).not.toContain(key)
    expect(options.headers['x-goog-api-key']).toBe(key)
    expect(options.signal).toBe(signal)
    expect(options.body).not.toContain(key)
    const { contents, generationConfig } = JSON.parse(options.body)
    expect(JSON.parse(contents[0].parts[0].text)).toEqual(data)
    expect(generationConfig.responseMimeType).toBe('application/json')
    expect(generationConfig.responseJsonSchema.properties.suggestions.items.properties.kind.enum)
      .toEqual(['fix', 'teach', 'reformulate'])
    await gemini.testConnection(key, signal)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1][1].body).not.toContain(data.transcript)
  })

  it.each([[401, 'API key'], [403, 'denied'], [404, 'unavailable'], [413, 'too long'], [429, 'quota'], [503, 'unavailable']] as const)(
    'sanitizes failure %d', async (status, message) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: { message: key } }, { status })))
      const error = await gemini.analyze(input('abc'), key, signal).catch(errorMessage)
      expect(error).toContain(message)
      expect(error).not.toContain(key)
    })
  it('rejects empty, malformed and blocked results, never sends a truncated source', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const value of [null, {}, result(''), result('not JSON'), result('{"suggestions":[1]}'),
      { promptFeedback: { blockReason: 'SAFETY' } }, result(key)]) {
      fetch.mockResolvedValueOnce(Response.json(value))
      await expect(gemini.analyze(input('abc'), key, signal)).rejects.toThrow(/invalid|blocked/)
    }
    fetch.mockClear()
    await expect(gemini.analyze(input('a'.repeat(100001)), key, signal)).rejects.toThrow(/too long/)
    expect(fetch).not.toHaveBeenCalled()
    expect(errorMessage(new Error(key))).not.toContain(key)
  })
  it('strips offsets, bounds output and only allows meaningful replacements', () => {
    const item = row('ami', '')
    expect(parseSuggestions({ suggestions: [{ ...item, start: 30 }] })).toEqual([item])
    for (const patch of [{ original: '' }, { replacement: 'ami' }, { kind: 'reformulate' }, { kind: 'score' },
      { reason: null }, { contextBefore: 5 }, { confidence: 1 }, { replacement: 'x'.repeat(1501) }]) {
      expect(() => parseSuggestions({ suggestions: [{ ...item, ...patch }] })).toThrow()
    }
    expect(() => parseSuggestions({ suggestions: Array(13).fill(item) })).toThrow()
  })
})

describe('reviewed source coordinates', () => {
  it('requires exact unique evidence even for identical sentences and overlapping occurrences', () => {
    const data = input('Oui. Oui. aaa')
    const item = row('Oui.')
    expect(analyzeSnapshot(data, [item, row('aa'), row('inconnu')]).pending).toEqual([])
    const resolved = analyzeSnapshot(data, [{ ...item, contextBefore: 'Oui. ', contextAfter: ' aaa' }, row('Oui. Oui.')])
    expect(resolved.pending.map(x => x.raw)).toEqual([{ start: 5, end: 9 }])
  })

  it.each(['l’été', "j'ai", '你好', '話す', '한국어', 'e\u0301', '🎵'])('anchors %s without normalizing its source', original => {
    const data = input('Été 🎤\n' + original + ' !')
    expect(analyzeSnapshot(data, [row(original)]).pending[0].raw).toEqual({ start: 7, end: 7 + original.length })
  })
  it('rejects split graphemes and stale targets', () => {
    const data = input('e\u0301 🎵 été')
    const analysis = analyzeSnapshot(data, [row('e'), row('\ud83c'), row('été')])
    expect(analysis.pending).toHaveLength(1)
    const item = suggestions(documentText(data.transcript), analysis)[0]
    expect(acceptSuggestion(documentText('été'), data, analysis, item, 'été !')).toBeUndefined()
    expect(acceptSuggestion(documentText(data.transcript), data, dismiss(analysis, item), item, 'été !')).toBeUndefined()
  })
  it('updates untouched anchors after a fix and projects tracked corrections into reformulations', () => {
    let state = history(documentText('art. Je va. Oui.'))
    let data = input(state.doc.text)
    let analysis = analyzeSnapshot(data, [row('art', 'marché', 'fix'), row('va', 'vais'), row('Oui', 'Bien sûr', 'reformulate')])
    const accept = () => {
      const item = suggestions(state.doc, analysis)[0]
      const done = acceptSuggestion(state.doc, data, analysis, item, item.replacement)!
      state = transcript(state, done.action)
      analysis = done.analysis
      data = input(state.doc.text)
      expect(analysis.fingerprint).toBe(fingerprint(data))
    }
    accept()
    expect(state.doc.edits).toHaveLength(0)
    expect(analysis.pending[0].raw.start).toBe(11)
    accept()
    expect(correctedText(state.doc)).toBe('marché. Je vais. Oui.')
    accept()
    expect(finalText(state.doc)).toBe('marché. Je vais. Bien sûr.')
    expect(analysis.pending).toEqual([])
    expect(state.doc.edits.map(e => e.intent)).toEqual(['Correct', 'Reformulate'])
  })
  it('protects teacher annotations without invalidating unrelated suggestions', () => {
    const data = input('Je va. Oui. Non.')
    let doc = annotate(documentText(data.transcript), { start: 3, end: 5 }, 'Correct', 'vais')
    doc = annotate(doc, { start: 9, end: 12 }, 'Reformulate', 'Bien sûr')
    const analysis = analyzeSnapshot(data, [row('va'), row('Oui'), row('Non')])
    const remaining = suggestions(doc, analysis)
    expect(remaining.map(p => p.original)).toEqual(['Non'])
    expect(dismiss(analysis, remaining[0]).pending).toHaveLength(2)
    expect(analysis.fingerprint).toBe(fingerprint(input(doc.text)))
  })
  it('hides competing marks until undo, without reviving dismissed or accepted items', () => {
    const data = input('Je vais à le cinéma. Oui. Non.')
    const analysis = analyzeSnapshot(data, [row('à le', 'au'), row('Oui', 'Bien'), row('Non', 'Jamais')])
    const initial = history(documentText(data.transcript))
    const [first, second, third] = suggestions(initial.doc, analysis)
    const remaining = dismiss(analysis, second)
    const accepted = acceptSuggestion(initial.doc, data, remaining, third, third.replacement)!
    let state = transcript(initial, accepted.action)
    for (const text of ['au', 'dans le']) {
      const marked = transcript(state, { type: 'correct', range: first.raw, text, caret: 10 })
      expect(suggestions(marked.doc, accepted.analysis)).toEqual([])
      expect(acceptSuggestion(marked.doc, data, accepted.analysis, first, 'au')).toBeUndefined()
      state = transcript(marked, { type: 'undo' })
      expect(suggestions(state.doc, accepted.analysis)).toEqual([first])
      expect(suggestions(transcript(state, { type: 'redo' }).doc, accepted.analysis)).toEqual([])
    }
    expect(suggestions(transcript(state, { type: 'undo' }).doc, accepted.analysis)).toEqual([first])
  })

  it('offers a wider alternative against corrected words and keeps the red/green annotation', () => {
    const data = input('Je vais à le cinéma.')
    const wording = 'Je vais au cinéma.'
    const proposal = row(data.transcript, 'Je me rends au cinéma.', 'reformulate')
    const analysis = analyzeSnapshot(data, [proposal])
    const state = transcript(history(documentText(data.transcript)), { type: 'teach', text: wording, caret: 10 })
    const [item] = suggestions(state.doc, analysis)
    expect(item.original).toBe(wording)
    expect(item.range).toEqual({ start: 0, end: wording.length })
    expect(analysis.pending[0].original).toBe(data.transcript)
    const accepted = acceptSuggestion(state.doc, data, analysis, item, item.replacement)!
    const after = transcript(state, accepted.action)
    expect(correctedText(after.doc)).toBe(wording)
    expect(finalText(after.doc)).toBe(proposal.replacement)
    expect(after.doc.edits).toContainEqual(state.doc.edits[0])
    expect(suggestions(after.doc, analysis)).toEqual([])
    expect(suggestions(state.doc, analyzeSnapshot(data, [{ ...proposal, replacement: wording }]))).toEqual([])
    for (const kind of ['fix', 'teach', 'reformulate'] as const) {
      expect(suggestions(state.doc, analyzeSnapshot(data, [row('à le', 'dans le', kind)]))).toEqual([])
    }
  })

  it('keeps unrelated fixes and teaching suggestions between two teacher edits in one sentence', () => {
    const data = input('Hier je vais à le marché de la fille avec mon parent.')
    const wording = 'Hier je suis allé à le marché de la fille avec mes parents.'
    const state = transcript(history(documentText(data.transcript)), { type: 'teach', text: wording, caret: wording.length })
    const analysis = analyzeSnapshot(data, [row('à le', 'au'), row('fille', 'ville voisine', 'fix')])
    const [teach, fix] = suggestions(state.doc, analysis)
    expect(teach.range.start).toBe(wording.indexOf('à le'))
    const applied = acceptSuggestion(state.doc, data, analysis, fix, fix.replacement)!
    const fixed = transcript(state, applied.action)
    expect(fixed.doc.removed).toEqual([])
    expect(fixed.doc.text).toBe(data.transcript.replace('fille', 'ville voisine'))
    expect(correctedText(fixed.doc)).toBe(wording.replace('fille', 'ville voisine'))
    const [pending] = suggestions(fixed.doc, applied.analysis)
    const done = acceptSuggestion(fixed.doc, input(fixed.doc.text), applied.analysis, pending, 'au')!
    expect(correctedText(transcript(fixed, done.action).doc)).toBe('Hier je suis allé au marché de la ville voisine avec mes parents.')
  })

  it('does not suggest a second insertion beside the same anchor', () => {
    const data = input('Beaucoup fruits.')
    const doc = annotate(documentText(data.transcript), { start: 0, end: data.transcript.length }, 'Correct', 'Beaucoup de fruits.')
    for (const item of [row('Beaucoup', 'Beaucoup de'), row('fruits', 'de fruits')]) {
      expect(suggestions(doc, analyzeSnapshot(data, [item]))).toEqual([])
    }
  })

  it('keys only on compatible input and persists independent results alongside old questions', () => {
    const data = input('abc')
    const analysis = analyzeSnapshot(data, [row('abc')])
    for (const patch of [{ target: 'fr-FR' }, { level: 'C1' as const }, { explanation: 'en' },
      { question: '' }, { transcript: 'ABC' }]) expect(fingerprint({ ...data, ...patch })).not.toBe(analysis.fingerprint)
    expect(preferences({ mode: 'unknown', key })).toEqual({ mode: 'Off', explanation: 'Auto', level: 'Auto' })
    const session = { ...newSession('fr-CA'), revision: 1 }
    expect(validSession(session)).toBe(true)
    const first = restore(session.questions[0])
    expect(first.analysis).toBeUndefined()
    session.questions[0] = persist({ ...first, history: history(documentText('abc')), analysis })
    session.questions.push(newSession('fr-CA').questions[0])
    expect(validSession(session)).toBe(true)
    expect(restore(structuredClone(session.questions[0])).analysis).toEqual(analysis)
    expect(restore(session.questions[1]).analysis).toBeUndefined()
    expect(restore({ ...session.questions[0], analysis: { ...analysis, version: version + 1 } }).analysis).toBeUndefined()
  })
})

it('deduplicates, aborts, times out and ignores late responses even if the provider ignores cancellation', async () => {
  vi.useFakeTimers()
  const slot = new RequestSlot()
  let release!: (s: string) => void
  const send = vi.fn((_signal: AbortSignal) => new Promise<string>(resolve => { release = resolve }))
  const done = vi.fn(), fail = vi.fn()
  const first = slot.run(send, done, fail)
  await slot.run(send, done, fail)
  expect(send).toHaveBeenCalledTimes(1)
  slot.cancel()
  expect(send.mock.calls[0][0].aborted).toBe(true)
  const finish = release
  const next = slot.run(send, done, fail)
  finish('obsolete')
  await first
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(45000)
  expect(fail).toHaveBeenCalledWith(expect.stringContaining('timed out'))
  release('late')
  await next
  expect(done).not.toHaveBeenCalled()
})
