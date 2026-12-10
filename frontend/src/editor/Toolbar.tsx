import { type Dispatch, Fragment, useLayoutEffect, useRef, useState } from 'react'
import type { EditorAction, Tool } from '../schematic/editor'
import { GroundSymbol, PartBody } from './symbols'
import { TOOLS } from './tools'

interface ToolDockProps {
  tool: Tool
  dispatch: Dispatch<EditorAction>
  hasSelection: boolean
}

/**
 * The tool palette: a glass dock on the left edge (a row on small screens).
 * A lit plate slides to the active tool. It is quick (about 200 ms, no
 * overshoot), because tools change many times a minute, mostly from the
 * keyboard; it starts from wherever it is, so a fast run of key presses
 * just redirects it. Each tool's name and shortcut show in a delayed tooltip.
 */
export function ToolDock({ tool, dispatch, hasSelection }: ToolDockProps) {
  const dock = useRef<HTMLDivElement>(null)
  const [plate, setPlate] = useState<{ x: number; y: number }>()

  useLayoutEffect(() => {
    const measure = () => {
      const active = dock.current?.querySelector<HTMLElement>(`[data-tool="${tool}"]`)
      if (active) setPlate({ x: active.offsetLeft, y: active.offsetTop })
    }
    measure()
    // The dock turns from a row into a column at the desktop breakpoint.
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    if (dock.current) observer?.observe(dock.current)
    return () => observer?.disconnect()
  }, [tool])

  return (
    <div
      ref={dock}
      className="glass materialize relative flex shrink-0 gap-1 overflow-x-auto p-1.5 [animation-delay:90ms] max-lg:w-fit max-lg:max-w-full lg:flex-col lg:overflow-visible"
      style={{ ['--canvas-bg' as string]: 'transparent' }}
      role="toolbar"
      aria-label="Tools"
      aria-orientation="vertical"
    >
      {plate && (
        <span
          aria-hidden
          className="dock-plate pointer-events-none absolute top-0 left-0 size-10 rounded-[0.7rem] bg-volt-400/[0.13] shadow-[inset_0_0_0_1px_rgb(194_239_90/0.45),0_0_22px_-6px_rgb(194_239_90/0.7)]"
          style={{ transform: `translate(${plate.x}px, ${plate.y}px)` }}
        />
      )}
      {TOOLS.map(({ tool: t, label, key }, i) => (
        <Fragment key={t}>
          {(i === 2 || i === 7) && <span aria-hidden className="m-1 shrink-0 bg-white/[0.08] max-lg:w-px lg:h-px" />}
          <button
            type="button"
            data-tool={t}
            aria-pressed={tool === t}
            aria-label={label}
            data-tip={`${label}   ${key}`}
            onClick={() => dispatch({ type: 'setTool', tool: t })}
            className={`dock-tip btn btn-icon relative size-10 shrink-0 rounded-[0.7rem] ${
              tool === t ? 'text-volt-200' : 'btn-ghost'
            }`}
          >
            <ToolIcon tool={t} />
          </button>
        </Fragment>
      ))}
      <span aria-hidden className="m-1 shrink-0 bg-white/[0.08] max-lg:w-px lg:h-px" />
      <button
        type="button"
        aria-label="Rotate"
        data-tip="Rotate   R"
        onClick={() => dispatch({ type: 'rotate' })}
        className="dock-tip btn btn-ghost btn-icon size-10 shrink-0 rounded-[0.7rem]"
      >
        <svg viewBox="0 0 16 16" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden>
          <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.4h-2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Delete selected"
        data-tip="Delete   ⌫"
        disabled={!hasSelection}
        onClick={() => dispatch({ type: 'deleteSelected' })}
        className="dock-tip btn btn-danger btn-icon size-10 shrink-0 rounded-[0.7rem]"
      >
        <svg viewBox="0 0 16 16" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden>
          <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  )
}

function ToolIcon({ tool }: { tool: Tool }) {
  const common = { width: 24, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, 'aria-hidden': true }
  switch (tool) {
    case 'select':
      return (
        <svg viewBox="0 0 22 16" {...common} strokeWidth={1.6}>
          <path d="M7 2 L7 14 L10 11 L12.5 15 L14 14 L11.5 10 L15 10 Z" fill="currentColor" />
        </svg>
      )
    case 'wire':
      return (
        <svg viewBox="0 0 22 16" {...common}>
          <path d="M2 13 H11 V3 H20" />
        </svg>
      )
    case 'ground':
      return (
        <svg viewBox="-20 -6 40 32" {...common} strokeWidth={3.5}>
          <GroundSymbol at={{ x: 0, y: 0 }} />
        </svg>
      )
    default:
      return (
        <svg viewBox="-4 -22 88 44" {...common} strokeWidth={5}>
          <PartBody kind={tool} />
        </svg>
      )
  }
}
