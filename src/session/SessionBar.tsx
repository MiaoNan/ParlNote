import { useEffect, useRef, useState } from 'react'
import { Check, HardDrive, History, Pencil, Plus, Trash2, X } from 'lucide-react'
import type { Session, SessionAction } from './useSession'
import { summary, type Summary } from './model'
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
  const [deletions, setDeletions] = useState<Summary[]>([])
  const [confirmationMode, setConfirmationMode] = useState<'pending' | 'current' | 'all'>('pending')
  const clearAll = confirmationMode === 'all'
  const confirmation = useRef<HTMLDialogElement>(null)
  const destination = useRef<string | undefined>(undefined)
  const [working, setWorking] = useState(false)
  const { writer } = session
  const repository = writer.repository
  // The writer takes a new title after this is drawn, and without storage nothing draws it again.
  const current = { ...summary(writer.session), title: session.title }
  const entries = [current, ...(rows ?? []).filter(row => row.id !== current.id)]

  const visible = entries.filter(row => !deletions.some(item => item.id === row.id))
  const count = deletions.length
  const includesCurrent = deletions.some(row => row.id === current.id)

  function leave(open?: string) {
    if (working) return
    if (count) {
      setConfirmationMode('pending')
      destination.current = open
      confirmation.current!.showModal()
      return
    }
    close()
    if (open) request({ type: 'open', id: open })
  }

  async function confirmDeletion() {
    const open = destination.current
    confirmation.current!.close()
    if (confirmationMode === 'current') {
      close()
      request({ type: 'delete', others: [] })
      return
    }
    if (clearAll) {
      close()
      request({ type: 'clearAll' })
      return
    }
    const others = deletions.filter(row => row.id !== current.id)
    if (includesCurrent) {
      close()
      request({ type: 'delete', others, open })
      return
    }
    setWorking(true)
    try {
      await repository.removeMany(others)
      close()
      if (open) request({ type: 'open', id: open })
    } catch {
      setDeletions([])
      await refresh()
      setError('Could not delete the selected sessions. Check the list and try again.')
    } finally { setWorking(false) }
  }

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

  async function update(row: Summary, title: string) {
    setEditing('')
    if (row.id === current.id) {
      session.setTitle(title)
      return
    }
    setWorking(true)
    try {
      await repository.rename(row.id, row.revision, title)
      await refresh()
    } catch {
      setError('Could not update this session. Reopen History to check for changes and retry.')
    } finally { setWorking(false) }
  }

  return <dialog className="history-dialog" ref={dialog} aria-labelledby="history-heading" onCancel={event => { event.preventDefault(); leave() }}>
    <div className="history-heading">
      <h2 id="history-heading">Session history</h2>
      <button className="clear-all" disabled={busy || working || clearAll} onClick={() => {
        setEditing('')
        setConfirmationMode('all')
        confirmation.current!.showModal()
      }}>Clear all</button>
      <button className="primary history-done" disabled={working} onClick={() => leave()}>Done</button>
      <button className="icon-btn" disabled={working} onClick={() => leave()} aria-label="Close history"><X size={19} /></button>
    </div>
    <p>Sessions are stored locally in this browser. Clearing browser data may remove your saved sessions.
      {' '}Only this browser profile and site origin can access them.</p>
    {repository.offline && <p role="alert">Storage unavailable. Only this tab’s temporary sessions are shown.</p>}
    {invalid && <p role="alert">Some sessions are unreadable or incompatible. Their data was left untouched.</p>}
    {error && <p role="alert">{error}</p>}
    {count > 0 && <div className="pending-deletions" role="status">
      {count === 1 ? '1 session' : count + ' sessions'} marked for deletion
      <button className="link" disabled={working} onClick={() => {
        setDeletions(previous => previous.slice(0, -1))
      }}>Undo</button>
    </div>}
    <dialog className="history-dialog deletion-dialog" ref={confirmation} aria-labelledby="delete-heading"
      onClose={() => setConfirmationMode('pending')} onCancel={event => event.stopPropagation()}>
      <h2 id="delete-heading">{clearAll ? 'Delete all sessions?' : confirmationMode === 'current' ? 'Delete current session?' : count === 1 ? 'Delete this session?' : 'Delete these sessions?'}</h2>
      <p>{clearAll
        ? repository.offline ? 'All temporary sessions in this tab will be deleted.' : 'All saved sessions on this site will be deleted.'
        : confirmationMode === 'current' ? '“' + current.title + '” will be deleted.'
        : count === 1 ? '“' + deletions[0]?.title + '” will be deleted.' : count + ' sessions will be deleted.'}
        {(clearAll || includesCurrent) && ' This includes your current session.'} This cannot be undone.</p>
      <div className="confirm-delete">
        <button autoFocus onClick={() => confirmation.current!.close()}>Cancel</button>
        <button className="danger" disabled={busy || working} onClick={confirmDeletion}>
          {clearAll ? 'Delete all permanently' : 'Delete permanently'}
        </button>
      </div>
    </dialog>
    <ul inert={working}>
      {visible.map(row => {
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
            {active ? <span className="active-label">Current session</span> :
              <button className="link" disabled={busy} onClick={() => leave(row.id)}>Open</button>}
            <button className="icon-btn" aria-label="Rename" title="Rename"
              onClick={() => setEditing(row.id)}><Pencil size={15} /></button>
            <button className="icon-btn danger" aria-label="Delete" title="Delete"
              disabled={!rows && !error}
              onClick={() => {
                setEditing('')
                if (active && entries.length === 1) {
                  setConfirmationMode('current')
                  confirmation.current!.showModal()
                } else setDeletions(previous => [...previous, row])
              }}><Trash2 size={16} /></button>
          </div>}
          <div className="history-data">{row.status === 'completed' ? 'Completed' : 'Draft'} · {row.count} question{row.count === 1 ? '' : 's'} · {time(row.recorded)} recorded</div>
          <div className="history-date"><span>Created {date(row.createdAt)}</span> <span>Updated {date(row.updatedAt)}</span></div>
        </li>
      })}
    </ul>
  </dialog>
}

export function SessionBar(props: Props & { empty: boolean }) {
  const [hint, setHint] = useState(0)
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
        <button disabled={busy} onClick={() => {
          if (props.empty) setHint(value => value + 1)
          else request({ type: 'new' })
        }}><Plus size={16} />New Session</button>
        {hint > 0 && <span key={hint} className="page-hint" role="status"
          onAnimationEnd={() => setHint(0)}>Your current session is already blank.</span>}
        <button disabled={busy} aria-keyshortcuts="H" title="History (H)" onClick={() => setHistory(true)}><History size={16} />History</button>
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
