import type { useAnalysis } from '../ai/useAnalysis'
import { validProposal } from '../ai/schema'
import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react'
import { locate } from './Editor'
import type { Suggestion } from './suggestions'

const labels = {
  fix: ['Possible recognition error', 'Updates the transcript without marking a correction.', 'Confirm transcript fix'],
  teach: ['Correction', 'Adds a correction for the student.', 'Mark correction'],
  reformulate: ['Reformulation', 'Keeps the original wording and adds an alternative below it.', 'Add reformulation'],
}

export function SuggestionPanel({ ai, language, close }: {
  ai: ReturnType<typeof useAnalysis>; language: string; close: () => void
}) {
  const { items, apply, dismiss, loading, error, setup, regenerate } = ai
  const panel = useRef<HTMLElement>(null)
  const [position, setPosition] = useState(0)
  const [draft, setDraft] = useState<{ item: Suggestion; value: string }>()
  const index = Math.min(position, items.length - 1)
  const item = loading || error ? undefined : items[index]
  const editing = draft && draft.item === item
  const value = editing ? draft.value : item?.replacement ?? ''
  const [category, effect, action] = item ? labels[item.kind] : []
  function go(next: number) {
    setDraft(undefined)
    setPosition(next)
  }

  useLayoutEffect(() => {
    const drawer = panel.current!
    if (document.activeElement?.matches('.assistant')) drawer.focus({ preventScroll: true })
    // Extend the page below the footer so every control can scroll above the overlay.
    const root = document.documentElement
    const update = () => root.style.setProperty('--suggestion-space', drawer.offsetHeight + 'px')
    update()
    const observer = new ResizeObserver(update)
    observer.observe(drawer)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--suggestion-space')
    }
  }, [])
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
      const bottom = Math.min(area.bottom, panel.current!.getBoundingClientRect().top)
      if (bottom > area.top && (line.top < area.top || line.bottom > bottom)) {
        surface.scrollTop += line.top - area.top - (bottom - area.top) / 3
      }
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
      {loading ? <p role="status">Analyzing this transcript…</p> : error ? <p role="alert">{error}</p> : item ? <>
        <div className="suggestion-change" aria-live="polite">
          <strong>{category}</strong>
          <span lang={language}>{item.original}</span><ArrowRight size={16} />
          {editing ? <textarea autoFocus aria-label="Edit suggestion" lang={language} rows={2} value={value}
            onChange={event => setDraft({ item, value: event.target.value })} />
            : <b lang={language}>{value || 'Delete'}</b>}
        </div>
        <p lang={ai.explanation}>{item.reason}</p>
        <p className="suggestion-effect">{effect}</p>
        <div className="suggestion-actions">
          <button className="primary" data-tip={effect} disabled={!validProposal({ ...item, replacement: value })}
            onClick={() => { go(index); apply(item, value) }}>{action}</button>
          {item.kind !== 'fix' && <button data-tip={editing ? 'Restore the suggested wording' : 'Adjust the wording before accepting'}
            onClick={() => setDraft(editing ? undefined : { item, value })}>
            {editing ? 'Cancel edit' : 'Edit'}
          </button>}
          <button data-tip="Skip this suggestion and keep your text" onClick={() => { go(index); dismiss(item) }}>Dismiss</button>
        </div>
      </> : <p role="status">{ai.cached ? 'No pending suggestions.' : 'No analysis for this text and settings.'}</p>}
      <div className="ai-footer">
        <small>{setup || 'Google Gemini · Check suggestions before applying.'}</small>
        <button className="link" disabled={loading} onClick={() => { go(0); regenerate() }}>
          {setup ? 'AI settings' : error ? 'Retry' : 'Regenerate'}
        </button>
      </div>
    </div>
  </aside>
}
