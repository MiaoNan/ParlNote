import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react'
import { locate } from './Editor'
import type { Suggestion } from './suggestions'

const labels = {
  fix: ['Check recognition', 'Updates the transcript without marking a correction.', 'Confirm transcript fix'],
  teach: ['Grammar', 'Adds a correction for the student.', 'Mark correction'],
  reformulate: ['Reformulation', 'Keeps the original wording and adds an alternative below it.', 'Add reformulation'],
}

export function SuggestionPanel({ items, apply, dismiss, close }: {
  items: Suggestion[]
  apply: (item: Suggestion, value: string) => void
  dismiss: (item: Suggestion) => void
  close: () => void
}) {
  const panel = useRef<HTMLElement>(null)
  const [position, setPosition] = useState(0)
  const [draft, setDraft] = useState<{ item: Suggestion; value: string }>()
  const index = Math.min(position, items.length - 1)
  const item = items[index]
  const editing = draft && draft.item === item
  const value = editing ? draft.value : item?.replacement
  const [category, effect, action] = item ? labels[item.kind] : []
  function go(next: number) {
    setDraft(undefined)
    setPosition(next)
  }

  useLayoutEffect(() => { panel.current?.focus({ preventScroll: true }) }, [])
  useLayoutEffect(() => {
    const field = document.querySelector<HTMLElement>('.manuscript.review')
    const surface = field?.parentElement
    if (!field || !surface || !item) return
    // Paint ranges without adding nodes to the editable text or moving its caret.
    const ranges = items.map(({ range }) => {
      const mark = new Range()
      mark.setStart(...locate(field, range.start, true))
      mark.setEnd(...locate(field, range.end))
      return mark
    })
    if (CSS.highlights) {
      CSS.highlights.set('suggested', new Highlight(...ranges))
      CSS.highlights.set('current-suggestion', new Highlight(ranges[index]))
    }
    if (document.activeElement !== field) {
      const area = surface.getBoundingClientRect()
      const line = ranges[index].getBoundingClientRect()
      if (line.top < area.top || line.bottom > area.bottom) {
        surface.scrollTop += line.top - area.top - area.height / 3
      }
      const target = ranges[index].getBoundingClientRect()
      const bottom = panel.current!.getBoundingClientRect().top
      if (target.top < 0 || target.bottom > bottom) window.scrollBy(0, target.top - bottom / 3)
    }
    return () => {
      CSS.highlights?.delete('suggested')
      CSS.highlights?.delete('current-suggestion')
    }
  }, [items, index, item])

  return <aside className="suggestions" role="dialog" aria-label="AI suggestions" tabIndex={-1} ref={panel}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        if (editing) setDraft(undefined)
        else close()
      }
    }}>
    <div className="frame">
      <div className="suggestion-heading">
        <h2><Sparkles size={17} />AI suggestions</h2>
        {item && <>
          <button className="icon-btn" aria-label="Previous suggestion" disabled={!index}
            onClick={() => go(index - 1)}><ChevronLeft size={17} /></button>
          <span>{index + 1} / {items.length}</span>
          <button className="icon-btn" aria-label="Next suggestion" disabled={index === items.length - 1}
            onClick={() => go(index + 1)}><ChevronRight size={17} /></button>
        </>}
        <button className="icon-btn" aria-label="Close suggestions" data-key="Esc" onClick={close}><X size={17} /></button>
      </div>
      {item ? <>
        <div className="suggestion-change" aria-live="polite">
          <strong>{category}</strong>
          <span lang="fr">{item.original}</span><ArrowRight size={16} />
          {editing ? <textarea autoFocus aria-label="Edit suggestion" lang="fr" rows={2} value={value}
            onChange={event => setDraft({ item, value: event.target.value })} />
            : <b lang="fr">{value}</b>}
        </div>
        <p lang={item.kind === 'fix' ? 'en' : 'fr'}>{item.reason}</p>
        <p className="suggestion-effect">{effect}</p>
        <div className="suggestion-actions">
          <button className="primary" data-tip={effect} disabled={!value.trim() || value.trim() === item.original}
            onClick={() => { go(index); apply(item, value.trim()) }}>{action}</button>
          {item.kind !== 'fix' && <button data-tip={editing ? 'Restore the suggested wording' : 'Adjust the wording before accepting'}
            onClick={() => setDraft(editing ? undefined : { item, value })}>
            {editing ? 'Cancel edit' : 'Edit'}
          </button>}
          <button data-tip="Skip this suggestion and keep your text" onClick={() => { go(index); dismiss(item) }}>Dismiss</button>
        </div>
      </> : <p role="status">No pending suggestions. The demo only recognizes a few French phrases. Try “Nous allait au cinéma.”</p>}
      <small>Offline demo · Preset suggestions only · No text sent</small>
    </div>
  </aside>
}
