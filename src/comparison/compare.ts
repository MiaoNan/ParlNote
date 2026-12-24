import { diffWords } from 'diff'

const words = new Intl.Segmenter('fr', { granularity: 'word' })

export function compare(original: string, corrected: string) {
  return diffWords(original.normalize(), corrected.normalize(), { intlSegmenter: words })
}
