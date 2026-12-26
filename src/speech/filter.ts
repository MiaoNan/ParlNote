import { detectAll } from 'tinyld/light'

function matchesLatin(text: string, target: string) {
  const words = text.match(/\p{Script=Latin}+/gu) ?? []
  // Isolated names and short fragments are unreliable, even with a high score.
  if (words.length === 1) {
    if (/^(hello|thanks|yes|goodbye|please)$/i.test(words[0])) return target === 'en'
    if (/^(bonjour|merci|oui|bonsoir|salut)$/i.test(words[0])) return target === 'fr'
    return true
  }
  const overall = detectAll(text)[0]
  if (overall && overall.lang !== 'fr' && overall.lang !== 'en' && overall.accuracy >= 0.8) return false
  // An accent speaks for French, even where the scores lean the other way. That
  // lets through English with a word such as café, but losing French is worse.
  if (target === 'fr' && /[àâçéèêëîïôùûœ]/i.test(text)) return true
  const [best, other] = detectAll(text, { only: ['fr', 'en'] })
  if (!best || best.lang === target) return true
  // Require a clear lead over the requested language before discarding speech.
  return best.accuracy < 0.05 || best.accuracy < (other?.accuracy ?? 0) * 1.75
}

export function speechFilter(locale: string) {
  const target = locale.split('-')[0]
  const sentences = new Intl.Segmenter(locale, { granularity: 'sentence' })
  return (text: string) => {
    const kept: string[] = []
    for (const { segment } of sentences.segment(text)) {
      if (!/\p{L}/u.test(segment)) {
        if (/\p{N}/u.test(segment)) kept.push(segment)
        continue
      }
      if (target === 'fr' || target === 'en') {
        const latin = segment.replace(/(?:(?!\p{Script=Latin})\p{L})+/gu, ' ').replace(/ +/g, ' ')
        if (/\p{Script=Latin}/u.test(latin) && matchesLatin(latin, target)) kept.push(latin)
      } else if (target === 'ko') {
        if (/\p{Script=Hangul}/u.test(segment)) kept.push(segment)
      } else {
        const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(segment)
        const han = /\p{Script=Han}/u.test(segment)
        if (target === 'zh' && han && !kana) kept.push(segment)
        if (target === 'ja' && (kana || (han && detectAll(segment)[0]?.lang !== 'zh'))) kept.push(segment)
      }
    }
    return kept.join('').trim()
  }
}
