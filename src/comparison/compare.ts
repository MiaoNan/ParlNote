import { diffArrays } from 'diff'

const words = new Intl.Segmenter('fr', { granularity: 'word' })

// Spaces of any width, breaking or not, count as the same space.
function spaced(text: string) {
  return text.replace(/\p{Zs}/gu, ' ')
}

// Texts that read the same are equal here, however their accents and spaces are stored.
export function plain(text: string) {
  return spaced(text).normalize()
}

function sameSpace(a = '', b = '') {
  return /\s/.test(a) && spaced(a) === spaced(b)
}

// Split a changed stretch into its opening space, words and closing space, so
// each can be marked. A space that only comes with a word joins it: one beside
// an added or removed word, and one that a word or "?" needs but a comma doesn't.
function pieces(original: string, corrected: string) {
  const [a, b] = [original, corrected].map(text => /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!.slice(1))
  const join = (side: string[], at: number) => side.splice(at, 2, side[at] + side[at + 1])
  if (a[1] && b[1]) {
    const apart = (char = '') => /[\p{L}\p{M}\p{N}?!:;«»–—]/u.test(char)
    const swapped = (at: number) => apart(a[1].at(at)) !== apart(b[1].at(at))
    if (spaced(a[2] + b[2]) === ' ' && swapped(-1)) [a, b].forEach(side => join(side, 1))
    if (spaced(a[0] + b[0]) === ' ' && swapped(0)) [a, b].forEach(side => join(side, 0))
  } else {
    const [word, gap] = a[1] ? [a, b] : [b, a]
    join(word, word[0] && !gap[0] ? 0 : 1)
  }
  return [a, b]
}

// Match the words, then read everything between two matches from the raw texts.
// The kept and added parts always join to the corrected text exactly.
export function compare(original: string, corrected: string) {
  const parts: { value: string; added: boolean; removed: boolean }[] = []
  function push(value: string, added = false, removed = false) {
    const last = parts.at(-1)
    if (!added && !removed && last && !last.added && !last.removed) last.value += value
    else if (value) parts.push({ value, added, removed })
  }
  function between(from: string, to: string) {
    let start = 0, end = 0
    while (sameSpace(from[start], to[start])) start++
    const room = Math.min(from.length, to.length) - start
    while (end < room && sameSpace(from.at(-1 - end), to.at(-1 - end))) end++
    push(to.slice(0, start))
    const [removed, added] = pieces(from.slice(start, from.length - end), to.slice(start, to.length - end))
    for (const value of removed) push(value, false, true)
    for (const value of added) push(value, true)
    push(to.slice(to.length - end))
  }
  // The segmenter takes a narrow no-break space for part of a word.
  const [old, now] = [original, corrected].map(text =>
    [...words.segment(spaced(text))].filter(word => word.segment.trim()))
  let i = 0, j = 0, oldEnd = 0, newEnd = 0
  for (const run of diffArrays(old.map(word => plain(word.segment)), now.map(word => plain(word.segment)))) {
    if (run.removed) i += run.count
    else if (run.added) j += run.count
    else for (const last = i + run.count; i < last; i++, j++) {
      between(original.slice(oldEnd, old[i].index), corrected.slice(newEnd, now[j].index))
      oldEnd = old[i].index + old[i].segment.length
      newEnd = now[j].index + now[j].segment.length
      push(corrected.slice(now[j].index, newEnd))
    }
  }
  between(original.slice(oldEnd), corrected.slice(newEnd))
  return parts
}
