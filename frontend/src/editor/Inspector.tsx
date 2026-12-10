import { type Dispatch, useState } from 'react'
import type { EditorAction } from '../schematic/editor'
import { KINDS, type Part, type Schematic } from '../schematic/model'
import type { Connectivity } from '../schematic/netlist'
import { pointKey } from '../schematic/model'
import type { Solution } from '../solver'
import { formatCompact, formatValue, parseValue } from '../units'
import { PartBody } from './symbols'

interface InspectorProps {
  schematic: Schematic
  selectedId?: string
  dispatch: Dispatch<EditorAction>
  connectivity: Connectivity
  solution?: Solution
}

export function Inspector({ schematic, selectedId, dispatch, connectivity, solution }: InspectorProps) {
  const part = schematic.parts.find((p) => p.id === selectedId)
  if (part) {
    // Keyed by id so local input state resets when the selection changes.
    return (
      <PartInspector key={part.id} part={part} dispatch={dispatch} connectivity={connectivity} solution={solution} />
    )
  }

  if (selectedId) {
    const isWire = schematic.wires.some((w) => w.id === selectedId)
    return (
      <section aria-label="Selection" className="space-y-3">
        <Heading id={selectedId} kind={isWire ? 'Wire' : 'Ground'} />
        <p className="text-sm text-slate-400">Drag it to move it, or use the arrow keys.</p>
        <DeleteButton dispatch={dispatch} />
      </section>
    )
  }

  return (
    <section aria-label="Help" className="space-y-4 text-sm text-slate-300">
      <div>
        <p className="eyebrow">Getting started</p>
        <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-white">Build a circuit</h2>
      </div>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2.5">
        <dt className="flex gap-1">
          <kbd>1</kbd>
          <kbd>5</kbd>
        </dt>
        <dd>Place a resistor, source, capacitor or inductor. <kbd>R</kbd> rotates.</dd>
        <dt>
          <kbd>W</kbd>
        </dt>
        <dd>Wire point to point. <kbd>Esc</kbd> or the last point again ends it.</dd>
        <dt>
          <kbd>G</kbd>
        </dt>
        <dd>Ground. Every circuit needs one.</dd>
        <dt>
          <kbd>S</kbd>
        </dt>
        <dd>Select a part to edit its value; the slider re-solves as you drag.</dd>
      </dl>
      <p className="well p-3 text-xs leading-relaxed text-slate-400">
        Press <b className="font-medium text-volt-300">Solve</b>, then hover wires and parts to read voltages and
        currents. <b className="font-medium text-slate-200">Transient</b> plots capacitors and inductors over time.
      </p>
    </section>
  )
}

/** The selection's name, kind and (for parts) its symbol on a lit tile. */
function Heading({ id, kind, part }: { id: string; kind: string; part?: Part }) {
  return (
    <div className="flex items-center gap-3">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-volt-400/10 text-volt-300 shadow-[inset_0_0_0_1px_rgb(194_239_90/0.3)]">
        {part ? (
          <svg viewBox="-4 -22 88 44" width={30} height={16} fill="none" stroke="currentColor" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ ['--canvas-bg' as string]: 'transparent' }}>
            <PartBody kind={part.kind} />
          </svg>
        ) : (
          <svg viewBox="0 0 16 16" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden>
            <path d={kind === 'Wire' ? 'M2 12h6V4h6' : 'M8 2v6M3 8h10M5 11h6M7 14h2'} />
          </svg>
        )}
      </span>
      <h2 className="min-w-0 leading-tight">
        <span className="block text-lg font-semibold tracking-[-0.02em] text-white">{id}</span>
        <span className="block text-xs font-normal text-slate-400">{kind}</span>
      </h2>
    </div>
  )
}

/**
 * Value editing for one part: a text box that accepts engineering notation,
 * and a logarithmic slider.
 *
 * Why logarithmic: component values span decades (10 Ω to 1 MΩ), and a
 * linear slider over that range would make every value below ~10 kΩ
 * unreachable. The slider covers one decade either side of the value it was
 * centred on, and re-centres when released, so it can travel any distance
 * in a few drags while staying precise.
 */
