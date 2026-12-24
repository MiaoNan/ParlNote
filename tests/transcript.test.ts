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
    expect(teach(doc, 'Tu viens à le café\u00a0?', 'Correct', 19).edits).toEqual([])
    const corrected = 'Tu viens au café\u202f?'
    expect(marks(doc.text, corrected)).toEqual(['-à le', '+au'])
    expect(cleanText(doc, passages(teach(doc, corrected, 'Correct', 11))[0])).toBe(corrected)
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
    const corrected = teach(original, 'Bon, ' + original.text, 'Correct', 5)
    for (const [start, lead] of [[original, before], [corrected, 'Bon, ' + before]] as const) {
      let doc = start
      for (const length of [...lengths].reverse().concat(lengths.map(i => i + 1))) {
        const typed = lead + ending.slice(0, length)
        doc = teach(doc, typed + after, 'Correct', typed.length)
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
      doc = teach(doc, step.replace('|', ''), 'Correct', step.indexOf('|'))
      expect(clean(doc)).toBe(step.replace('|', ''))
    }
    expect(doc.edits.map(edit => edit.text)).toEqual(expected)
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
