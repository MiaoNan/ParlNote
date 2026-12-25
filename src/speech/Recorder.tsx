import { useRef, type MouseEvent, type ReactNode } from 'react'
import { AudioLines, ChevronDown, Cloud, Info, Play, ShieldCheck, Square } from 'lucide-react'
import { time } from '../transcript/transcript'
import type { Processing } from './speech'
import type { useSpeech } from './useSpeech'
import { about, Meter, Sharing, SourcePicker } from '../audio/AudioSource'
import { useLevel } from '../audio/level'
import type { Source } from '../audio/capture'
import type { SharedAudio } from '../audio/useCapture'

type MicState = ReturnType<typeof useSpeech>

const shortPhraseHint = 'Basic on-device recognition works best with short phrases.'

export function Language({ mic, locked }: { mic: MicState; locked: boolean }) {
  return <label className="picker language">
    {mic.language === 'fr-FR' ? <span className="flag" aria-hidden="true" />
      : <span className="text-lg" aria-hidden="true">🇨🇦</span>}
    {mic.language === 'fr-FR' ? 'French (France)' : 'French (Canada)'}
    <ChevronDown size={15} />
    <select aria-label="French locale" value={mic.language} disabled={locked || mic.busy || mic.phase === 'Listening'}
      onChange={e => mic.chooseLanguage(e.target.value)}>
      <option value="fr-FR">French (France)</option>
      <option value="fr-CA">French (Canada)</option>
    </select>
  </label>
}

export function Recorder({ mic, audio, locked, children }: {
  mic: MicState; audio: SharedAudio; locked: boolean; children?: ReactNode
}) {
  const listening = mic.phase === 'Listening'
  const idle = !listening && !mic.busy
  const canStop = listening || mic.phase === 'Starting'
  const usable = idle ? !locked : canStop
  const local = mic.mode === 'local'
  const { icon: SourceIcon } = about[mic.source]
  const { meter, sound, missing } = useLevel(audio.capture, canStop)
  const problem = locked ? null : mic.problem
  const button = useRef<HTMLButtonElement>(null)
  const pressed = useRef(-Infinity)
  // The button changes its meaning in place. A double click must not undo itself,
  // and a second press after Stop must not start again. Stop itself is never ignored on the keyboard.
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
          onKeyDown={e => { if (e.repeat && e.key === 'Enter') e.preventDefault() }}
          onClick={once(() => { if (usable) (idle ? mic.start : mic.stop)() })}>
          {!idle ? <><Square size={14} fill="currentColor" />{canStop ? 'Stop' : mic.phase + '…'}</>
            : mic.elapsed ? <><Play size={17} />Resume</> : <><SourceIcon size={18} />Start recording</>}
        </button>
        <div className="timer" aria-label="Recording time">
          {mic.source === 'microphone'
            ? <AudioLines size={19} className={listening ? 'text-indigo-600' : 'text-slate-400'} />
            : <Meter level={meter} sound={sound} />}{time(mic.elapsed)}
        </div>
        <span className="rule" />
        <SourcePicker source={mic.source} locked={locked || mic.busy || listening} choose={mic.chooseSource} />
        <label className="picker">
          {local ? <ShieldCheck size={17} /> : <Cloud size={17} />}
          {local ? 'On-device only' : 'Browser service'}
          <ChevronDown size={14} />
          <select aria-label="Recognition mode" value={mic.mode} disabled={locked || mic.busy || listening}
            onChange={e => mic.chooseMode(e.target.value as Processing)}>
            <option value="local">On-device only</option>
            <option value="browser">Browser service (may send audio online)</option>
          </select>
        </label>
        {mic.basic && <div className="basic-hint" role="status">
          <span>{shortPhraseHint}</span>
          <button aria-label="Recognition tip" popoverTarget="recognition-tip"><Info size={17} /></button>
          <div id="recognition-tip" popover="auto">{shortPhraseHint}</div>
        </div>}
      </div>
      {children}
    </div>
    {!local && <div role="note" className="notice">Audio may be sent to the browser’s speech service and may require internet access.</div>}
    {/* A problem says what to do next, so the general steps would only repeat it. */}
    {mic.source !== 'microphone' && (audio.capture || !problem) && <Sharing source={mic.source} capture={audio.capture}
      ended={audio.ended && !mic.message} recording={listening || mic.busy} sound={missing ? '' : sound} stop={act(mic.stopSharing)} />}
    {missing && <div role="status" className="notice">
      {sound === 'Audio muted by the browser' ? 'Audio muted by the browser. Check the sound in the meeting.'
        : 'No audio detected. Check that the student is speaking and that audio sharing is enabled.'}{' '}
      <button className="link" onClick={act(mic.shareAgain)}>Share again</button>
      {(['meeting', 'tab', 'system'] as const).filter(to => to !== mic.source).map(switches)}
    </div>}
    {problem && <div role={problem.cancelled ? 'status' : 'alert'} className="notice">
      {problem.message}{' '}
      {problem.instead.map(switches)}
    </div>}
    {!locked && mic.message && <div role="alert" className="notice">
      {mic.message}{' '}
      {mic.needsPack && <button className="link" onClick={act(() => mic.start(true))}>Set up & start</button>}
    </div>}
  </>
}
