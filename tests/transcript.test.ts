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

describe('edits on blank lines and repeated sentences', () => {
  const type = (doc: DocumentText, text: string, caret: number) => teach(doc, text, 'Correct', caret)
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
      state = transcript(state, { type: 'teach', intent: 'Correct', text, caret: text.length - after.length })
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

  it('prints a blank line only when it gained words', () => {
    const doc = documentText('A.\n\nB.')
    expect(handout(type(doc, 'A.\n\n\nB.', 4))).toHaveLength(2)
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
