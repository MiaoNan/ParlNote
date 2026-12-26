import { describe, expect, it } from 'vitest'
import { speechFilter } from '../src/speech/filter'

describe('speech in another language', () => {
  it.each([
    ['fr-FR', 'Voici la phrase numéro 1.'],
    ['fr-CA', 'Regardez la phrase numéro 12'],
    ['fr-FR', "Je vais à le cinéma. J'ai beaucoup aimé le film."],
    ['fr-FR', 'On mange.'],
    ['fr-FR', 'Merci'],
    ['en-US', 'We went to the market on Saturday.'],
    ['zh-CN', '我昨天去了市场。'],
    ['ja-JP', '昨日、市場に行きました。'],
    ['ko-KR', '어제 시장에 갔어요.'],
  ])('keeps what was said in %s: %s', (locale, text) => {
    expect(speechFilter(locale)(text)).toBe(text)
  })

  it.each([
    ['fr-FR', 'We went to the market on Saturday.'],
    ['fr-FR', 'Hello'],
    ['fr-FR', '我昨天去了市场。'],
    ['en-US', 'Nous sommes allés au marché samedi.'],
    ['ko-KR', 'We went to the market on Saturday.'],
  ])('leaves out what was not said in %s: %s', (locale, text) => {
    expect(speechFilter(locale)(text)).toBe('')
  })

  it('keeps the French around a sentence in English', () => {
    expect(speechFilter('fr-FR')('Je vais au marché. I will buy some bread. Et toi, tu viens ?'))
      .toBe('Je vais au marché. Et toi, tu viens ?')
  })
})
