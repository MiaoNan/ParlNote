import { describe, expect, it } from 'vitest'
import { compare } from '../src/comparison/compare'
import { annotate, cleanText, documentText, handout, passages } from '../src/transcript/transcript'
import { examples } from './fixtures/examples'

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
    expect(handout(doc, true)[0].alternatives[0].text).toBe(alternative)
    expect(cleanText(doc, passages(doc, 'Reformulate')[0])).toBe(alternative)
  })
})
