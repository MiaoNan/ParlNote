import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Eye, EyeOff, SlidersHorizontal, X } from 'lucide-react'
import { database } from '../storage/database'
import { model, explanations, levels, modes, preferences, type Preferences } from './config'
import { gemini } from './gemini'
import { RequestSlot } from './request'
import { useCredential } from './useCredential'

function useConfiguration() {
  const credential = useCredential()
  const [prefs, setPrefs] = useState(preferences())
  const [warning, warn] = useState(false)
  const changed = useRef(false)
  useEffect(() => {
    let alive = true
    void database().then(db => db.get('settings', 'ai')).then(value => {
      if (alive && !changed.current) setPrefs(preferences(value))
    }).catch(() => warn(true))
    return () => { alive = false }
  }, [])
  function update(patch: Partial<Preferences>) {
    changed.current = true
    const next = preferences({ ...prefs, ...patch })
    setPrefs(next)
    void database().then(db => db.put('settings', next, 'ai')).catch(() => warn(true))
  }
  return { ...credential, prefs, update, warning }
}

const Context = createContext<ReturnType<typeof useConfiguration> | null>(null)
export const useAISettings = () => useContext(Context)!

// Keep the active configuration across question and session changes.
export function AIConfiguration({ children }: { children: ReactNode }) {
  const settings = useConfiguration()
  return <Context.Provider value={settings}>{children}</Context.Provider>
}

export function AISettings({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  const { key, changeKey, remembered, remember, loading, saving, storageError, prefs, update, warning } = useAISettings()
  const [visible, reveal] = useState(false)
  const [status, setStatus] = useState('')
  const [test] = useState(() => new RequestSlot())
  const checking = status === 'Testing…'
  useEffect(() => () => test.cancel(), [test])
  function change(value: string) {
    test.cancel()
    setStatus('')
    changeKey(value.trim())
  }
  function connect() {
    setStatus('Testing…')
    void test.run(signal => gemini.testConnection(key, signal), () => setStatus('Connected to Gemini.'), setStatus)
  }

  return <>
    <button className="icon-btn ai-config" aria-label="AI settings" aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}><SlidersHorizontal size={17} /></button>
    <dialog ref={dialog} className="ai-settings" aria-labelledby="ai-title"
      onClose={() => reveal(false)} onClick={e => { if (e.target === e.currentTarget) dialog.current?.close() }}>
      <section>
        <header><h2 id="ai-title">AI settings</h2>
          <button className="icon-btn" aria-label="Close AI settings" onClick={() => dialog.current?.close()}><X size={17} /></button>
        </header>
        <p>Google Gemini · {model.name}</p>
        <label>AI assistance
          <select value={prefs.mode} onChange={e => update({ mode: e.target.value as Preferences['mode'] })}>
            {modes.map(m => <option key={m}>{m}</option>)}
          </select>
        </label>
        <p>{prefs.mode === 'Automatic' ? 'Enabling Track changes analyzes new or changed text.'
          : prefs.mode === 'Manual' ? 'Use AI suggestions to request an analysis.' : 'No lesson text will be sent.'}</p>
        <label>Learner level
          <select value={prefs.level} onChange={e => update({ level: e.target.value as Preferences['level'] })}>
            {levels.map(l => <option key={l}>{l}</option>)}
          </select>
        </label>
        <label>Explanation language
          <select value={prefs.explanation} onChange={e => update({ explanation: e.target.value as Preferences['explanation'] })}>
            {Object.entries(explanations).map(([code, text]) => <option key={code} value={code}>{text}</option>)}
          </select>
        </label>
        <div className="key-heading"><label htmlFor="gemini-key">Gemini API key</label>
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Get a key in Google AI Studio ↗</a>
        </div>
        <div className="key-entry">
          <input id="gemini-key" type={visible ? 'text' : 'password'} value={key} disabled={loading}
            autoComplete="off" spellCheck={false} autoCapitalize="none" onChange={e => change(e.target.value)} />
          <button className="icon-btn" aria-label={visible ? 'Hide API key' : 'Show API key'} onClick={() => reveal(!visible)}>
            {visible ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
        <label className="remember-key">
          <input type="checkbox" checked={remembered} disabled={!key || loading}
            onChange={e => { if (!checking) setStatus(''); remember(e.target.checked) }} />
          Remember API key on this device
        </label>
        <p>Use only on a private device. Anyone with access to this browser profile can use a saved key.</p>
        <div className="key-controls">
          <button className="secondary" disabled={!key || checking} onClick={connect}>Test connection</button>
          <button className="link" disabled={loading || (!key && !storageError)} onClick={() => { change(''); reveal(false) }}>Clear API key</button>
        </div>
        <p role="status">{loading ? 'Checking for a saved key…' : saving ? (remembered ? 'Saving key…' : 'Removing saved key…')
          : status || (remembered ? 'Key saved in this browser.'
            : key ? 'Key in memory for this page.' : 'API key required for new analysis.')}</p>
        {storageError && <p role="alert">{storageError}</p>}
        <p className="privacy">Analysis sends the current question and transcript to Google Gemini. Avoid sensitive personal information.
          Data handling depends on Google’s service and tier. Unsaved keys are cleared on reload.</p>
        {warning && <p role="alert">AI preferences could not be saved on this device.</p>}
        <button className="secondary" disabled={saving} onClick={() => dialog.current?.close()}>Done</button>
      </section>
    </dialog>
  </>
}
