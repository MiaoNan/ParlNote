import type { MouseEvent } from 'react'
import { AppWindow, ChevronDown, Mic, MonitorSpeaker, Users, type LucideIcon } from 'lucide-react'
import type { Capture, Contents, Shared, Source } from './capture'
import type { Sound } from './level'

export const about: Record<Source, { label: string; icon: LucideIcon }> = {
  microphone: { label: 'Microphone', icon: Mic },
  meeting: { label: 'Meeting Audio', icon: Users },
  tab: { label: 'Browser Tab', icon: AppWindow },
  system: { label: 'System Audio', icon: MonitorSpeaker },
}

const steps: Record<Shared, string> = {
  meeting: 'When Chrome asks, choose the meeting window and turn on its audio.',
  tab: 'When Chrome asks, choose the meeting’s tab and leave its audio on.',
  system: 'Everything this computer plays will be transcribed, including notifications, music and other apps. When Chrome asks, choose a screen and turn on system audio.',
}

export function SourcePicker({ source, locked, choose }: { source: Source; locked: boolean; choose(to: Source): void }) {
  const { label, icon: Icon } = about[source]
  return <label className="picker source" data-tip={label}>
    <Icon size={19} aria-hidden="true" /><ChevronDown size={14} />
    <select aria-label="Audio source" value={source} disabled={locked}
      onChange={e => choose(e.target.value as Source)}>
      {Object.entries(about).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
    </select>
  </label>
}

function shared(source: Shared, contents: Contents) {
  if (source === 'system' && contents === 'tab') return 'Only the selected tab is shared, not the whole computer.'
  return `${about[source].label} is shared.`
    + (source !== 'system' && contents === 'unknown' ? ' Chrome did not confirm which sound. Other apps may be included.' : '')
}

export function Sharing({ source, capture, showHint, ended, recording, sound, stop }: {
  source: Shared; capture: Capture | null; showHint: boolean; ended: boolean; recording: boolean; sound: Sound; stop(e: MouseEvent): void
}) {
  if (!capture && !showHint && !ended && !recording) return null
  // The text shown before sharing keeps its room, so the transcript doesn't move when recording starts.
  return <div className="notice sharing" data-room={recording || capture ? steps[source] : undefined}>
    <div>
      <span role="status">{ended && !capture && 'Audio sharing ended. '}</span>
      {!capture ? showHint && steps[source] : <>
        {recording ? shared(source, capture.contents) + (sound && ` ${sound}.`)
          : 'Audio is still shared, but nothing is transcribed.'}{' '}
        <button className="link" onClick={stop}>Stop sharing</button>
      </>}
    </div>
  </div>
}
