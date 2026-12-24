import { describe, expect, it } from 'vitest'
import { annotate, cleanText, compare, documentText, draftOf, draftOver, exampleDocument, fix, handout, history, passages, removalNotice, teach, transcript, type DocumentText, type History } from '../src/transcript'

const examples: [string, string, string[]][] = [
  ['Je vais à le cinéma.', 'Je vais au cinéma.', ['-à le', '+au']],
  ["J'ai acheté beaucoup fruits.", "J'ai acheté beaucoup de fruits.", ['+de']],
  ['Je regarde à la télévision.', 'Je regarde la télévision.', ['-à']],
  ["Hier, j'ai allé au marché.", 'Hier, je suis allé au marché.', ["-j'ai", '+je suis']],
  ["Hier, j'ai allé à le marché et j'ai acheté beaucoup fruits.",
    "Hier, je suis allé au marché et j'ai acheté beaucoup de fruits.", ["-j'ai", '+je suis', '-à le', '+au', '+de']],
  ['Je vais aller y demain.', 'Je vais y aller demain.', ['-aller', '+aller']],
  ["Je suis alle a l'ecole.", "Je suis allé à l'école.", ["-alle a l'ecole", "+allé à l'école"]],
  ['Est-ce que tu viens ?', 'Est-ce que tu viens !', ['-?', '+!']],
  ['Ça va très bien.', 'Ça va tre\u0300s bien.', []],
  ['Il s’est trompé.', 'Il s’est trompé.', []],
]

// Only the handout passages that carry feedback.
function annotated(doc: DocumentText) {
  return handout(doc).filter(p => p.pieces.some(piece => piece.edit) || p.alternatives.length)
}

describe('French comparison', () => {
  it.each(examples)('%s', (original, corrected, expected) => {
    const parts = compare(original, corrected)
    expect(parts.filter(p => p.added || p.removed).map(p => (p.added ? '+' : '-') + p.value.trim())).toEqual(expected)
    const doc = annotate(documentText(original), { start: 0, end: original.length }, 'Correct', corrected)
    expect(doc.text).toBe(original)
    expect(cleanText(doc, passages(doc)[0]).normalize()).toBe(corrected.normalize())
  })

  const decomposed = (text: string) => text.normalize('NFD')
  const marks = (original: string, corrected: string) => compare(original, corrected)
    .filter(p => p.added || p.removed).map(p => (p.added ? '+' : '-') + p.value)

  it.each<[string, string, string[]]>([
    ['Tu viens?', 'Tu viens ?', ['+ ']],
    ['Tu viens ?', 'Tu viens?', ['- ']],
    ['Tu viens?', 'Tu viens\u202f?', ['+\u202f']],
    ['Il  dort.', 'Il dort.', ['- ']],
    ['Tu viens?', 'Tu dors ?', ['-viens', '+dors', '+ ']],
    ['Tu viens?', 'Tu viens demain ?', ['+ demain', '+ ']],
    ['Tu viens demain ?', 'Tu viens?', ['- demain', '- ']],
    ['Il va peut être venir.', 'Il va peut-être venir.', ['- ', '+-']],
    ['Il est très-content.', 'Il est très content.', ['--', '+ ']],
    ['Il arrive. Il dort.', 'Il arrive.\nIl dort.', ['- ', '+\n']],
    ['Je vais au\ncinéma.', 'Je vais au cinéma.', ['-\n', '+ ']],
    ['Je vais\nà le cinéma.', 'Je vais au cinéma.', ['-\n', '-à le', '+ ', '+au']],
  ])('marks a change of spacing: %j to %j', (original, corrected, expected) => {
    expect(marks(original, corrected)).toEqual(expected)
  })

  it.each<[string, string, string[]]>([
    ['Il mange et il dort.', 'Il mange. Il dort.', ['- et il', '+. Il']],
    ['Il mange. Il dort.', 'Il mange et il dort.', ['-. Il', '+ et il']],
    ['Tu viens.', 'Tu viens ?', ['-.', '+ ?']],
    ['Il va peut-être là.', 'Il va peut bien être là.', ['--', '+ bien ']],
    ['Il est grand, beau.', 'Il est grand et beau.', ['-,', '+ et']],
    ['Il en a, je crois.', 'Il en a 2 je crois.', ['-,', '+ 2']],
    ['Oui, non, bon, fin.', 'Oui ! non : bon ; fin.', ['-,', '+ !', '-,', '+ :', '-,', '+ ;']],
    ['Il vient, lui, ce soir.', 'Il vient – lui — ce soir.', ['-,', '+ –', '-,', '+ —']],
    ['Ça coûte 50€.', 'Ça coûte 50 euros.', ['-€', '+ euros']],
    ['Il a 50 pour cent.', 'Il a 50%.', ['- pour cent', '+%']],
    ['Il dit "oui".', 'Il dit « oui ».', ['-"', '+« ', '-"', '+ »']],
    ['Il arrive. Tu dors.', 'Il arrive. Elle mange. Tu dors.', ['+Elle mange. ']],
    ["Il s'est trompé.", 'Il s’est trompé.', ["-s'est", '+s’est']],
    [decomposed('Il a mangé à le café.'), decomposed('Il a mangé au café.'), [decomposed('-à le'), '+au']],
    [decomposed('Il a mangé à le café.'), 'Il a mangé au café.', [decomposed('-à le'), '+au']],
    [decomposed('Il est allé.'), decomposed('Il est allée.'), [decomposed('-allé'), decomposed('+allée')]],
    [decomposed('Il est né hier.'), 'Il est "hier".', [decomposed('-né '), '+"', '+"']],
  ])('leaves the spaces around changed words alone: %j to %j', (original, corrected, expected) => {
    expect(marks(original, corrected)).toEqual(expected)
  })

  it('takes one kind of space for another', () => {
    const doc = documentText('Tu viens à le café ?')
    expect(teach(doc, 'Tu viens à le café\u00a0?', 19).edits).toEqual([])
    const corrected = 'Tu viens au café\u202f?'
    expect(marks(doc.text, corrected)).toEqual(['-à le', '+au'])
    expect(cleanText(doc, passages(teach(doc, corrected, 11))[0])).toBe(corrected)
  })

  it('rebuilds both texts from the parts and marks every stored correction', () => {
    let seed = 5
    const random = (below: number) => (seed = seed * 48271 % 2147483647) % below
    const bits = ['à', 'a\u0300', 'été', 'e\u0301te\u0301', 'le', "l'ami", 'l’ami', '-', ',', '.', '?', '«',
      ' ', ' ', ' ', '\u00a0', '\u202f', '\n']
    const text = () => Array.from({ length: random(9) }, () => bits[random(bits.length)])
    const read = (value: string) => value.normalize().replace(/[\u00a0\u202f]/g, ' ')
    for (let i = 0; i < 5000; i++) {
      const before = text(), after = text(), original = [...before, ...text()].join('')
      const corrected = [...before, ...after].join('')
      const parts = compare(original, corrected)
      expect(parts.filter(p => !p.removed).map(p => p.value).join('')).toBe(corrected)
      expect(read(parts.filter(p => !p.added).map(p => p.value).join(''))).toBe(read(original))
      const doc = annotate(documentText(original), { start: 0, end: original.length }, 'Correct', corrected)
      if (original) expect(doc.edits.length > 0).toBe(parts.some(p => p.added || p.removed))
    }
  })

  it('keeps a reformulation separate from a correction', () => {
    const original = "J'ai beaucoup aimé le film."
    const alternative = "Le film m'a beaucoup plu."
    const doc = annotate(documentText(original), { start: 0, end: original.length }, 'Reformulate', alternative)
    expect(doc.text).toBe(original)
    expect(doc.edits[0].intent).toBe('Reformulate')
    expect(annotated(doc)[0].alternatives[0].text).toBe(alternative)
    expect(clean(doc)).toBe(original)
  })
})

