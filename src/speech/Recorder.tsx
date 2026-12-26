import { languages } from './languages'
import { useRef, type MouseEvent, type ReactNode } from 'react'
import { AudioLines, ChevronDown, Cloud, Laptop, LoaderCircle, Pause, Play } from 'lucide-react'
import { time } from '../transcript/transcript'
import type { Processing } from './speech'
import type { useSpeech } from './useSpeech'
import { about, Meter, Sharing, SourcePicker } from '../audio/AudioSource'
import { useLevel } from '../audio/level'
import type { Source } from '../audio/capture'
import type { SharedAudio } from '../audio/useCapture'

type MicState = ReturnType<typeof useSpeech>

const shortPhraseHint = 'Basic on-device recognition works best with short phrases.'
const browserHint = 'Audio may be sent to the browser’s speech service and may require internet access.'

export function Language({ mic, locked }: { mic: MicState; locked: boolean }) {
  const selected = languages.find(item => item.code === mic.language) ?? languages[0]
  return <label className="picker language">
    {selected.code === 'fr-FR' ? <span className="flag" aria-hidden="true" />
      : <span className="text-lg" aria-hidden="true">{selected.flag}</span>}
    {selected.label}
    <ChevronDown size={15} />
    <select aria-label="Recognition language" value={mic.language} disabled={locked || mic.busy || mic.phase === 'Listening'}
      onChange={e => mic.chooseLanguage(e.target.value)}>
      {languages.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
    </select>
  </label>
}

export function Recorder({ mic, audio, onStart, children }: {
  mic: MicState; audio: SharedAudio; onStart: () => void; children?: ReactNode
}) {
  const listening = mic.phase === 'Listening'
  const idle = !listening && !mic.busy
  const canStop = listening || mic.phase === 'Starting'
  const usable = idle || canStop
  const label = listening ? 'Pause' : mic.phase === 'Starting' ? 'Starting… Click to cancel'
    : mic.busy ? mic.phaseLabel + '…' : mic.canResume ? 'Resume' : 'Start recording'
  const local = mic.mode === 'local'
  const hint = local ? shortPhraseHint : browserHint
  const { icon: SourceIcon } = about[mic.source]
  const { meter, sound, missing } = useLevel(audio.capture, canStop)
  const problem = mic.problem
  const button = useRef<HTMLButtonElement>(null)
  const pressed = useRef(-Infinity)
  // The button changes its meaning in place. A double click must not undo itself,
  // and a second press after Pause must not start again. Pause itself is never ignored on the keyboard.
  const once = (action: () => void) => (e: MouseEvent) => {
    const again = e.detail ? e.detail > 1 : idle && e.timeStamp - pressed.current < 500
    pressed.current = e.timeStamp
    if (!again) action()
  }
  // Notices take their buttons away with them. The recording button stays, and is needed next.
  const act = (action: () => void) => (e: MouseEvent) => {
    pressed.current = e.timeStamp
    button.current?.focus()
    action()
  }
  const switches = (to: Source) =>
    <button key={to} className="link" onClick={act(() => mic.chooseSource(to))}>Switch to {about[to].label}</button>
  return <>
    <div className="toolbar">
      <div className="recording">
        {/* Never disabled, which would drop the keyboard focus. So a key held down must not press it again. */}
        <button ref={button} className="primary" aria-disabled={!usable}
          title={`${label} (R)`} aria-keyshortcuts="R" aria-label={label} aria-busy={mic.busy}
          onKeyDown={e => { if (e.repeat && e.key === 'Enter') e.preventDefault() }}
          onClick={once(() => {
            if (!usable) return
            if (!idle) return mic.stop()
            onStart()
            void mic.start()
          })}>
          {mic.busy ? <LoaderCircle className="animate-spin" size={20} />
            : listening ? <Pause size={18} fill="currentColor" />
            : mic.canResume ? <Play size={19} fill="currentColor" /> : <SourceIcon size={20} />}
        </button>
        <div className="timer" aria-label="Recording time">
          {mic.source === 'microphone'
            ? <AudioLines size={19} className={listening ? 'recording-wave text-(--accent)' : 'text-(--muted)'} />
            : <Meter level={meter} sound={sound} />}{time(mic.elapsed)}
        </div>
        <div className="recognition-controls">
          <span className="rule" />
          <SourcePicker source={mic.source} locked={!idle} choose={mic.chooseSource} />
          <label className="picker" title={local ? 'On-device only' : 'Browser service (may send audio online)'}>
            {local ? <Laptop size={19} aria-hidden="true" /> : <Cloud size={19} aria-hidden="true" />}
            <ChevronDown size={14} />
            <select aria-label="Recognition mode" value={mic.mode} disabled={!idle}
              onChange={e => mic.chooseMode(e.target.value as Processing)}>
              <option value="local">On-device only</option>
              <option value="browser">Browser service (may send audio online)</option>
            </select>
          </label>
          <div className="basic-hint" role={local ? 'status' : 'note'}>{hint}</div>
        </div>
      </div>
      {children}
    </div>
    {/* A problem says what to do next, so the general steps would only repeat it. */}
    {mic.source !== 'microphone' && (audio.capture || !problem) && <Sharing source={mic.source} capture={audio.capture}
      ended={audio.ended && !mic.message} recording={listening || mic.busy} sound={missing ? '' : sound} stop={act(mic.stopSharing)} />}
    {missing && <div role="status" className="notice">
      {sound === 'Audio muted by the browser' ? 'Audio muted by the browser. Check the sound in the meeting.'
        : 'No audio detected. Check that the student is speaking and that audio sharing is enabled.'}{' '}
      <button className="link" onClick={act(() => { onStart(); mic.shareAgain() })}>Share again</button>
      {(['meeting', 'tab', 'system'] as const).filter(to => to !== mic.source).map(switches)}
    </div>}
    {problem && <div role={problem.cancelled ? 'status' : 'alert'} className="notice">
      {problem.message}{' '}
      {problem.instead.map(switches)}
    </div>}
    {mic.message && <div role="alert" className="notice">
      {mic.message}
    </div>}
  </>
}
