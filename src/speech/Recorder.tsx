import type { MouseEvent } from 'react'
import { AudioLines, ChevronDown, Cloud, Info, Mic, Play, ShieldCheck, Square } from 'lucide-react'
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
  const canStop = listening || mic.phase === 'Starting'
  const local = mic.mode === 'local'
  const views: View[] = ['Original', 'Corrections']
  // The button changes under the pointer. A double click must not undo itself.
  const once = (action: () => void) => (e: MouseEvent) => { if (e.detail < 2) action() }
  return <>
    <div className="toolbar">
      <div className="recording">
        {listening || mic.busy
          ? <button className="primary" disabled={!canStop} onClick={once(mic.stop)}>
              <Square size={14} fill="currentColor" />{canStop ? 'Stop' : mic.phase + '…'}
            </button>
          : <button className="primary" disabled={locked} onClick={once(mic.start)}>
              {mic.elapsed ? <><Play size={17} />Resume</> : <><Mic size={18} />Start recording</>}
            </button>}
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
