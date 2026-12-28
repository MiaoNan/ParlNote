import { across, correctedText, overlaps, type Action, type DocumentText, type Span } from '../transcript/transcript'

type Sample = {
  kind: 'fix' | 'teach' | 'reformulate'
  phrase: string
  word?: string
  replacement: string
  reason: string
}

// Local examples for trying the review workflow before a provider is connected.
const samples: Sample[] = [
  { kind: 'fix', phrase: 'habitais dans une petite fille', word: 'fille', replacement: 'ville',
    reason: 'Did the speaker say “ville”? Check what you heard before changing the transcript.' },
  { kind: 'teach', phrase: 'nous allait', word: 'allait', replacement: 'allions',
    reason: 'Avec « nous », le verbe aller prend la terminaison « -ions » à l’imparfait.' },
  { kind: 'teach', phrase: 'à le cinéma', word: 'à le', replacement: 'au',
    reason: 'Devant « cinéma », la préposition « à » et l’article « le » se contractent en « au ».' },
  { kind: 'reformulate', phrase: 'J’aimais beaucoup ces moments.', replacement: 'Je garde un souvenir très tendre de ces moments.',
    reason: 'Le mot « souvenir » met l’accent sur ce que vous ressentez aujourd’hui.' },
  { kind: 'reformulate', phrase: 'Le week-end dernier, je suis allé à Lyon avec des amis.',
    replacement: 'J’ai passé le week-end dernier à Lyon avec des amis.',
    reason: '« Passer le week-end » met l’accent sur le séjour.' },
  { kind: 'reformulate', phrase: 'Ensuite, on a pique-niqué au bord du Rhône.',
    replacement: 'Nous avons ensuite pique-niqué au bord du Rhône.',
    reason: '« Nous » donne au récit un ton un peu plus soutenu.' },
  { kind: 'reformulate', phrase: 'Le libraire me conseille souvent un nouveau titre.',
    replacement: 'Le libraire me fait souvent découvrir de nouveaux titres.',
    reason: '« Faire découvrir » souligne le plaisir de la découverte.' },
  { kind: 'reformulate', phrase: 'Est-ce que vous proposez des cours le samedi ?',
    replacement: 'Proposez-vous des cours le samedi ?',
    reason: 'L’inversion permet de poser la question plus directement.' },
  { kind: 'reformulate', phrase: 'Je peux me concentrer plus facilement.',
    replacement: 'J’ai moins de mal à me concentrer.',
    reason: '« Avoir moins de mal à » exprime la même idée dans un registre courant.' },
  { kind: 'reformulate', phrase: 'On a profité de ce temps pour visiter le quartier.',
    replacement: 'Nous en avons profité pour explorer le quartier.',
    reason: '« En » reprend le temps disponible sans le répéter.' },
]

export type Suggestion = Sample & { id: string; original: string; raw: Span; range: Span }

export function suggestions(doc: DocumentText): Suggestion[] {
  const found: Suggestion[] = []
  // Only fold French capitals so other scripts cannot change the editor offsets.
  const source = doc.text.replaceAll("'", '’').replace(/[A-ZÀ-ÖØ-ÞŒŸ]/g, letter => letter.toLowerCase())
  for (const sample of samples) {
    const phrase = sample.phrase.toLowerCase()
    for (let at = source.indexOf(phrase); at >= 0; at = source.indexOf(phrase, at + phrase.length)) {
      const context = { start: at, end: at + phrase.length }
      if (/\p{L}/u.test(source[at - 1] ?? '') || /\p{L}/u.test(source[context.end] ?? '')) continue
      if (doc.edits.some(e => e.intent === 'Correct' && overlaps(context, e))) continue
      const start = at + (sample.word ? phrase.indexOf(sample.word) : 0)
      const raw = { start, end: start + (sample.word ?? phrase).length }
      const range = { start: across(doc, raw.start, true), end: across(doc, raw.end, true) }
      if (doc.edits.some(e => e.intent === 'Reformulate' && overlaps(range, e))) continue
      found.push({ ...sample, id: at + phrase, original: doc.text.slice(start, raw.end), raw, range })
    }
  }
  return found.sort((a, b) => a.raw.start - b.raw.start)
}

export function acceptSuggestion(doc: DocumentText, item: Suggestion, value: string): Action {
  const { kind, raw, range } = item
  if (kind === 'reformulate') return { type: kind, range, text: value }
  const source = kind === 'fix' ? doc.text : correctedText(doc)
  const { start, end } = kind === 'fix' ? raw : range
  return { type: kind, text: source.slice(0, start) + value + source.slice(end), caret: start + value.length }
}
