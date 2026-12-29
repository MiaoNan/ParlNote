import { expect, type Page } from '@playwright/test'
import type { Proposal } from '../src/ai/schema'

export const dummy = 'mock-credential-for-playwright'
export function proposal(kind: Proposal['kind'], original: string, replacement: string): Proposal {
  return { kind, original, replacement, reason: 'Test explanation', category: 'grammar',
    confidence: 'high', contextBefore: '', contextAfter: '' }
}

export async function mockGemini(page: Page, suggestions: Proposal[] = []) {
  const mock = { calls: [] as string[], suggestions, status: 200, wait: Promise.resolve() }
  await page.route('https://generativelanguage.googleapis.com/**', async route => {
    const request = route.request()
    expect(request.headers()['x-goog-api-key']).toBe(dummy)
    expect(request.url()).not.toContain(dummy)
    mock.calls.push(request.postData()!)
    const text = JSON.stringify({ suggestions: mock.suggestions })
    await mock.wait
    await route.fulfill({ status: mock.status, json: {
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
    } })
  })
  return mock
}

export const settings = (page: Page) => page.getByRole('dialog', { name: 'AI settings' })
export async function configure(page: Page, mode: 'Off' | 'Manual' | 'Automatic') {
  await page.getByRole('button', { name: 'AI settings', exact: true }).click()
  const dialog = settings(page)
  await dialog.getByLabel('Gemini API key').fill(dummy)
  await dialog.getByLabel('AI assistance').selectOption(mode)
  await dialog.getByText('Done', { exact: true }).click()
}