function heard(state: History, text: string) {
  const result = { id: crypto.randomUUID(), originalTranscript: text, timestampMs: state.doc.speech.length * 1000 }
  return transcript(state, { type: 'speech', result })
}

function clean(doc: DocumentText) {
  return passages(doc).map(p => cleanText(doc, p)).join('')
}

function typeOver(doc: DocumentText, selected: string, typed: string) {
  const start = clean(doc).indexOf(selected)
  return draftOver(doc, { start, end: start + selected.length }, typed)
}

function reformulate(doc: DocumentText, selected: string, typed: string) {
  const { range, text } = typeOver(doc, selected, typed)!
  return annotate(doc, range, 'Reformulate', text)
}

function alternatives(doc: DocumentText) {
  return passages(doc).flatMap(p => p.alternatives.map(edit => edit.text))
}

describe('continuous transcript', () => {
  it('appends recognizer output without inserting timestamp or line breaks', () => {
    let state = heard(history(), ' Je vais à Paris')
    state = heard(state, '.')
    state = heard(state, ' Je suis à la gare.')
    expect(state.doc.text).toBe('Je vais à Paris. Je suis à la gare.')
    expect(state.doc.speech).toHaveLength(3)
    expect(passages(state.doc)).toHaveLength(2)
    const fixed = fix(state.doc, 'Je vais à Bordeaux.\nJe suis à la gare.')
    expect(fixed.speech[0].originalTranscript).toBe(' Je vais à Paris')
    expect(annotated(fixed)).toHaveLength(0)
    expect(clean(fixed)).toBe(fixed.text)
  })

  it('undo and redo retain subsequent dictation, even when words repeat', () => {
    let state = heard(history(), 'Je vais à Paris.')
    state = transcript(state, { type: 'fix', text: 'Je vais à Bordeaux.' })
    state = heard(state, 'Oui.')
    state = transcript(state, { type: 'undo' })
    expect(state.doc.text).toBe('Je vais à Paris. Oui.')
    state = heard(state, 'Oui.')
    state = transcript(state, { type: 'redo' })
    expect(state.doc.text).toBe('Je vais à Bordeaux. Oui. Oui.')
    expect(state.doc.speech).toHaveLength(3)
  })

  it('supports a phrase spanning multiple final events and multiple edits in one sentence', () => {
    const doc = heard(heard(history(), 'Hier, il vas à'), 'le marché. Tout va bien.').doc
    const start = doc.text.indexOf('à le')
    const first = annotate(doc, { start, end: start + 4 }, 'Correct', 'au')
    const corrected = annotate(first, { start: 9, end: 12 }, 'Correct', 'va')
    expect(clean(corrected)).toBe('Hier, il va au marché. Tout va bien.')
    expect(annotated(corrected)).toHaveLength(1)
    const restored = annotate(corrected, { start, end: start + 4 }, 'Correct', 'à le')
    expect(clean(restored)).toBe('Hier, il va à le marché. Tout va bien.')
  })

  it('moves unaffected edits, and undo restores overlapping edits', () => {
    const doc = annotate(documentText('Il vas bien.'), { start: 3, end: 6 }, 'Correct', 'va')
    const shifted = fix(doc, 'Ce matin, il vas bien.')
    expect(clean(shifted)).toBe('Ce matin, il va bien.')
    let state = transcript(history(shifted), { type: 'fix', text: 'Ce matin, il va bien.' })
    expect(state.doc.edits).toHaveLength(0)
    state = transcript(state, { type: 'undo' })
    expect(state.doc).toEqual(shifted)
  })

  it('changes only the line or the repeated word that was edited', () => {
    const marked = (text: string, start: number) =>
      annotate(documentText(text), { start, end: start + 3 }, 'Correct', 'non')
    const lines = fix(marked('Un.\nDeux.\noui.', 10), 'Un.\nDeux mots.\noui.', 13)
    expect(clean(lines)).toBe('Un.\nDeux mots.\nnon.')
    expect(clean(fix(marked('oui oui', 0), 'oui oui oui', 4))).toBe('oui non oui')
    expect(clean(fix(marked('oui oui', 4), 'oui oui oui', 4))).toBe('oui oui non')
    expect(clean(fix(marked('oui oui', 4), 'oui', 0))).toBe('non')
    expect(clean(fix(marked('oui oui', 0), 'oui ', 4))).toBe('non ')
  })

  it('says which feedback a fix removed until undo has restored all of it', () => {
    function replace(state: History, from: string, to: string) {
      const at = state.doc.text.indexOf(from)
      const text = state.doc.text.replace(from, to)
      return transcript(state, { type: 'fix', text, caret: at + to.length })
    }
    const correction = 'Removed a correction. Undo to restore.'
    let state = replace(history(exampleDocument()), 'Lyon', 'Lille')
    expect(removalNotice(state)).toBe('')
    state = replace(state, 'marché', 'm')
    expect(removalNotice(state)).toBe(correction)
    state = heard(replace(state, 'au m', 'au musée'), 'Oui.')
    expect(removalNotice(state)).toBe(correction)
    state = replace(state, 'aimé', 'adoré')
    expect(removalNotice(state)).toBe('Removed a correction and an alternative. Undo to restore.')
    state = transcript(state, { type: 'undo' })
    expect(removalNotice(state)).toBe(correction)
    state = transcript(transcript(state, { type: 'undo' }), { type: 'undo' })
    expect(removalNotice(state)).toBe('')
    expect(removalNotice(transcript(state, { type: 'redo' }))).toBe(correction)
    const cleared = transcript(state, { type: 'fix', text: '' })
    expect(removalNotice(cleared)).toBe('Removed 3 corrections and an alternative. Undo to restore.')
  })

  it('forgets a dismissed notice until redo removes the feedback again', () => {
    let state = history(annotate(documentText('Il vas bien.'), { start: 3, end: 6 }, 'Correct', 'va'))
    for (const text of ['Il v bien.', 'Il va bien.']) state = transcript(state, { type: 'fix', text, caret: 5 })
    state = transcript(state, { type: 'dismiss' })
    expect(removalNotice(state)).toBe('')
    state = transcript(state, { type: 'undo' })
    expect(removalNotice(state)).toBe('')
    expect(removalNotice(transcript(state, { type: 'redo' }))).toBe('')
    state = transcript(state, { type: 'undo' })
    expect(state.doc.edits).toHaveLength(1)
    expect(removalNotice(state)).toBe('')
    expect(removalNotice(transcript(state, { type: 'redo' }))).toBe('Removed a correction. Undo to restore.')
  })

  it('reports nothing for the example, however it comes and goes', () => {
    let state = history(annotate(documentText('Il vas'), { start: 3, end: 6 }, 'Correct', 'va'))
    for (const type of ['clear', 'undo', 'redo'] as const) {
      state = transcript(state, { type })
      expect(removalNotice(state)).toBe('')
    }
    state = transcript(transcript(state, { type: 'undo' }), { type: 'fix', text: '' })
    expect(removalNotice(state)).toBe('Removed a correction. Undo to restore.')
    state = transcript(transcript(state, { type: 'example' }), { type: 'dismiss' })
    for (const type of ['clear', 'dismiss', 'undo', 'undo'] as const) {
      state = transcript(state, { type })
      expect(removalNotice(state)).toBe('')
    }
    expect(state.doc.text).toBe('')
  })

  it('keeps a phrase heard after clearing the example when that is undone', () => {
    let state = transcript(heard(history(), 'Un.'), { type: 'example' })
    state = heard(transcript(state, { type: 'clear' }), 'Deux.')
    state = transcript(state, { type: 'undo' })
    expect(state.doc.text).toContain('Deux.')
    expect(state.doc.speech.map(phrase => phrase.originalTranscript)).toContain('Deux.')
  })

  it('stops offering undo when the history no longer reaches the feedback', () => {
    let state = history(annotate(documentText('Il vas'), { start: 3, end: 6 }, 'Correct', 'va'))
    state = transcript(state, { type: 'fix', text: 'Il va' })
    for (let i = 0; i < 99; i++) state = transcript(state, { type: 'fix', text: state.doc.text + 'a' })
    expect(removalNotice(state)).toContain('Undo to restore.')
    state = transcript(state, { type: 'fix', text: state.doc.text + '.' })
    expect(removalNotice(state)).toBe('Removed a correction.')
    while (state.past.length) state = transcript(state, { type: 'undo' })
    expect(removalNotice(state)).toBe('Removed a correction.')
  })

  it('renders a multi-sentence edit once and keeps all surrounding text', () => {
    const original = 'Au début. Très bien. Merci. Et toi ?'
    const corrected = annotate(documentText(original), { start: 10, end: 27 }, 'Correct', 'Ça va, merci.')
    expect(clean(corrected)).toBe('Au début. Ça va, merci. Et toi ?')
    expect(annotated(corrected)).toHaveLength(1)
    const reformulated = annotate(documentText(original), { start: 10, end: 27 }, 'Reformulate', 'Ça va, merci.')
    expect(clean(reformulated)).toBe(original)
    expect(alternatives(reformulated)).toEqual(['Ça va, merci.'])
    expect(annotated(reformulated)).toHaveLength(1)
  })

  it('handles empty input, manual breaks and long transcripts', () => {
    expect(handout(documentText('   '))).toHaveLength(0)
    const text = Array.from({ length: 1000 }, (_, i) => 'Bonjour ' + i + '.').join('\n')
    const doc = documentText(text)
    expect(clean(doc)).toBe(text)
    expect(handout(doc)).toHaveLength(1000)
  })
})

