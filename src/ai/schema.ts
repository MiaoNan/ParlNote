import { plain } from '../comparison/compare'

const kinds = ['fix', 'teach', 'reformulate'] as const
const confidence = ['high', 'medium', 'low'] as const
const string = { type: 'string' }
// The model writes the fields in this order, so it compares the words before it names the kind.
const properties = {
  contextBefore: string, original: string, contextAfter: string, replacement: string,
  kind: { ...string, enum: kinds }, category: string, reason: string, confidence: { ...string, enum: confidence },
}
export const suggestionLimit = 12
export const schema = {
  type: 'object', required: ['suggestions'], additionalProperties: false,
  properties: { suggestions: { type: 'array', maxItems: suggestionLimit, items: {
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  } } },
}

export type Proposal = Record<keyof typeof properties, string> & {
  kind: typeof kinds[number]; confidence: typeof confidence[number]
}

export function validProposal(value: unknown): value is Proposal {
  const p = value as Proposal
  return !!p && Object.keys(properties).every(k => {
    const s = p[k as keyof Proposal]
    return typeof s === 'string' && s.length <= 1500 && !/[\u0000-\u0008\u000b-\u001f\ud800-\udfff]/u.test(s)
  }) && kinds.includes(p.kind) && confidence.includes(p.confidence) && !!p.category.trim()
    && !!p.reason.trim() && !!p.original.trim() && plain(p.original) !== plain(p.replacement)
    && (p.replacement === '' ? p.kind !== 'reformulate' : !!p.replacement.trim())
    && !(p.kind === 'reformulate' && plain(p.original.trim()) === plain(p.replacement.trim()))
}

export function parseSuggestions(value: unknown): Proposal[] {
  const rows = (value as { suggestions?: unknown })?.suggestions
  // One unusable suggestion must not cost the teacher the others.
  const valid = Array.isArray(rows) ? rows.filter(validProposal).slice(0, suggestionLimit) : []
  if (!Array.isArray(rows) || (rows.length && !valid.length)) throw new Error('Invalid suggestion format')
  // Strip unrequested fields, including any positions supplied by the model.
  return valid.map(row => Object.fromEntries(Object.keys(properties).map(k => [k, row[k as keyof Proposal]])) as Proposal)
}
