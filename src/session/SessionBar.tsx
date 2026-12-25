import { useEffect, useRef, useState } from 'react'
import { Check, HardDrive, History, Pencil, Plus, Trash2, X } from 'lucide-react'
import type { Session, SessionAction } from './useSession'
import type { Summary } from './model'
import { time } from '../transcript/transcript'

type Props = { session: Session; busy: boolean; request: (action: SessionAction) => void }

function SessionTitle({ title, setTitle }: Session) {
  const [draft, setDraft] = useState<string>()
  const original = useRef(title)
  if (draft === undefined) return <button className="session-title" aria-label="Rename session" title={title}
    onClick={() => { original.current = title; setDraft(title) }}>
    <span>{title}</span><Pencil size={13} />
  </button>
  return <input className="session-input" aria-label="Session title" maxLength={160} value={draft}
    autoFocus onFocus={event => event.target.select()} onChange={event => {
      setDraft(event.target.value)
      setTitle(event.target.value.trim() || original.current)
    }}
    onBlur={() => setDraft(undefined)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Escape') setTitle(original.current)
      if (event.key === 'Escape' || event.key === 'Enter') event.currentTarget.blur()
    }} />
}

const date = (value: string) => new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })

function SessionHistory({ session, busy, request, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [rows, setRows] = useState<Summary[]>()
  const [invalid, setInvalid] = useState(false)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState('')
  const [deleting, setDeleting] = useState('')
  const [working, setWorking] = useState(false)
  const { writer } = session
  const repository = writer.repository

  async function refresh() {
    setError('')
    try {
      const saved = await writer.flush()
      const result = await repository.list()
      setRows(result.sessions)
      setInvalid(result.invalid)
      if (!saved) setError('Your changes are not saved. Close History to resolve the problem.')
    } catch {
      setError('Could not read session history. Close and reopen History to try again.')
    }
  }
  useEffect(() => {
    dialog.current!.showModal()
    void refresh()
  }, [])

  async function update(row: Summary, title?: string) {
    const active = row.id === writer.session.id
    if (active && !title) {
      close()
      request({ type: 'delete' })
      return
    }
    setWorking(true)
    try {
      if (active && title) {
        session.setTitle(title)
        close()
        return
      }
      if (title) await repository.rename(row.id, row.revision, title)
      else await repository.remove(row.id, row.revision)
      setDeleting('')
      setEditing('')
      await refresh()
    } catch {
      setError('Could not update this session. Reopen History to check for changes and retry.')
    } finally { setWorking(false) }
  }

  return <dialog className="history-dialog" ref={dialog} aria-labelledby="history-heading" onCancel={close}>
    <div className="history-heading">
      <h2 id="history-heading">Session history</h2>
      <button className="icon-btn" onClick={close} aria-label="Close history"><X size={19} /></button>
    </div>
    <p>Sessions are stored locally in this browser. Clearing browser data may remove your saved sessions.
      {' '}Only this browser profile and site origin can access them.</p>
    {repository.offline && <p role="alert">Storage unavailable. Only this tab’s temporary sessions are shown.</p>}
    {invalid && <p role="alert">Some sessions are unreadable or incompatible. Their data was left untouched.</p>}
    {error && <p role="alert">{error}</p>}
    {!rows?.length && !error && <p className="empty-history">{rows ? 'No sessions yet. Start typing or recording to save one.' : 'Loading…'}</p>}
    <ul inert={working}>
      {rows?.map(row => {
        const active = row.id === writer.session.id
        return <li key={row.id} aria-current={active || undefined}>
          {editing === row.id ? <form onSubmit={event => {
            event.preventDefault()
            const name = String(new FormData(event.currentTarget).get('title')).trim()
            if (name) void update(row, name)
          }}>
            <input className="session-input" aria-label="Session title" name="title" defaultValue={row.title} autoFocus
              onFocus={event => event.target.select()} maxLength={160} required pattern=".*\S.*" />
            <button className="link">Save</button>
            <button type="button" onClick={() => setEditing('')}>Cancel</button>
          </form> : <div className="history-row">
            <strong>{row.title}</strong>
            {active ? <span className="active-label">Active</span> :
              <button className="link" disabled={busy} onClick={() => { close(); request({ type: 'open', id: row.id }) }}>Open</button>}
            <button className="icon-btn" aria-label="Rename" title="Rename"
              onClick={() => { setEditing(row.id); setDeleting('') }}><Pencil size={15} /></button>
            <button className="icon-btn danger" aria-label="Delete" title="Delete"
              onClick={() => { setDeleting(row.id); setEditing('') }}><Trash2 size={16} /></button>
          </div>}
          <div className="history-data">{row.status === 'completed' ? 'Completed' : 'Draft'} · {row.count} question{row.count === 1 ? '' : 's'} · {time(row.recorded)} recorded</div>
          <div className="history-date"><span>Created {date(row.createdAt)}</span> <span>Updated {date(row.updatedAt)}</span></div>
          {deleting === row.id && <div className="confirm-delete">
            Permanently delete this session?
            <button className="danger" disabled={busy} onClick={() => void update(row)}>Delete permanently</button>
            <button onClick={() => setDeleting('')}>Cancel</button>
          </div>}
        </li>
      })}
    </ul>
  </dialog>
}

export function SessionBar(props: Props) {
  const [history, setHistory] = useState(false)
  const { session, busy, request } = props
  const { status, error, setError } = session
  const conflict = status === 'Conflict'
  const failed = status === 'Local storage unavailable' || status === 'Save failed'
  return <div className="session-bar">
    <div className="frame">
      <SessionTitle {...session} />
      <span className="save-status" data-error={failed || conflict} aria-live="polite">
        {status === 'Saved' ? <Check size={14} /> : <HardDrive size={14} />}
        {status === 'Not started' ? 'Local only' : status}
      </span>
      <div className="session-actions">
        <button disabled={busy} onClick={() => request({ type: 'new' })}><Plus size={16} />New Session</button>
        <button disabled={busy} onClick={() => setHistory(true)}><History size={16} />History</button>
      </div>
    </div>
    {(conflict || failed) && <div className="frame storage-warning" role="alert">
      {conflict ? <>Another tab changed or deleted this session. Your edits are unsaved.
        <button className="link" disabled={busy} onClick={() => {
          if (confirm('Discard unsaved changes in this tab and reload the saved version?')) request({ type: 'reload' })
        }}>Reload latest</button></> : <>Your changes may be lost when you close this tab.
        <button className="link" disabled={busy} onClick={() => request({ type: 'retry' })}>Retry</button></>}
    </div>}
    {error && <div role="alert" className="frame storage-warning">{error}
      <button className="link" onClick={() => setError('')}>Dismiss</button>
    </div>}
    {history && <SessionHistory {...props} close={() => setHistory(false)} />}
  </div>
}
