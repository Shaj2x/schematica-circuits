import { type ReactNode, useEffect, useId, useRef, useState } from 'react'

/**
 * A button that opens a floating glass panel below it. The panel grows out
 * of the button's corner (transform-origin), so it reads as coming from
 * what was pressed. Escape or a press outside closes it.
 *
 * The content stays mounted while closed (just hidden), so anything it
 * remembers, such as which saved circuit is open, survives closing it.
 *
 * It sits inside a glass toolbar, and a backdrop blur cannot see past an
 * ancestor that blurs too, so the panel gets a solid backing colour under
 * its glass gradient: legible over anything.
 */
export function Popover({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={`btn ${open ? 'btn-on' : 'btn-ghost'}`}
      >
        {icon}
        <span className={icon ? 'max-sm:sr-only' : undefined}>{label}</span>
      </button>
      <div
        id={id}
        hidden={!open}
        className="glass pop-enter absolute bg-ink-850 top-[calc(100%+0.6rem)] right-0 z-30 w-[min(20rem,calc(100vw-1.5rem))] origin-top-right p-4 max-sm:fixed max-sm:inset-x-3 max-sm:top-auto max-sm:mt-2 max-sm:w-auto"
      >
        {children}
      </div>
    </div>
  )
}