describe('sentence times', () => {
  const two = heard(heard(history(), 'Bonjour.'), 'Je parle français.')

  function times({ doc }: History) {
    return passages(doc).map(p => p.timestampMs)
  }

  // One change per key, as the browser reports it.
  function type(state: History, caret: number, words: string) {
    for (const key of words) {
      const { text } = state.doc
      state = transcript(state, { type: 'fix', text: text.slice(0, caret) + key + text.slice(caret), caret: ++caret })
    }
    return state
  }

  it('prints the time of the first phrase in a sentence, and one time for every sentence of a phrase', () => {
    expect(times(heard(heard(history(), 'Hier, je suis allé à'), 'Lyon. Il a plu. Et toi ?'))).toEqual([0, 1000, 1000])
    expect(times(heard(heard(history(), 'Je parle'), '.'))).toEqual([0])
    expect(times(heard(heard(history(), 'Je parle'), '. Et toi ?'))).toEqual([0, 1000])
  })

  it('keeps the time of a phrase when words are added in front, inside or after', () => {
    expect(times(type(two, 9, 'Donc '))).toEqual([0, 1000])
    expect(times(type(two, 0, 'Euh, '))).toEqual([0, 1000])
    expect(times(type(two, 11, 'ne '))).toEqual([0, 1000])
    expect(times(type(two, 27, ' Oui.'))).toEqual([0, 1000, undefined])
    expect(times(type(heard(history(), 'Il pleut. Et toi ?'), 10, 'Je crois. '))).toEqual([0, 0, 0])
  })

  it('gives a typed sentence no time, even when it starts like the next phrase', () => {
    const typed = type(two, 9, 'Je crois. ')
    expect(typed.doc.text).toBe('Bonjour. Je crois. Je parle français.')
    expect(times(typed)).toEqual([0, undefined, 1000])
    expect(times(type(history(), 0, 'Oui. Non.'))).toEqual([undefined, undefined])
  })

  it('keeps the time of a phrase that is retyped, but not of one that is deleted', () => {
    const over = transcript(two, { type: 'fix', text: 'Salut. Je parle français.', caret: 5 })
    expect(times(over)).toEqual([0, 1000])
    const spaceAfter = transcript(two, { type: 'fix', text: 'SJe parle français.', caret: 1 })
    expect(times(type(spaceAfter, 1, 'alut. '))).toEqual([0, 1000])
    const spaceBefore = transcript(heard(heard(history(), 'Ça va ?'), 'Oui.'), { type: 'fix', text: 'Ça va ?N', caret: 8 })
    expect(times(type(spaceBefore, 8, 'on.'))).toEqual([0, 1000])
    const across = transcript(two, { type: 'fix', text: 'Bonsoir. Et moi. On parle français.', caret: 19 })
    expect(times(across)).toEqual([0, undefined, 1000])
    const first = transcript(two, { type: 'fix', text: ' Je parle français.', caret: 0 })
    expect(times(first)).toEqual([1000])
    expect(times(type(first, 0, 'Oui.'))).toEqual([undefined, 1000])
    const last = transcript(two, { type: 'fix', text: 'Bonjour. ', caret: 9 })
    expect(times(type(last, 9, 'Oui.'))).toEqual([0, undefined])
    const period = transcript(two, { type: 'fix', text: 'Bonjour. .', caret: 9 })
    expect(times(type(period, 9, 'Oui'))).toEqual([0, undefined])
  })

  it('gives the example no time after dictation is cleared, and undo brings the times back', () => {
    const one = heard(history(), 'Bonjour.')
    for (const text of ['', ' ']) {
      let state = transcript(one, { type: 'fix', text, caret: text.length })
      state = transcript(state, { type: 'example' })
      expect(times(state).filter(time => time !== undefined)).toEqual([])
      state = heard(state, 'Ensuite.')
      expect(times(state).filter(time => time !== undefined)).toEqual([1000])
      state = transcript(transcript(state, { type: 'undo' }), { type: 'undo' })
      expect(state.doc.text).toBe('Bonjour. Ensuite.')
      expect(times(state)).toEqual([0, 1000])
    }
  })

  it('gives later speech its own time after undo and redo', () => {
    const fixed = transcript(two, { type: 'fix', text: 'Euh, bonjour. Je parle français.', caret: 6 })
    const undone = transcript(heard(fixed, 'Et toi ?'), { type: 'undo' })
    const redone = transcript(undone, { type: 'redo' })
    expect(undone.doc.text).toBe('Bonjour. Je parle français. Et toi ?')
    expect(redone.doc.text).toBe('Euh, bonjour. Je parle français. Et toi ?')
    for (const state of [undone, redone]) {
      expect(times(state)).toEqual([0, 1000, 2000])
      expect(times(type(state, state.doc.text.length, ' Oui.'))).toEqual([0, 1000, 2000, undefined])
    }
  })
})

