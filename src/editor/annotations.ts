import type { Edit } from '../transcript/transcript'

// TypeScript doesn't describe it yet.
declare class ScrollTimeline extends AnimationTimeline {
  constructor(options: { source: Element })
}

// Chrome scrolls the text without waiting for the page, so anything the page moves on a scroll
// event trails behind. Here Chrome learns the whole way in advance and moves both at once: how far
// the element is shifted with the text at its start, at each turn and at its end. The way fits one
// length of the text, so it has to be given again when that changes.
export function moveWithText(el: HTMLElement, text: HTMLElement, shiftAt: (scroll: number) => number, turns: number[] = []) {
  for (const earlier of el.getAnimations()) earlier.cancel()
  const shift = (scroll: number) => 'translateY(' + shiftAt(scroll) + 'px)'
  // This holds until the browser takes over, and in a browser that can't.
  el.style.transform = shift(text.scrollTop)
  if (text.scrollHeight <= text.clientHeight || !('ScrollTimeline' in window)) return
  // Both heights are rounded. When the page is zoomed, the text may scroll a little further.
  const end = text.scrollHeight - text.clientHeight + 1
  const stops = [0, ...turns.filter(scroll => scroll > 0 && scroll < end).sort((a, b) => a - b), end]
  el.animate(
    stops.map(scroll => ({ offset: scroll / end, transform: shift(scroll) })),
    { timeline: new ScrollTimeline({ source: text }), rangeEnd: end + 'px', fill: 'both' } as KeyframeAnimationOptions,
  )
}

export const movesWithText = (el: HTMLElement) => el.getAnimations().length > 0

// Only wrap editable text. A selection can cross a correction, but the
// red deletion between its words never contributes to its offsets.
export function markSources(body: DocumentFragment, notes: Edit[]) {
  if (!notes.length) return
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  let offset = 0, i = 0
  for (let node = walker.nextNode(); node && i < notes.length;) {
    const next = walker.nextNode()
    const removed = node.parentElement?.closest('del[data-static]')
    if (removed) {
      // Deletions share the following text's offset without consuming it.
      if (notes[i].start <= offset && offset < notes[i].end) removed.classList.add('rewrite-removed')
    } else if (!node.parentElement?.closest('[data-static]')) {
      const value = node.textContent!
      const end = offset + value.length
      if (notes[i].start < end) {
        const fragment = document.createDocumentFragment()
        let pos = 0
        while (i < notes.length && notes[i].start < end) {
          const note = notes[i]
          const from = Math.max(0, note.start - offset)
          if (from > pos) fragment.append(value.slice(pos, from))
          const span = document.createElement('span')
          span.className = 'rewrite-source'
          span.dataset.source = String(note.start)
          pos = Math.min(note.end, end) - offset
          span.textContent = value.slice(from, pos)
          fragment.append(span)
          if (note.end > end) break
          i++
        }
        if (pos < value.length) fragment.append(value.slice(pos))
        node.parentNode!.replaceChild(fragment, node)
      }
      offset = end
    }
    node = next
  }
}

// The notes are siblings of the editable document. Only an empty CSS spacer
// participates in line layout, so arrows and selections stay in the transcript.
export function positionNotes(field: HTMLElement, layer: HTMLElement) {
  if (!layer.childElementCount || !field.clientWidth) return
  const area = field.getBoundingClientRect()
  const left = parseFloat(getComputedStyle(field).paddingLeft)
  // The French stops earlier than the sheet. Notes may use the room beside it.
  const right = field.clientWidth - left
  const groups = new Map<string, HTMLElement[]>()
  for (const span of field.querySelectorAll<HTMLElement>('[data-source]')) {
    const key = span.dataset.source!
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(span)
  }

  // Batch measurements and writes so one keystroke doesn't force layout for
  // every annotation. Multi-line selections use their last visual line.
  const pairs = Array.from(layer.querySelectorAll<HTMLElement>('[data-start]')).flatMap(note => {
    const spans = groups.get(note.dataset.start!)
    if (!spans) return []
    const fragments = spans.flatMap(span => Array.from(span.getClientRects()))
    const line = fragments.at(-1)
    if (!line) return []
    const first = fragments.find(rect => Math.abs(rect.top - line.top) < 2)!
    return [{ note, last: spans.at(-1)!, row: line.top, x: first.left - area.left }]
  })
  for (const { note, x } of pairs) {
    note.style.maxWidth = Math.min(right - left, Math.max(180, right - x)) + 'px'
  }

  const taken: { left: number; right: number; bottom: number }[] = []
  let row = -Infinity
  const positions = pairs.map(({ note, last, x, row: y }) => {
    if (Math.abs(row - y) >= 2) {
      row = y
      taken.length = 0
    }
    const width = note.offsetWidth
    const start = Math.max(left, Math.min(x, right - width))
    let gap = 0
    for (const other of taken) {
      if (start < other.right + 10 && start + width + 10 > other.left)
        gap = Math.max(gap, other.bottom + 3)
    }
    const bottom = gap + note.offsetHeight
    taken.push({ left: start, right: start + width, bottom })
    return { note, start, last, gap, bottom }
  })
  for (const { last, bottom } of positions) last.style.setProperty('--note-space', bottom + 'px')

  // Extra spacing on earlier lines has now moved the later anchors.
  const tops = positions.map(({ last, gap }) => {
    const lines = last.getClientRects()
    return lines[lines.length - 1].bottom - area.top + 2 + gap
  })
  positions.forEach(({ note, start }, i) => {
    note.style.left = start + 'px'
    note.style.top = tops[i] + 'px'
  })
}
