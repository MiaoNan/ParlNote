import { useEffect, useRef, useState } from 'react'
import { capture, CaptureProblem, type Capture, type Shared } from './capture'

// Holds what is shared for a whole session. Questions come and go,
// and the teacher should not have to choose the meeting window for each one.
export function useCapture() {
  const [shared, setShared] = useState<Capture | null>(null)
  const [ended, setEnded] = useState(false)
  const held = useRef<Capture | null>(null)
  const request = useRef(0)

  function hold(next: Capture | null, lost = false) {
    held.current = next
    setShared(next)
    setEnded(lost)
  }

  function release() {
    request.current++
    held.current?.stop()
    hold(null)
  }

  useEffect(() => release, [])

  // Returns what is already shared, or asks the teacher to choose.
  async function share(source: Shared) {
    if (held.current?.source === source) return held.current
    release()
    const id = request.current
    const next = await capture(source, () => { if (held.current === next) hold(null, true) })
    // The page can't close the picker, so an answer may come after it is no longer wanted.
    if (id !== request.current) {
      next.stop()
      throw new CaptureProblem('Sharing was canceled. Nothing is being recorded.', [], true)
    }
    hold(next)
    return next
  }

  return { capture: shared, ended, forget: () => setEnded(false), holds: (source: Shared) => held.current?.source === source, share, release }
}

export type SharedAudio = ReturnType<typeof useCapture>