describe('direct teaching edits', () => {
  it('keeps the verified text intact and updates the same correction on each keystroke', () => {
    let doc = documentText('Je vais à le cinéma. Ensuite, je rentre.')
    doc = teach(doc, 'Je vais a cinéma. Ensuite, je rentre.', 9)
    doc = teach(doc, 'Je vais au cinéma. Ensuite, je rentre.', 10)
    expect(doc.text).toBe('Je vais à le cinéma. Ensuite, je rentre.')
    expect(doc.edits).toHaveLength(1)
    expect(clean(doc)).toBe('Je vais au cinéma. Ensuite, je rentre.')
    expect(doc.edits[0].text).toBe('Je vais au cinéma.')
    doc = teach(doc, doc.text, 12)
    expect(doc.edits).toHaveLength(0)
  })

  it('preserves adjacent corrections when rewriting a following sentence', () => {
    let doc = documentText("Je vais à le cinéma. J'ai beaucoup aimé le film.")
    const corrected = "Je vais au cinéma. J'ai beaucoup aimé le film."
    doc = teach(doc, corrected, 10)
    doc = reformulate(doc, "J'ai beaucoup aimé le film.", "Le film m'a beaucoup plu.")
    expect(doc.edits.map(e => e.intent)).toEqual(['Correct', 'Reformulate'])
    expect(clean(doc)).toBe(corrected)
    expect(alternatives(doc)).toEqual(["Le film m'a beaucoup plu."])
    const shifted = fix(doc, 'Bonjour. ' + doc.text)
    expect(clean(shifted)).toBe('Bonjour. ' + corrected)
    expect(alternatives(shifted)).toEqual(alternatives(doc))
  })

  it('handles deleting the full text, replacing it and undoing changes', () => {
    let state = history(documentText('Bonjour.'))
    state = transcript(state, { type: 'teach', text: '', caret: 0 })
    expect(clean(state.doc)).toBe('')
    state = transcript(state, { type: 'teach', text: 'Salut !', caret: 7 })
    expect(clean(state.doc)).toBe('Salut !')
    expect(state.doc.text).toBe('Bonjour.')
    expect(clean(transcript(state, { type: 'undo' }).doc)).toBe('')
  })

  it('keeps typed spaces and line breaks when extending a correction', () => {
    let doc = documentText('Un mot.')
    for (const suffix of [' ', ' u', ' un', ' un\n', ' un\nami']) {
      const next = doc.text + suffix
      doc = teach(doc, next, next.length)
      expect(clean(doc)).toBe(next)
    }
  })

  it.each([
    ['Un.', ' ', 'Deux.'],
    ['Un.', '\n', 'Deux.'],
    ['Un.', '  ', 'Deux.'],
    ['Un. ', ' ', 'Deux.'],
    ['Un.\n', '\n', 'Deux.'],
    ['Un.', '\n\n', 'Deux.'],
    ['Tu viens', '. ', 'Oui.'],
    ['Tu viens ', '? ', 'Oui.'],
  ])('takes back the end of a sentence that is typed again: %j, %j, %j', (before, ending, after) => {
    const lengths = Array.from(ending, (_, i) => i)
    const original = documentText(before + ending + after)
    const corrected = teach(original, 'Bon, ' + original.text, 5)
    for (const [start, lead] of [[original, before], [corrected, 'Bon, ' + before]] as const) {
      let doc = start
      for (const length of [...lengths].reverse().concat(lengths.map(i => i + 1))) {
        const typed = lead + ending.slice(0, length)
        doc = teach(doc, typed + after, typed.length)
        expect(clean(doc)).toBe(typed + after)
      }
      expect(doc).toEqual(start)
    }
  })

  it.each([
    ['Un. Deux.', ['Un.|Deux.', 'Un.\n|Deux.', 'Un.\nE|Deux.'], ['Un.\n', 'EDeux.']],
    ['Un. Deux.', ['Un.|Deux.', 'Un.E|Deux.'], ['Un.', 'EDeux.']],
    ['Un. Deux.', ['Un.|Deux.', 'Un. |.'], ['Un.', ' .']],
    ['Un.\n\nDeux.', ['Un.\n|Deux.', 'Un.\n\n\n|Deux.'], ['', '\n\nDeux.']],
  ])('keeps other edits after a removed space on their own sentence: %j, %j', (original, steps, expected) => {
    let doc = documentText(original)
    for (const step of steps) {
      doc = teach(doc, step.replace('|', ''), step.indexOf('|'))
      expect(clean(doc)).toBe(step.replace('|', ''))
    }
    expect(doc.edits.map(edit => edit.text)).toEqual(expected)
  })
})

