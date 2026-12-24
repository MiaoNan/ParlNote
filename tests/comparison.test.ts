import { describe, expect, it } from 'vitest'
import { compare } from '../src/comparison/compare'
import { annotate, cleanText, documentText, handout, passages, teach } from '../src/transcript/transcript'
import { examples } from './fixtures/examples'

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
    expect(handout(doc)[0].alternatives[0].text).toBe(alternative)
    expect(cleanText(doc, passages(doc)[0])).toBe(original)
  })
})
