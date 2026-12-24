import { describe, expect, it } from 'vitest'
import { annotate, cleanText, compare, documentText, fix, handout, history, passages, teach, transcript, type DocumentText, type History } from '../src/transcript'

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

  it('keeps a reformulation separate from a correction', () => {
    const original = "J'ai beaucoup aimé le film."
    const alternative = "Le film m'a beaucoup plu."
    const doc = annotate(documentText(original), { start: 0, end: original.length }, 'Reformulate', alternative)
    expect(doc.text).toBe(original)
    expect(doc.edits[0].intent).toBe('Reformulate')
    expect(annotated(doc)[0].alternatives[0].text).toBe(alternative)
    expect(cleanText(doc, passages(doc, 'Reformulate')[0])).toBe(alternative)
  })
})

function heard(state: History, text: string) {
  const result = { id: crypto.randomUUID(), originalTranscript: text, timestampMs: state.doc.speech.length * 1000 }
  return transcript(state, { type: 'speech', result })
}

function clean(doc: DocumentText) {
  return passages(doc, 'Reformulate').map(p => cleanText(doc, p)).join('')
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

  it('renders a multi-sentence edit once and keeps all surrounding text', () => {
    const original = 'Au début. Très bien. Merci. Et toi ?'
    const doc = annotate(documentText(original), { start: 10, end: 27 }, 'Reformulate', 'Ça va, merci.')
    expect(clean(doc)).toBe('Au début. Ça va, merci. Et toi ?')
    expect(annotated(doc)).toHaveLength(1)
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
    doc = teach(doc, 'Je vais a cinéma. Ensuite, je rentre.', 'Correct', 9)
    doc = teach(doc, 'Je vais au cinéma. Ensuite, je rentre.', 'Correct', 10)
    expect(doc.text).toBe('Je vais à le cinéma. Ensuite, je rentre.')
    expect(doc.edits).toHaveLength(1)
    expect(clean(doc)).toBe('Je vais au cinéma. Ensuite, je rentre.')
    expect(doc.edits[0].text).toBe('Je vais au cinéma.')
    doc = teach(doc, doc.text, 'Correct', 12)
    expect(doc.edits).toHaveLength(0)
  })

  it('preserves adjacent corrections when rewriting a following sentence', () => {
    let doc = documentText("Je vais à le cinéma. J'ai beaucoup aimé le film.")
    doc = teach(doc, "Je vais au cinéma. J'ai beaucoup aimé le film.", 'Correct', 10)
    const proposed = "Je vais au cinéma. Le film m'a beaucoup plu."
    doc = teach(doc, proposed, 'Reformulate', proposed.length)
    expect(doc.edits.map(e => e.intent)).toEqual(['Correct', 'Reformulate'])
    expect(clean(doc)).toBe(proposed)
    expect(clean(fix(doc, 'Bonjour. ' + doc.text))).toBe('Bonjour. ' + proposed)
  })

  it('handles deleting the full text, replacing it and undoing changes', () => {
    let state = history(documentText('Bonjour.'))
    state = transcript(state, { type: 'teach', text: '', intent: 'Correct', caret: 0 })
    expect(clean(state.doc)).toBe('')
    state = transcript(state, { type: 'teach', text: 'Salut !', intent: 'Correct', caret: 7 })
    expect(clean(state.doc)).toBe('Salut !')
    expect(state.doc.text).toBe('Bonjour.')
    expect(clean(transcript(state, { type: 'undo' }).doc)).toBe('')
  })

  it('keeps typed spaces and line breaks when extending a correction', () => {
    let doc = documentText('Un mot.')
    for (const suffix of [' ', ' u', ' un', ' un\n', ' un\nami']) {
      const next = doc.text + suffix
      doc = teach(doc, next, 'Correct', next.length)
      expect(clean(doc)).toBe(next)
    }
  })
})

describe('independent correction and reformulation', () => {
  const original = 'Je vais à le cinéma.'
  const corrected = 'Je vais au cinéma.'
  const alternative = 'Je me rends au cinéma.'
  const marked = teach(documentText(original), corrected, 'Correct', 10)

  it('starts the alternative from clean corrected text and keeps both independent', () => {
    expect(clean(marked)).toBe(corrected)
    const doc = teach(marked, alternative, 'Reformulate', alternative.length)
    expect(doc.text).toBe(original)
    expect(doc.edits).toHaveLength(2)
    expect(clean(doc)).toBe(alternative)
    const handoutText = annotated(doc)
    expect(handoutText).toHaveLength(1)
    expect(cleanText(doc, handoutText[0])).toBe(corrected)
    expect(handoutText[0].alternatives[0].text).toBe(alternative)
    const changed = teach(doc, 'Je vais au théâtre.', 'Correct', 19)
    expect(clean(changed)).toBe(alternative)
    expect(cleanText(changed, passages(changed)[0])).toBe('Je vais au théâtre.')
  })

  it.each(['', '  ', corrected])('removing a green alternative restores the correction (%s)', replacement => {
    let doc = teach(marked, alternative, 'Reformulate', alternative.length)
    doc = teach(doc, replacement, 'Reformulate', replacement.length)
    expect(doc).toEqual(marked)
    expect(clean(doc)).toBe(corrected)
  })

  it('removing an alternative without a correction leaves the verified sentence intact', () => {
    const baseline = documentText('Bonjour. Au revoir.')
    const doc = teach(baseline, 'Salut. Au revoir.', 'Reformulate', 6)
    const cleared = teach(doc, ' Au revoir.', 'Reformulate', 0)
    expect(cleared).toEqual(baseline)
    expect(annotated(cleared)).toEqual([])
  })
})
