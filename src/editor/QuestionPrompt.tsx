import { useRef } from 'react'
import { ChevronDown, ChevronUp, MessageSquareText } from 'lucide-react'

type Props = {
  text: string
  collapsed: boolean
  locked: boolean
  editing: boolean
  edit: () => void
  change: (text: string) => void
  toggle: () => void
  finish: (cancel?: boolean) => void
}

export function QuestionPrompt({ text, collapsed, locked, editing, edit, change, toggle, finish }: Props) {
  const cancel = useRef(false)
  return <div className="question-prompt">
    <div className="prompt-heading" lang="en">
      <h2 className="section-label"><MessageSquareText size={16} /><label htmlFor="question-text">Question</label></h2>
      {text.trim() && <button aria-label={collapsed ? 'Show question' : 'Hide question'} aria-expanded={!collapsed} onClick={toggle}>
        {collapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
      </button>}
    </div>
    {!collapsed && <textarea id="question-text" className="prompt-text" autoFocus={editing} readOnly={locked}
      rows={1} aria-label="Question prompt" placeholder={locked ? undefined : 'Type or paste a question…'} value={text}
      onFocus={() => { if (!locked) edit() }}
      onChange={event => change(event.target.value)}
      onBlur={() => {
        if (editing) finish(cancel.current)
        cancel.current = false
      }}
      onKeyDown={event => {
        if (editing && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          cancel.current = true
          event.currentTarget.blur()
        }
      }} />}
  </div>
}