describe('edits on blank lines and repeated sentences', () => {
  const type = (doc: DocumentText, text: string, caret: number) => teach(doc, text, caret)
  const additions = (doc: DocumentText) => doc.edits.flatMap(edit =>
    compare(doc.text.slice(edit.start, edit.end), edit.text)
      .filter(p => p.added || p.removed).map(p => (p.added ? '+' : '-') + p.value.trim()))

  // Type the words one key at a time after `before`, then delete them again.
  it.each([
    ['on the blank line', 'A bon.\n', 'Ensuite.', '\nBonjour.'],
    ['after Enter at the end of a sentence', 'A bon.', '\nEnsuite.', '\n\nBonjour.'],
    ['after Enter on the blank line', 'A bon.\n', '\nEnsuite.', '\nBonjour.'],
    ['on a leading blank line', '', 'Ensuite.', '\n\nBonjour.'],
    ['on a trailing blank line', 'A bon.\n\n', 'Ensuite.', '\n'],
    ['on a line of spaces', 'A bon.\n  ', 'Ensuite.', '\nBonjour.'],
  ])('keeps words typed %s', (_, before, typed, after) => {
    const original = documentText(before + after)
    let state = history(original)
    const texts = Array.from(typed, (_, i) => before + typed.slice(0, i + 1) + after)
    for (const text of texts) {
      state = transcript(state, { type: 'teach', text, caret: text.length - after.length })
      expect(clean(state.doc)).toBe(text)
    }
    expect(state.doc.text).toBe(original.text)
    expect(additions(state.doc)).toEqual(['+Ensuite.'])
    expect(handout(state.doc).map(p => cleanText(state.doc, p)).join('')).toContain('Ensuite.')
    const undone = transcript(state, { type: 'undo' })
    expect(clean(undone.doc)).toBe(texts.at(-2))
    expect(transcript(undone, { type: 'redo' }).doc).toEqual(state.doc)
    let doc = state.doc
    for (const text of [...texts.slice(0, -1).reverse(), original.text]) doc = type(doc, text, text.length - after.length)
    expect(doc).toEqual(original)
  })

  it('prints a blank line only when it carries feedback', () => {
    const doc = documentText('A.\n\nB.')
    expect(handout(doc)).toHaveLength(2)
    expect(handout(type(doc, 'A.\n\n\nB.', 4))).toHaveLength(3)
    expect(handout(type(doc, 'A.\nB.', 3))).toHaveLength(3)
    expect(handout(annotate(doc, { start: 3, end: 4 }, 'Reformulate', 'Et puis ?'))).toHaveLength(3)
  })

  it('prints a sentence that was deleted in full', () => {
    expect(handout(type(documentText('A.\nB.'), '\nB.', 0))).toHaveLength(2)
  })

  it('marks a blank line that was deleted', () => {
    expect(additions(type(documentText('A.\n\nB.'), 'A.\nB.', 3))).toEqual(['-'])
  })

  it('marks only the line or the repeated sentence that was edited', () => {
    const lines = type(documentText('Un.\nDeux.\nTrois.'), 'Un.\nDeux mots.\nTrois.', 13)
    expect(lines.edits).toEqual([{ start: 4, end: 9, intent: 'Correct', text: 'Deux mots.' }])
    const twice = documentText('Oui. Oui.')
    expect(type(twice, 'Oui.', 0).edits).toEqual([{ start: 0, end: 5, intent: 'Correct', text: '' }])
    expect(type(twice, 'Oui. ', 5).edits).toEqual([{ start: 5, end: 9, intent: 'Correct', text: '' }])
    expect(type(twice, 'Oui. Oui. Oui.', 5).edits).toEqual([{ start: 0, end: 4, intent: 'Correct', text: 'Oui. Oui.' }])
  })

  it('accepts a document without words, and has nothing to mark in an empty one', () => {
    expect(clean(type(documentText(' \n'), ' Oui.\n', 5))).toBe(' Oui.\n')
    expect(type(documentText(), 'Oui.', 4)).toEqual(documentText())
  })

  it('always keeps exactly the text that was typed', () => {
    let seed = 3
    const random = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor(seed / 2 ** 32 * n)
    }
    const parts = ['A bon.', 'Oui.', 'Oui.', 'Oui', 'Et toi ?', ' ', '\n', '\n', '\n\n', '  \n']
    const some = (n: number) => Array.from({ length: random(n) }, () => parts[random(parts.length)]).join('')
    for (let i = 0; i < 1000; i++) {
      let doc = documentText(some(9) + 'Fin.' + some(3))
      for (let j = 0; j < 8; j++) {
        const fixing = random(4) === 0
        const old = fixing ? doc.text : clean(doc)
        const from = random(old.length + 1)
        const typed = some(3)
        const text = old.slice(0, from) + typed + old.slice(from + random(2) * random(9))
        // The caret is usually after the typed text, but it is only a hint.
        const caret = random(4) ? from + typed.length : random(text.length + 1)
        const next = fixing ? fix(doc, text, caret) : type(doc, text, caret)
        expect(fixing ? next.text : clean(next), JSON.stringify({ doc, text, caret })).toBe(text)
        if (!next.text) break
        if (!fixing) expect(next.text).toBe(doc.text)
        doc = next
      }
    }
  })
})

