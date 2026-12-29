import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Eye, EyeOff, SlidersHorizontal, X } from 'lucide-react'
import { database } from '../storage/database'
import { model, explanations, levels, modes, preferences, supported, type Preferences } from './config'
import { languageName } from '../speech/languages'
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
    }).catch(() => {})
    return () => { alive = false }
  }, [])
  function update(patch: Partial<Preferences>) {
    changed.current = true
    const next = preferences({ ...prefs, ...patch })
    setPrefs(next)
    void database().then(db => db.put('settings', next, 'ai')).then(() => warn(false), () => warn(true))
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

export function AISettings({ dialog, language }: { dialog: RefObject<HTMLDialogElement | null>; language: string }) {
  const { key, changeKey, remembered, remember, loading, saving, storageError, prefs, update, warning } = useAISettings()
  const [visible, reveal] = useState(false)
  const [status, setStatus] = useState('')
  const [test] = useState(() => new RequestSlot())
  const field = useRef<HTMLInputElement>(null)
  const checking = status === 'Testing…', works = status === 'Connected.'
  const off = prefs.mode === 'Off'
  useEffect(() => () => test.cancel(), [test])
  // React would copy a controlled value into the HTML attribute, and with it into a saved copy of the page.
  useLayoutEffect(() => { if (field.current!.value !== key) field.current!.value = key }, [key])
  function reset() {
    test.cancel()
    setStatus('')
  }
  function change(value: string) {
    reset()
    changeKey(value)
  }
  function connect() {
    if (!key || checking) return
    setStatus('Testing…')
    void test.run(signal => gemini.testConnection(key, signal), () => setStatus('Connected.'), setStatus)
  }
  // showModal() gives the focus to what still keeps suggestions from working.
  const first = (when: boolean) => (el: HTMLElement | null) => { el?.toggleAttribute('autofocus', when) }

  return <>
    <button className="icon-btn ai-config" aria-label="AI settings" aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}><SlidersHorizontal size={17} /></button>
    <dialog ref={dialog} className="ai-settings" aria-labelledby="ai-title" aria-describedby={supported(language) ? undefined : 'ai-notice'}
      onClose={() => { reveal(false); reset() }}>
      <header><h2 id="ai-title">AI settings</h2>
        <button className="icon-btn" aria-label="Close AI settings" onClick={() => dialog.current?.close()}><X size={18} /></button>
      </header>
      {!supported(language) && <p id="ai-notice">AI suggestions are available for French only for now.
        This lesson is in {languageName(language)}, so nothing is sent.</p>}
      <label>AI assistance
        <select ref={first(off || !!key)} aria-describedby="ai-mode" value={prefs.mode}
          onChange={e => update({ mode: e.target.value as Preferences['mode'] })}>
          {modes.map(m => <option key={m}>{m}</option>)}
        </select>
      </label>
      <p id="ai-mode">{off ? 'No lesson text is sent.'
        : prefs.mode === 'Manual' ? 'Press AI suggestions to analyze a question.'
        : 'Analyzes as soon as you turn on Track changes.'}</p>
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
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Get a key in Google AI Studio
          <span aria-hidden="true"> ↗</span><span className="sr-only"> (opens a new tab)</span></a>
      </div>
      <div className="key-entry">
        <input id="gemini-key" ref={el => { field.current = el; first(!off && !key)(el) }}
          type={visible ? 'text' : 'password'} disabled={loading} aria-describedby="ai-connection"
          autoComplete="off" spellCheck={false} autoCapitalize="none"
          onKeyDown={e => { if (e.key === 'Enter' && !e.repeat) connect() }}
          onChange={e => {
            // A key is plain letters, digits and signs. A copied one may bring spaces, line breaks or invisible characters.
            const value = e.target.value.replace(/[^\x21-\x7e]/g, '')
            if (value !== e.target.value) e.target.value = value
            change(value)
          }} />
        <button className="icon-btn" aria-label={visible ? 'Hide API key' : 'Show API key'} onClick={() => reveal(!visible)}>
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
        {/* A disabled button would lose the focus, and the next key would act on the lesson behind the dialog. */}
        <button className="secondary" disabled={!key} aria-disabled={checking} onClick={connect}
          onKeyDown={e => { if (e.repeat && e.key === 'Enter') e.preventDefault() }}>Test connection</button>
      </div>
      <div className="key-status">
        <p id="ai-connection" role="status" data-result={works ? 'works' : status && !checking ? 'fails' : undefined}>
          {loading ? 'Looking for a saved key…' : works ? off ? 'Connected. AI assistance is still off.' : `Connected to ${model.name}.`
            : status || (key ? 'The test sends no lesson text.' : 'No key yet. Suggestions need one.')}</p>
        {(key || storageError) && <button className="link" onClick={() => { change(''); reveal(false); field.current?.focus() }}>Clear API key</button>}
      </div>
      <label className="remember-key">
        <input type="checkbox" aria-describedby="ai-remember" checked={remembered} disabled={!key}
          onChange={e => remember(e.target.checked)} />
        Remember API key on this device
      </label>
      <p id="ai-remember" aria-live="polite">{saving ? remembered ? 'Saving…' : 'Removing the saved key…'
        : remembered ? 'Saved. Anyone who uses this browser profile can use it.'
        : 'Private devices only. If off, a reload forgets the key.'}</p>
      {storageError && <p role="alert">{storageError}</p>}
      {warning && <p role="alert">Could not save these settings. They apply until you reload or close this page.</p>}
      <div className="ai-done">
        <p>Google receives the current question and transcript, no audio. Leave out private details.
          Data use and cost depend on your plan.</p>
        <button className="secondary" onClick={() => dialog.current?.close()}>Done</button>
      </div>
    </dialog>
  </>
}
