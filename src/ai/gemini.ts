import { model, supported, type Input } from './config'
import { instructionFor } from './prompt'
import { parseSuggestions, schema, type Proposal } from './schema'

export interface Provider {
  analyze(input: Input, key: string, signal: AbortSignal): Promise<Proposal[]>
  testConnection(key: string, signal: AbortSignal): Promise<void>
}

class ProviderError extends Error {}
function failure(message: string): never { throw new ProviderError(message) }
const invalid = 'Gemini returned an invalid response. Try again.'
const tooLong = 'This text is too long. Split it across questions and try again.'

export function errorMessage(error: unknown) {
  return error instanceof ProviderError ? error.message : 'Could not reach Gemini. Check your connection and try again.'
}

async function generate(key: string, signal: AbortSignal, input?: Input) {
  const instruction = input && supported(input.target) ? instructionFor(input.target, input.level) : ''
  if (input && !instruction) failure('AI suggestions are available for French only.')
  if (input && input.transcript.length + input.question.length > 100000) failure(tooLong)
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model.id + ':generateContent', {
    method: 'POST', signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: input ? JSON.stringify(input) : 'Reply with OK.' }] }],
      ...(input ? {
        systemInstruction: { parts: [{ text: instruction }] },
        generationConfig: {
          responseMimeType: 'application/json', responseJsonSchema: schema,
          thinkingConfig: { thinkingLevel: model.thinking },
        },
      } : {}),
    }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const message = String(data?.error?.message ?? '')
    if (response.status === 401 || /api.key.*(invalid|expired|not valid)/i.test(message)) failure('Check your Gemini API key.')
    if (response.status === 403) failure('Access denied. Check key permissions and API access.')
    if (response.status === 404 || response.status === 503) failure('Gemini model unavailable. Try again later.')
    if (response.status === 429) failure('Rate limit or quota reached. Check your Gemini plan or retry later.')
    if (response.status === 413 || /context|token.*limit|too long/i.test(message)) failure(tooLong)
    failure('Gemini rejected the request. Check your key and try again.')
  }
  const candidate = data?.candidates?.[0]
  if (data?.promptFeedback?.blockReason || ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(candidate?.finishReason))
    failure('Gemini blocked this request. Review the text before retrying.')
  if (candidate?.finishReason === 'MAX_TOKENS') failure(tooLong)
  if (candidate?.finishReason !== 'STOP' || !Array.isArray(candidate?.content?.parts)) failure(invalid)
  const text = candidate.content.parts.filter((p: { thought?: boolean }) => !p?.thought)
    .map((p: { text?: string }) => typeof p?.text === 'string' ? p.text : '').join('')
  if (!text.trim() || text.includes(key)) failure(invalid)
  return text as string
}

export const gemini: Provider = {
  async testConnection(key, signal) { await generate(key, signal) },
  async analyze(input, key, signal) {
    const text = await generate(key, signal, input)
    try { return parseSuggestions(JSON.parse(text)) }
    catch { return failure(invalid) }
  },
}