describe('independent correction and reformulation', () => {
  const original = 'Je vais à le cinéma.'
  const corrected = 'Je vais au cinéma.'
  const alternative = 'Je me rends au cinéma.'
  const marked = teach(documentText(original), corrected, 10)

  it('starts the alternative from clean corrected text and keeps both independent', () => {
    expect(clean(marked)).toBe(corrected)
    expect(typeOver(marked, 'vais', 'me rends')!.text).toBe(alternative)
    const doc = reformulate(marked, 'vais', 'me rends')
    expect(doc.text).toBe(original)
    expect(doc.edits).toHaveLength(2)
    expect(clean(doc)).toBe(corrected)
    const handoutText = annotated(doc)
    expect(handoutText).toHaveLength(1)
    expect(cleanText(doc, handoutText[0])).toBe(corrected)
    expect(handoutText[0].alternatives[0].text).toBe(alternative)
    const changed = teach(doc, 'Je vais au théâtre.', 19)
    expect(alternatives(changed)).toEqual([alternative])
    expect(clean(changed)).toBe('Je vais au théâtre.')
  })

  it.each(['', '  ', corrected, corrected + '\n'])('removing a green alternative restores the correction (%j)', replacement => {
    const doc = reformulate(marked, 'vais', 'me rends')
    expect(annotate(doc, doc.edits[1], 'Reformulate', replacement)).toEqual(marked)
  })

  it('removing an alternative without a correction leaves the verified sentence intact', () => {
    const baseline = documentText('Bonjour. Au revoir.')
    const doc = reformulate(baseline, 'Bonjour', 'Salut')
    expect(alternatives(doc)).toEqual(['Salut.'])
    const cleared = annotate(doc, doc.edits[0], 'Reformulate', '')
    expect(cleared).toEqual(baseline)
    expect(annotated(cleared)).toEqual([])
  })
})

