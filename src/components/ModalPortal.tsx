import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

let lockCount = 0
let previousOverflow = ''

/**
 * Renders modal/sheet overlays directly under <body> so position:fixed
 * is always relative to the viewport. Ancestors with transform/filter/
 * animation (page-enter, .home5, glass cards) otherwise become the
 * containing block and sheets open at the bottom of the page instead
 * of the bottom of the screen. Also locks body scroll while open.
 */
export function ModalPortal({ children }: { children: ReactNode }) {
  useEffect(() => {
    if (lockCount === 0) {
      previousOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    lockCount += 1
    return () => {
      lockCount -= 1
      if (lockCount === 0) document.body.style.overflow = previousOverflow
    }
  }, [])

  return createPortal(children, document.body)
}
