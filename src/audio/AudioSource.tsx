import type { MouseEvent, Ref } from 'react'
import { AppWindow, ChevronDown, Mic, MonitorSpeaker, Users, type LucideIcon } from 'lucide-react'
import type { Capture, Contents, Shared, Source } from './capture'
import type { Sound } from './level'

export const about: Record<Source, { label: string; icon: LucideIcon; does: string }> = {
  microphone: { label: 'Microphone', icon: Mic, does: 'Transcribe speech from your microphone.' },
  meeting: {
    label: 'Meeting Audio', icon: Users,
    does: 'Transcribe audio from a meeting application such as Zoom, Teams or Tencent Meeting.',
  },
  tab: { label: 'Browser Tab', icon: AppWindow, does: 'Transcribe audio playing in a selected browser tab.' },
  system: { label: 'System Audio', icon: MonitorSpeaker, does: 'Transcribe audio playing on this computer.' },
}

const steps: Record<Shared, string> = {
  meeting: 'When Chrome asks, choose the meeting window and turn on its audio.',
  tab: 'When Chrome asks, choose the meeting’s tab and leave its audio on.',
  system: 'Everything this computer plays will be transcribed, including notifications, music and other apps. When Chrome asks, choose a screen and turn on system audio.',
}

export function SourcePicker({ source, locked, choose }: { source: Source; locked: boolean; choose(to: Source): void }) {
  const { label, does, icon: Icon } = about[source]
  return <label className="picker source" title={`${label} — ${does}`}>
    <Icon size={19} aria-hidden="true" /><ChevronDown size={14} />
    <select aria-label="Audio source" value={source} disabled={locked} onChange={e => choose(e.target.value as Source)}>
      {Object.entries(about).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </label>
}

export function Meter({ level, sound }: { level: Ref<HTMLSpanElement>; sound: Sound }) {
  return <span className="meter" ref={level} data-live={sound === 'Audio detected'} role="img" aria-label={'Audio level. ' + (sound || 'Not measured')} title={sound}>
    <i /><i /><i /><i />
  </span>
}

function shared(source: Shared, contents: Contents) {
  if (source === 'system' && contents === 'tab') return 'Only the selected tab is shared, not the whole computer.'
  return `${about[source].label} is shared.`
    + (source !== 'system' && contents === 'unknown' ? ' Chrome did not confirm which sound. Other apps may be included.' : '')
}

export function Sharing({ source, capture, ended, recording, sound, stop }: {
  source: Shared; capture: Capture | null; ended: boolean; recording: boolean; sound: Sound; stop(e: MouseEvent): void
}) {
  const before = steps[source] + ' Make sure everyone in the meeting has agreed to transcription.'
  // The text shown before sharing keeps its room, so the transcript doesn't move when recording starts.
  return <div className="notice sharing" data-room={before}>
    <div>
      <span role="status">{ended && !capture && 'Audio sharing ended. '}</span>
      {!capture ? before : <>
        {recording ? shared(source, capture.contents) + (sound && ` ${sound}.`)
          : 'Audio is still shared, but nothing is transcribed.'}{' '}
        <button className="link" onClick={stop}>Stop sharing</button>
      </>}
    </div>
  </div>
}