describe('typing over a selection', () => {
  const doc = documentText("Je vais au cinéma. J'ai beaucoup aimé le film.\n\nEt toi ?")

  it('starts from the whole sentence, with the caret after the typed text', () => {
    const draft = typeOver(doc, 'beaucoup aimé', 'a')!
    expect(draft.text).toBe("J'ai a le film.")
    expect(draft.caret).toBe("J'ai a".length)
    expect(doc.text.slice(draft.range.start, draft.range.end)).toBe("J'ai beaucoup aimé le film.")
    expect(draft.wording).toEqual(draft.range)
  })

  it.each([
    ['cinéma. J', 'X', "Je vais au X'ai beaucoup aimé le film."],
    [' Je', 'X', "X vais au cinéma."],
    [" J'ai", 'On a', 'On a beaucoup aimé le film.'],
    ['film.\n\nEt', 'film, et', "J'ai beaucoup aimé le film, et toi ?"],
    ['film.\n\n', 'livre.', "J'ai beaucoup aimé le livre."],
    ['aimé le', 'ri\r\ndu', "J'ai beaucoup ri\ndu film."],
  ])('covers every sentence %j touches, and no other', (selected, typed, text) => {
    const spaced = documentText(' ' + doc.text)
    expect(typeOver(spaced, selected, typed)!.text.trim()).toBe(text)
  })

  it('leaves the space between sentences to a correction', () => {
    expect(typeOver(doc, '. J', '!')).not.toBeNull()
    const gap = doc.text.indexOf(' J')
    expect(draftOver(doc, { start: gap, end: gap + 1 }, '-')).toBeNull()
    expect(typeOver(doc, '\n\n', '-')).toBeNull()
  })

  it('opens without the line break that a correction ends in', () => {
    const doc = teach(documentText('A bon. Oui.'), 'A bon.\n Oui.', 7)
    expect(typeOver(doc, 'A ', 'Zut')!.text).toBe('Zutbon.')
  })

  it('covers words typed on a blank line', () => {
    const doc = teach(documentText('A bon.\n\nBonjour.'), 'A bon.\nEnsuite on part.\nBonjour.', 23)
    const draft = typeOver(doc, 'A bon.\nEnsuite', 'Puis')!
    expect(draft).toMatchObject({ range: { start: 0, end: 8 }, text: 'Puis on part.' })
    const saved = annotate(doc, draft.range, 'Reformulate', draft.text)
    expect(handout(saved).map(part => part.alternatives.length)).toEqual([1, 0])
    expect(annotate(doc, draft.range, 'Reformulate', 'A bon.\nEnsuite on part.')).toBe(doc)
    expect(typeOver(doc, 'Ensuite', 'Puis')!.text).toBe('Puis on part.')
  })

  it('stores nothing for the corrected wording of a sentence that has grown', () => {
    const saved = reformulate(documentText('Je vais au cinéma.'), 'vais', 'me rends')
    const grown = fix(saved, 'Hier Je vais au cinéma.', 5)
    const { range } = draftOf(grown, grown.edits[0])
    expect(annotate(grown, range, 'Reformulate', 'Hier Je vais au cinéma.').edits).toEqual([])
  })

  it('finds the sentence when a correction before it changed the length', () => {
    const shorter = teach(documentText('Je vais à le cinéma. Et toi ?'), 'Je vais au cinéma. Et toi ?', 10)
    const { range, wording, text } = typeOver(shorter, 'toi', 'vous')!
    const saved = annotate(shorter, range, 'Reformulate', text)
    expect(draftOf(saved, saved.edits[1]).wording).toEqual(wording)
    expect(text).toBe('Et vous ?')
    expect(shorter.text.slice(range.start, range.end)).toBe('Et toi ?')
    expect(clean(shorter).slice(wording.start, wording.end)).toBe('Et toi ?')
  })

  it('replaces the alternative it overlaps and opens a saved one as it was', () => {
    let next = reformulate(doc, 'beaucoup aimé', 'adoré')
    next = reformulate(next, "film.\n\nEt", 'film. Et')
    expect(alternatives(next)).toEqual(["J'ai beaucoup aimé le film. Et toi ?"])
    const [edit] = next.edits
    const draft = draftOf(next, edit)
    expect(draft).toMatchObject({ text: edit.text, caret: edit.text.length })
    expect(clean(next).slice(draft.wording.start, draft.wording.end)).toBe("J'ai beaucoup aimé le film.\n\nEt toi ?")
  })

  it('counts one undo step for a save and none when nothing changed', () => {
    const { range, text } = typeOver(doc, 'beaucoup aimé', 'adoré')!
    const save = (state: History, value: string) => transcript(state, { type: 'reformulate', range, text: value })
    const saved = save(history(doc), text)
    expect(saved.past).toEqual([doc])
    expect(save(saved, text)).toBe(saved)
    const undone = transcript(saved, { type: 'undo' })
    expect(undone.doc).toEqual(doc)
    expect(save(undone, '')).toBe(undone)
    expect(save(undone, "J'ai beaucoup aimé le film.")).toBe(undone)
    expect(transcript(undone, { type: 'redo' }).doc).toEqual(saved.doc)
  })
})
