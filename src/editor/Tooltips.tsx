import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// One tooltip for the workspace, including icon buttons inside native dialogs.
export function Tooltips() {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const tip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let timer: number
    let activatedPicker: HTMLElement | null = null
    function hide() {
      clearTimeout(timer)
      setTarget(null)
    }
    function control(el: Element) {
      return el.closest<HTMLElement>('[data-tip]') ?? el.closest<HTMLElement>('button[aria-label]')
    }
    // Native menus can refocus their select while opening or closing.
    // Wait for a fresh hover or Tab before showing its hint again.
    function activate(event: PointerEvent | KeyboardEvent) {
      hide()
      activatedPicker = event.target instanceof Element && !('key' in event && event.key === 'Tab')
        ? event.target.closest<HTMLElement>('.picker') : null
    }
    function show(event: PointerEvent | FocusEvent) {
      if ('pointerType' in event && event.pointerType === 'touch') return
      const el = event.target
      if (!(el instanceof Element)) return
      const button = control(el)
      if (!button || (event.type === 'focusin' && !el.matches(':focus-visible'))) return
      if (button === activatedPicker) return
      if (event.type === 'focusin' && button.matches('.picker') && button.closest('[data-pointer]')) return
      if (event.relatedTarget instanceof Node && button.contains(event.relatedTarget)) return
      hide()
      timer = window.setTimeout(() => {
        if (button.isConnected) setTarget(button)
      }, event.type === 'focusin' ? 0 : 300)
    }
    function leave(event: PointerEvent) {
      const button = event.target instanceof Element && control(event.target)
      if (!button || (event.relatedTarget instanceof Node && button.contains(event.relatedTarget))) return
      if (button === activatedPicker && event.relatedTarget instanceof Node) activatedPicker = null
      hide()
    }
    const controller = new AbortController(), { signal } = controller
    document.addEventListener('pointerover', show, { signal })
    document.addEventListener('pointerout', leave, { signal })
    document.addEventListener('focusin', show, { signal })
    window.addEventListener('pointerdown', activate, { capture: true, signal })
    window.addEventListener('keydown', activate, { capture: true, signal })
    for (const name of ['focusout', 'change', 'scroll', 'resize', 'close']) {
      window.addEventListener(name, hide, { capture: true, signal })
    }
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [])

  useLayoutEffect(() => {
    if (!target || !tip.current) return
    const box = target.getBoundingClientRect(), el = tip.current
    const left = box.left + (box.width - el.offsetWidth) / 2
    el.style.left = Math.max(6, Math.min(left, document.documentElement.clientWidth - el.offsetWidth - 6)) + 'px'
    el.style.top = (box.bottom + 8 + el.offsetHeight > innerHeight ? box.top - el.offsetHeight - 8 : box.bottom + 8) + 'px'
    const observer = new MutationObserver(() => {
      if (!target.isConnected) setTarget(null)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [target])

  if (!target) return null
  const key = target.dataset.key ?? target.getAttribute('aria-keyshortcuts')
  return createPortal(<div ref={tip} role="tooltip" className="tool-tip">
    {target.dataset.tip ?? target.getAttribute('aria-label')}{key && <kbd>{key}</kbd>}
  </div>, target.closest('dialog') ?? document.body)
}