function PartInspector({
  part,
  dispatch,
  connectivity,
  solution,
}: {
  part: Part
  dispatch: Dispatch<EditorAction>
  connectivity: Connectivity
  solution?: Solution
}) {
  const info = KINDS[part.kind]
  const [text, setText] = useState(formatCompact(part.value))
  const [invalid, setInvalid] = useState(false)
  const [center, setCenter] = useState(part.value === 0 ? info.defaultValue : part.value)

  const setValue = (value: number) => dispatch({ type: 'setValue', id: part.id, value })

  const commitText = () => {
    const value = parseValue(text)
    if (value === undefined) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setValue(value)
    setCenter(value === 0 ? info.defaultValue : value)
    setText(formatCompact(value))
  }

  // Slider position t in [-1, 1] <-> value = center * 10^t (sign preserved).
  const magnitude = Math.abs(center)
  const sign = Math.sign(center) || 1
  const t = part.value === 0 ? -1 : Math.log10(Math.abs(part.value) / magnitude)
  const fromSlider = (position: number) => sign * Number((magnitude * 10 ** position).toPrecision(3))
  const recenter = () => setCenter(part.value === 0 ? info.defaultValue : part.value)

  const v = (p: Part['a']) => solution?.node_voltages[connectivity.nodeOfPoint.get(pointKey(p)) ?? '']
  const current = solution?.branch_currents[part.id]
  const va = v(part.a)
  const vb = v(part.b)

  const flipLabel = part.kind === 'voltage_source' ? 'Reverse polarity' : part.kind === 'current_source' ? 'Reverse direction' : 'Swap ends'

  return (
    <section aria-label={`${part.id} properties`} className="space-y-4">
      <Heading id={part.id} kind={info.label} part={part} />

      <div className="space-y-1.5">
        <label htmlFor="part-value" className="eyebrow">
          Value ({info.unit})
        </label>
        <input
          id="part-value"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setInvalid(false)
          }}
          onBlur={commitText}
          onKeyDown={(e) => e.key === 'Enter' && commitText()}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'part-value-error' : undefined}
          className="field readout w-full text-base"
        />
        {invalid && (
          <p id="part-value-error" className="text-xs text-red-400">
            Couldn’t read “{text}”. Try 4.7k, 10m, 2.2M or 1e-3.
          </p>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor="part-slider" className="flex items-baseline justify-between">
          <span className="eyebrow">Adjust</span>
          <span key={part.value} className="readout tick text-sm text-white">{formatValue(part.value, info.unit)}</span>
        </label>
        <input
          id="part-slider"
          type="range"
          min={-1}
          max={1}
          step={0.005}
          value={Math.max(-1, Math.min(1, t))}
          onChange={(e) => {
            const value = fromSlider(Number(e.target.value))
            setValue(value)
            setText(formatCompact(value))
          }}
          onPointerUp={recenter}
          onKeyUp={recenter}
          className="slider w-full"
          style={{ ['--fill' as string]: `${((Math.max(-1, Math.min(1, t)) + 1) / 2) * 100}%` }}
        />
        <div className="readout flex justify-between text-[11px] text-slate-500">
          <span>{formatValue(sign * magnitude / 10, info.unit)}</span>
          <span>{formatValue(sign * magnitude * 10, info.unit)}</span>
        </div>
      </div>

      {current !== undefined && va !== undefined && vb !== undefined && (
        <dl className="ui-enter grid grid-cols-3 gap-2">
          <Stat label="Current" value={formatValue(current, 'A')} accent="text-amber-200" />
          <Stat label="Voltage across" value={formatValue(va - vb, 'V')} accent="text-sky-200" />
          <Stat label="Power absorbed" value={formatValue((va - vb) * current, 'W')} accent="text-white" />
        </dl>
      )}

      {(part.kind === 'capacitor' || part.kind === 'inductor') && (
        <InitialCondition part={part} dispatch={dispatch} />
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => dispatch({ type: 'flip', id: part.id })}
          className="btn btn-secondary"
        >
          {flipLabel}
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: 'rotate' })}
          className="btn btn-secondary"
        >
          Rotate
        </button>
        <DeleteButton dispatch={dispatch} />
      </div>
    </section>
  )
}

/** One live reading: a small label over a large, monospaced value. */
function Stat({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <div className="well flex flex-col-reverse gap-1 p-2.5">
      <dt className="text-[10.5px] leading-tight text-slate-400">{label}</dt>
      <dd className={`readout truncate text-[13px] font-medium ${accent}`} title={value}>
        {value}
      </dd>
    </div>
  )
}

function DeleteButton({ dispatch }: { dispatch: Dispatch<EditorAction> }) {
  return (
    <button type="button" onClick={() => dispatch({ type: 'deleteSelected' })} className="btn btn-danger">
      Delete
    </button>
  )
}

/**
 * The starting state for a transient run: a capacitor's voltage or an
 * inductor's current at t = 0. DC analysis ignores it.
 */
function InitialCondition({ part, dispatch }: { part: Part; dispatch: Dispatch<EditorAction> }) {
  const isCapacitor = part.kind === 'capacitor'
  const [text, setText] = useState(formatCompact(part.initial ?? 0))
  const [invalid, setInvalid] = useState(false)
  const commit = () => {
    const value = parseValue(text)
    setInvalid(value === undefined)
    if (value !== undefined) {
      dispatch({ type: 'setInitial', id: part.id, value })
      setText(formatCompact(value))
    }
  }
  return (
    <div className="space-y-1">
      <label htmlFor="part-initial" className="eyebrow">
        {isCapacitor ? 'Initial voltage (V)' : 'Initial current (A)'}
      </label>
      <input
        id="part-initial"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setInvalid(false)
        }}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        aria-invalid={invalid}
        className="field readout w-full"
      />
      <p className="text-xs text-slate-500">
        {isCapacitor ? 'v(first terminal) − v(second) at t = 0.' : 'From the first terminal to the second at t = 0.'}{' '}
        Used by transient analysis only.
      </p>
    </div>
  )
}
