export const model = { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', thinking: 'medium' }
export const version = 2 // Bump when the prompt, response contract or stored anchors change.
// Suggestions are French only for now. A new target needs its own rules in prompt.ts.
export const targets = ['fr-FR', 'fr-CA'] as const
export type Target = typeof targets[number]
export const supported = (language: string): language is Target => targets.some(target => target === language)
export const modes = ['Off', 'Manual', 'Automatic'] as const
export const levels = ['Auto', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const
export const explanations = {
  Auto: 'Lesson language', en: 'English', fr: 'French', 'zh-CN': 'Simplified Chinese', ja: 'Japanese', ko: 'Korean',
}
export type Preferences = {
  mode: typeof modes[number]
  level: typeof levels[number]
  explanation: keyof typeof explanations
}
export function preferences(raw?: unknown): Preferences {
  const p = raw as Partial<Preferences> | null
  return {
    mode: modes.find(m => m === p?.mode) ?? 'Off',
    level: levels.find(l => l === p?.level) ?? 'Auto',
    explanation: p?.explanation && typeof p.explanation === 'string' && Object.hasOwn(explanations, p.explanation)
      ? p.explanation : 'Auto',
  }
}

export type Input = { transcript: string; question: string; target: string; level: Preferences['level']; explanation: string }

export function inputFor(transcript: string, question: string, target: string, prefs: Preferences): Input {
  return { transcript, question, target, level: prefs.level, explanation: prefs.explanation === 'Auto' ? target : prefs.explanation }
}

// An exact serialized key avoids collisions and async hashing during editor events.
export function fingerprint(input: Input) {
  return JSON.stringify([version, model.id, model.thinking, input.target, input.level, input.explanation, input.question, input.transcript])
}
