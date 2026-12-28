import type { ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'

type Props = {
  number: number
  total: number
  children: ReactNode
  text: string
  collapsed: boolean
  locked: boolean
  editing: boolean
  edit: () => void
  change: (text: string) => void
  toggle: () => void
  finish: () => void
}

export function QuestionPrompt({ number, total, children, text, collapsed, locked, editing, edit, change, toggle, finish }: Props) {
  return <div className="question-prompt">
    <nav className="prompt-heading pages" aria-label="Questions" lang="en">
      <h2 className="section-label">
        <button aria-label={collapsed ? 'Show question' : 'Hide question'} aria-expanded={!collapsed} onClick={toggle}>
          {collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          <strong aria-live="polite">Question {number}</strong>
          <span>of {total}</span>
        </button>
      </h2>
      <div className="page-actions">{children}</div>
    </nav>
    {!collapsed && <textarea id="question-text" className="prompt-text" autoFocus={editing} readOnly={locked}
      rows={1} aria-label="Question prompt" placeholder={locked ? undefined : 'Type or paste a question…'} value={text}
      onFocus={() => { if (!locked) edit() }}
      onChange={event => change(event.target.value)}
      onBlur={() => { if (editing) finish() }} />}
  </div>
}
