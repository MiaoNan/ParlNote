import { AudioLines, ChevronDown, Cloud, Info, Mic, Pause, Play, ShieldCheck, Square } from 'lucide-react'
import { time, type View } from '../transcript/transcript'
import type { Processing } from './speech'
import type { useSpeech } from './useSpeech'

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

export function Recorder({ mic, view, setView, reviewing, locked }: {
  mic: MicState; view: View; setView: (view: View) => void; reviewing: boolean; locked: boolean
}) {
  const listening = mic.phase === 'Listening'
  const resume = mic.phase === 'Paused' || mic.phase === 'Interrupted'
  const local = mic.mode === 'local'
  const views: View[] = ['Original', 'Corrections']
  return <>
    <div className="toolbar">
      <div className="recording">
        {listening
          ? <button className="primary" onClick={() => mic.stop(true)}><Pause size={17} />Pause</button>
          : <button className="primary" disabled={locked || mic.busy} onClick={() => mic.start()}>
              {resume ? <Play size={17} /> : <Mic size={18} />}
              {mic.busy ? mic.phase + '…' : resume ? 'Resume' : 'Start recording'}
            </button>}
        {(listening || resume || mic.phase === 'Starting') &&
          <button className="secondary stop" onClick={() => mic.stop()} aria-label="Stop" title="Stop"><Square size={14} fill="currentColor" />Stop</button>}
        <div className="timer" aria-label="Recording time">
          <AudioLines size={19} className={listening ? 'text-indigo-600' : 'text-slate-400'} />{time(mic.elapsed)}
        </div>
        <span className="rule" />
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
      {reviewing && <div className="views" role="group" aria-label="Transcript view">
        {views.map(name => <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>)}
      </div>}
    </div>
    {!local && <div role="note" className="notice">Audio may be sent to the browser’s speech service and may require internet access.</div>}
    {!locked && mic.message && <div role="alert" className="notice">
      {mic.message}
      {mic.needsPack && <button className="link" onClick={() => mic.start(true)}>Set up & start</button>}
    </div>}
  </>
}
