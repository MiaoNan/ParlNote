import { errorMessage } from './gemini'

// The controller is also the request identity. Ignore late results even
// when a provider resolves after cancellation.
export class RequestSlot {
  private current?: AbortController
  cancel() {
    this.current?.abort()
    this.current = undefined
  }
  async run<T>(send: (signal: AbortSignal) => Promise<T>, done: (value: T) => void, fail: (message: string) => void) {
    if (this.current) return
    const controller = this.current = new AbortController()
    const timeout = setTimeout(() => {
      if (this.current !== controller) return
      this.cancel()
      fail('Gemini timed out. Try again.')
    }, 45000)
    controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })
    try {
      const result = await send(controller.signal)
      if (controller === this.current) done(result)
    } catch (e) {
      if (controller === this.current) fail(errorMessage(e))
    } finally {
      clearTimeout(timeout)
      if (controller === this.current) this.current = undefined
    }
  }
}
