import { useEffect, useRef, useState } from 'react'
import type { Capture } from './capture'

// Quiet speech measured about 0.015. Silence from a shared window is exactly 0.
const audible = .003
const patience = 12_000

// Reports the loudness about ten times a second, or null while the browser can't measure it.
// Animation frames stop in a hidden tab, which is where ParlNote is during a meeting.
export function watchLevel(track: MediaStreamTrack, report: (level: number | null) => void) {
  const context = new AudioContext()
  const input = context.createMediaStreamSource(new MediaStream([track]))
  const analyser = context.createAnalyser()
  analyser.fftSize = 8192
  // Never connect this to the speakers. The meeting already plays there.
  input.connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  const timer = window.setInterval(() => {
    if (context.state !== 'running') {
      void context.resume().catch(() => {})
      return report(null)
    }
    analyser.getFloatTimeDomainData(samples)
    report(Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length))
  }, 100)
  return () => {
    window.clearInterval(timer)
    input.disconnect()
    void context.close().catch(() => {})
  }
}

export type Sound = '' | 'Waiting for audio' | 'Audio detected' | 'No audio detected' | 'Audio muted by the browser'

// The loudness goes straight to the element. Only a changed description renders.
export function useLevel(capture: Capture | null, active: boolean) {
  const meter = useRef<HTMLSpanElement>(null)
  const [sound, setSound] = useState<Sound>('')
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (!capture || !active) return
    const { track } = capture
    const element = meter.current
    const show = (level: number) => element?.style.setProperty('--level', level.toFixed(2))
    let since = performance.now()
    let muted = false
    setSound('Waiting for audio')
    const stop = watchLevel(track, level => {
      const now = performance.now()
      // From -60 dB, about silence, to 0 dB.
      show(level ? Math.max(0, 1 + Math.log10(level) / 3) : 0)
      // Not measured is not silent, and a track that comes back gets the full time again.
      if (level === null || (muted && !track.muted)) since = now
      muted = track.muted
      if (level && level > audible) capture.heard = now
      const silent = now - Math.max(since, capture.heard) > patience
      setSound(level === null ? '' : muted ? 'Audio muted by the browser' : silent ? 'No audio detected'
        : capture.heard > since ? 'Audio detected' : 'Waiting for audio')
      // Warn if nothing ever arrived. Later silence is a student who is thinking, unless the track is muted.
      // Hiding the notice moves the page, so not while the mouse is pressed on it.
      setMissing(shown => silent && (muted || !capture.heard) || shown && !!document.querySelector(':active'))
    })
    return () => {
      stop()
      show(0)
      setSound('')
      setMissing(false)
    }
  }, [capture, active])
  return { meter, sound, missing }
}
