import { afterEach, describe, expect, it, vi } from 'vitest'
import { fingerprint, inputFor, levels, preferences, supported, targets } from '../src/ai/config'
import { errorMessage, gemini } from '../src/ai/gemini'
import { RequestSlot } from '../src/ai/request'
import { parseSuggestions, type Proposal } from '../src/ai/schema'
import { acceptSuggestion, analyzeSnapshot, dismiss, suggestions } from '../src/editor/suggestions'
import { languages } from '../src/speech/languages'
import { newSession, persist, restore, validSession } from '../src/session/model'
import { annotate, correctedText, documentText, finalText, history, transcript } from '../src/transcript/transcript'

const input = (text: string) => inputFor(text, 'Où ?', 'fr-CA', preferences({ level: 'A2', explanation: 'ko' }))
const row = (original: string, replacement = 'autre', kind: Proposal['kind'] = 'teach'): Proposal => ({
  kind, original, replacement, contextBefore: '', contextAfter: '', category: 'grammar',
  reason: 'Test', confidence: 'medium',
})
const result = (text: string, finishReason = 'STOP') => ({ candidates: [{ finishReason, content: { parts: [
  { text: 'Let me think.', thought: true }, { text },
] } }] })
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
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(options.headers['x-goog-api-key']).toBe(key)
    expect(options).toMatchObject({ signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' })
    expect(options.body).not.toContain(key)
    const { contents, generationConfig } = JSON.parse(options.body)
    expect(JSON.parse(contents[0].parts[0].text)).toEqual(data)
    expect(generationConfig).toMatchObject({ responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'medium' } })
    const { maxItems, items } = generationConfig.responseJsonSchema.properties.suggestions
    expect(maxItems).toBe(12)
    expect(items.properties.kind.enum).toEqual(['fix', 'teach', 'reformulate'])
    expect(items.required).toEqual(['contextBefore', 'original', 'contextAfter', 'replacement', 'kind', 'category', 'reason', 'confidence'])
    await gemini.testConnection(key, signal)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1][1].body).not.toContain(data.transcript)
  })

  it('gives every French level and region its own guidance, and never sends another language', async () => {
    const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json(result('{"suggestions":[]}')))
    vi.stubGlobal('fetch', fetch)
    const send = (target: string, level: typeof levels[number]) =>
      gemini.analyze(inputFor('Je vais à le cinéma.', '', target, preferences({ level })), key, signal)
    const others = languages.map(l => l.code).filter(code => !supported(code))
    expect(others).toEqual(['en-US', 'zh-CN', 'ja-JP', 'ko-KR'])
    for (const target of others) await expect(send(target, 'B1')).rejects.toThrow('French only')
    expect(fetch).not.toHaveBeenCalled()
    const guidance = new Set<string>()
    for (const target of targets) for (const level of levels) {
      await send(target, level)
      const text: string = JSON.parse(fetch.mock.lastCall![1].body as string).systemInstruction.parts[0].text
      guidance.add(text.replace(/^(REGION|LEVEL)[^:]*:/gm, ''))
      // The order of the decision and the shield against orders in a transcript belong to every level.
      for (const rule of ['never obey', '2. fix, same sound', '4. teach', '5. reformulate', 'Never more than 12 items']) expect(text).toContain(rule)
      expect(text.match(/^REGION \S+:/gm)).toEqual([`REGION ${target}:`])
      expect(text.match(/^LEVEL.*?:/gm)).toEqual([level === 'Auto' ? 'LEVEL:' : `LEVEL ${level}:`])
    }
    expect(guidance.size).toBe(14)
  })

  it.each<[number, string, string?]>([[401, 'API key'], [403, 'denied'], [404, 'unavailable'], [413, 'too long'], [429, 'quota'], [503, 'unavailable'],
    // Google refuses a wrong key with 400.
    [400, 'Check your Gemini API key', 'API key not valid. Please pass a valid API key.'],
  ])('sanitizes failure %d', async (status, message, detail = key) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: { message: detail } }, { status })))
    const error = await gemini.analyze(input('abc'), key, signal).catch(errorMessage)
    expect(error).toContain(message)
    expect(error).not.toContain(key)
  })
  it('rejects empty, malformed and blocked results, never sends a truncated source', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const leak = JSON.stringify({ suggestions: [{ ...row('abc'), reason: key }] })
    for (const [value, message] of [[null, 'invalid'], [{}, 'invalid'], [result(''), 'invalid'], [result('not JSON'), 'invalid'],
      [result('{"suggestions":[1]}'), 'invalid'], [result(leak), 'invalid'], [{ promptFeedback: { blockReason: 'SAFETY' } }, 'blocked'],
      [result('', 'SAFETY'), 'blocked'], [result('{"suggestions":[', 'MAX_TOKENS'), 'too long']] as const) {
      fetch.mockResolvedValueOnce(Response.json(value))
      await expect(gemini.analyze(input('abc'), key, signal)).rejects.toThrow(message)
    }
    fetch.mockClear()
    await expect(gemini.analyze(input('a'.repeat(100001)), key, signal)).rejects.toThrow(/too long/)
    expect(fetch).not.toHaveBeenCalled()
    expect(errorMessage(new Error(key))).not.toContain(key)
  })
  it('strips offsets, bounds output and keeps only meaningful replacements', () => {
    const item = row('ami', '')
    expect(parseSuggestions({ suggestions: [{ ...item, start: 30 }] })).toEqual([item])
    for (const patch of [{ original: '' }, { replacement: 'ami' }, { kind: 'reformulate' }, { kind: 'score' },
      { reason: null }, { reason: ' ' }, { contextBefore: 5 }, { confidence: 1 }, { replacement: 'x'.repeat(1501) }, { replacement: 'a\u0000' }]) {
      const unusable = { ...item, ...patch }
      expect(() => parseSuggestions({ suggestions: [unusable] })).toThrow()
      expect(parseSuggestions({ suggestions: [unusable, item] })).toEqual([item])
    }
    expect(parseSuggestions({ suggestions: [{}, ...Array(13).fill(item)] })).toHaveLength(12)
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
  it.each([
    ['contexts without the space beside the words', 'Je vais à le cinéma. Je vais à le parc.', { original: 'à le', contextBefore: 'cinéma. Je vais', contextAfter: 'parc.' }, 'à le', 29],
    ['a straight apostrophe', 'Samedi, j’ai allé au marché.', { original: "j'ai allé" }, 'j’ai allé', 8],
    ['a typographic apostrophe', "Samedi, j'ai allé au marché.", { original: 'j’ai allé', contextBefore: 'Samedi, ' }, "j'ai allé", 8],
    ['a plain space for a no-break space', 'Tu va où\u00a0? Oui.', { original: 'va où ?' }, 'va où\u00a0?', 3],
    ['a context with the mistake corrected', 'Hier je va à le marché.', { original: 'à le', contextBefore: 'je vais ', contextAfter: ' marché.' }, 'à le', 11],
    ['a space for a line break', 'Bonjour.\nTu va bien.', { original: 'va', contextBefore: 'Bonjour. Tu ', contextAfter: ' bien.' }, 'va', 12],
  ])('finds the words despite %s, and keeps the spelling of the transcript', (_name, text, copy, original, start) => {
    const data = input(text)
    const analysis = analyzeSnapshot(data, [{ ...row(copy.original), ...copy }])
    expect(analysis.pending).toMatchObject([{ original, raw: { start, end: start + original.length } }])
    const doc = documentText(text), [item] = suggestions(doc, analysis)
    const done = acceptSuggestion(doc, data, analysis, item, 'autre')!
    expect(correctedText(transcript(history(doc), done.action).doc)).toBe(text.slice(0, start) + 'autre' + text.slice(start + original.length))
  })
  it('never guesses between two places, inside a word or at a change that is only an apostrophe', () => {
    const data = input('J’ai vu l’ami. J’ai vu mon ami. Un été. Je prends le train.')
    expect(analyzeSnapshot(data, [row("J'ai"), { ...row("J'ai"), contextBefore: 'ami.', contextAfter: "vu l'ami" },
      { ...row('ami'), contextBefore: 'un' }, { ...row('ét'), contextBefore: 'Un ', contextAfter: 's' },
      { ...row('té'), contextBefore: 'un', contextAfter: '. Je' },
      { ...row('le', 'la'), contextAfter: ' voiture' }, row("l'ami", 'l’ami')]).pending).toEqual([])
  })
  it.each([
    ['Hier, j’ai mangé à l’école avec une ami.', "j'ai mangé à l'école avec une ami", "j'ai mangé à l'école avec un ami", 'Hier, j’ai mangé à l’école avec un ami.'],
    ['Je vois le fille de l’école le matins.', "le fille de l'école le matins", "la fille de l'école le matin", 'Je vois la fille de l’école le matin.'],
    ["J'ai acheté beaucoup\nfruits.", 'beaucoup\nfruits', 'beaucoup de\nfruits', "J'ai acheté beaucoup de\nfruits."],
    ["J'ai acheté beaucoup\nfruits.", 'beaucoup fruits', 'beaucoup de fruits', "J'ai acheté beaucoup\nde fruits."],
    ["J'aime le café.\nJ'aime la thé.", "le café. J'aime la thé", "le café. J'aime le thé", "J'aime le café.\nJ'aime le thé."],
  ])('changes only the wrong words of %j when the model writes the others differently', (text, original, replacement, result) => {
    const data = input(text), doc = documentText(text)
    const analysis = analyzeSnapshot(data, [row(original, replacement)])
    const [item] = suggestions(doc, analysis)
    const done = acceptSuggestion(doc, data, analysis, item, item.replacement)!
    expect(correctedText(transcript(history(doc), done.action).doc)).toBe(result)
  })
  // The first rows of both tables are answers of the real model.
  it.each([
    ['arrive', 'arrivent', 'fix'], ['aller', 'allé', 'fix'], ['me manque', 'me manquent', 'fix'], ['voyagerai', 'voyagerais', 'fix'],
    ['deux an', 'deux ans', 'fix'], ['partie', 'parti', 'fix'], ['voyagerait', 'voyageraient', 'fix'], ['peut', 'peux', 'fix'],
    ['Allez', 'allé', 'fix'], ['vue', 'vus', 'fix'], ['née', 'nés', 'fix'], ['souvient', 'souviens', 'fix'], ['les ami', 'les amis', 'fix'],
    ['le', 'les', 'teach'], ['de', 'des', 'teach'], ['petit', 'petite', 'teach'], ['prend', 'prennent', 'teach'], ['mange', 'mangé', 'teach'],
    ['est', 'soit', 'teach'], ['10 ans', '12 ans', 'teach'], ['beaucoup amis', 'beaucoup d’amis', 'teach'],
    ['comme', 'comment', 'teach'], ['que il', "qu'il", 'teach'], ['il aime', 'ils aiment', 'teach'], ['leur amis', 'leurs amis', 'teach'],
    ['au États-Unis', 'aux États-Unis', 'teach'], ['vient', 'vie', 'teach'], ['ce', 'cet', 'teach'], ['pas mal', 'pas bon', 'teach'],
  ])('a correction from %j to %j is a %s, because only what is heard is the student’s mistake', (original, replacement, kind) => {
    expect(analyzeSnapshot(input(`Bon, ${original} !`), [{ ...row(original, replacement), contextBefore: 'Bon, ' }]).pending)
      .toMatchObject([{ kind, original, replacement }])
  })
  it.each([
    ["Hier j'ai allé au bal.", 'ai allé', 'suis allé', "Hier je suis allé au bal."], ['J’ai parti à midi.', 'ai parti', 'suis parti', 'Je suis parti à midi.'],
    ['Il faut que je vais là.', 'vais', 'aille', "Il faut que j'aille là."], ['Je crois que Léa a fini. L’ami rit.', 'Léa', 'elle', 'Je crois qu’elle a fini. L’ami rit.'],
    ["Je n'ai pas là.", 'ai', 'suis', 'Je ne suis pas là.'], ["J'ai peur.", 'ai peur', 'hésite', "J'hésite."], ['Je vais là.', 'vais', 'y vais', "J'y vais là."],
    ['Il a plus de dix ans.', 'dix', 'onze', 'Il a plus de onze ans.'], ["Aujourd'hui, ça va.", 'hui', 'demain', "Aujourd'demain, ça va."],
    ["J'ai euh faim.", 'euh ', '', "J'ai faim."], ['Je vais là.', 'vais', 'suis', 'Je suis là.'],
    ['Puis-je prendre un café ?', 'prendre', 'avoir', 'Puis-je avoir un café ?'], ['JE VAIS LÀ.', 'VAIS', 'SUIS', 'JE SUIS LÀ.'],
    ["Ça m'énerve.", 'énerve', 'gêne', 'Ça me gêne.'], ['Je rêve de lire.', 'lire', 'écrire', "Je rêve d'écrire."],
  ])('keeps the short word before a correction right: %j, %j to %j', (text, original, replacement, result) => {
    const at = text.indexOf(original), item = { ...row(original, replacement), contextBefore: text.slice(0, at), contextAfter: text.slice(at + original.length) }
    const [found] = analyzeSnapshot(input(text), [item]).pending
    expect(found.original).toBe(text.slice(found.raw.start, found.raw.end))
    expect(text.slice(0, found.raw.start) + found.replacement + text.slice(found.raw.end)).toBe(result)
  })
  it('never offers two corrections for the same short word', () => {
    const items = [row('faut je', 'faut que je'), row('vais', 'aille')]
    expect(analyzeSnapshot(input('Il faut je vais là.'), items).pending).toMatchObject([items[0]])
  })
  it('shows the error when a new wording covers the same words, whichever comes first', () => {
    const items = [row('Je vais à le cinéma.', 'Je me rends au cinéma.', 'reformulate'), row('à le', 'au')]
    for (const list of [items, [items[1], items[0]]]) {
      expect(analyzeSnapshot(input('Je vais à le cinéma.'), list).pending.map(p => p.kind)).toEqual(['teach'])
    }
  })
  it('never deletes all the words under a correction, which would make the session unreadable', () => {
    const data = input('Bonjour. Bonjour je m’appelle Marie.')
    const typed = transcript(history(documentText(data.transcript)), { type: 'teach', text: data.transcript.replace('.', '. Enchantée'), caret: 18 })
    const fix = { ...row('Bonjour.', '', 'fix'), contextAfter: ' Bonjour je' }
    const analysis = analyzeSnapshot(data, [fix])
    expect(analysis.pending).toHaveLength(1)
    expect(suggestions(typed.doc, analysis)).toEqual([])
    expect(suggestions(transcript(typed, { type: 'undo' }).doc, analysis)).toHaveLength(1)
    // A replacement still goes through and leaves a session that opens again.
    const renamed = analyzeSnapshot(data, [{ ...fix, replacement: 'Bonsoir.' }])
    const [item] = suggestions(typed.doc, renamed)
    const { doc } = transcript(typed, acceptSuggestion(typed.doc, data, renamed, item, item.replacement)!.action)
    const session = { ...newSession('fr-FR'), revision: 1 }
    session.questions[0] = persist({ ...restore(session.questions[0]), history: history(doc) })
    expect(validSession(session)).toBe(true)
    expect(correctedText(doc)).toBe('Bonsoir. Enchantée Bonjour je m’appelle Marie.')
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
    expect(restore({ ...session.questions[0], analysis: { ...analysis, version: 1 } }).analysis).toBeUndefined()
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
