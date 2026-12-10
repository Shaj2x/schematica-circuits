import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { type Api, type RecognitionWarning, httpApi } from './api'
import { CheckPanel, ExplainPanel } from './editor/AssistantPanels'
import { Canvas, type Hover } from './editor/Canvas'
import { diagnose } from './editor/diagnose'
import { Inspector } from './editor/Inspector'
import { LibraryMenu } from './editor/LibraryMenu'
import { PhotoImport, ReviewList } from './editor/PhotoImport'
import { Popover } from './editor/Popover'
import { Results } from './editor/Results'
import { Segmented } from './editor/Segmented'
import { type Signal, type SignalKind, defaultSignals, pruneSignals, toggleSignal } from './editor/signals'
import { ToolDock } from './editor/Toolbar'
import { TOOL_KEYS } from './editor/tools'
import { type TransientSettings, sampleAt, suggestSettings } from './editor/transient'
import { TransientPanel } from './editor/TransientPanel'
import { type Analysis, useSimulation } from './editor/useSimulation'
import { WaveformChart } from './editor/WaveformChart'
import { canRedo, canUndo, editorReducer, initialState } from './schematic/editor'
import { type Example, examples, voltageDivider } from './schematic/examples'
import { type Schematic, emptySchematic, pointKey } from './schematic/model'
import { ShareError, fromHash, fromJson, toHash, toJson } from './schematic/share'
import type { Solver } from './solver'
import { formatValue } from './units'
import { CANVAS_BG, VOLTAGE_RAMP } from './editor/palette'

type Mode = Analysis['mode']
type Panel = 'results' | 'explain' | 'check'

const PANELS = [
  ['results', 'Results'],
  ['explain', 'Explain'],
  ['check', 'Check my work'],
] as const satisfies readonly (readonly [Panel, string])[]

/** Where the hosted demo points people for the features that need the backend. */
const REPO_URL = 'https://github.com/Shaj2x/schematica-circuits'

/**
 * The editor. It receives the solver and the backend client as props instead
 * of creating them itself, so tests can pass in a solver initialized from
 * disk and a fake API, and the component never deals with async loading.
 *
 * `backend` is false on the static website (GitHub Pages), where only the
 * browser half runs: drawing, the WebAssembly solver and the plots. Features
 * that need the server say so instead of failing with a network error.
 *
 * Layout: on a large screen the circuit is the whole page, and the controls
 * float over it in glass panels (top bar, tool dock, inspector sheet,
 * waveform drawer). The canvas is inset by the same amounts, so the circuit
 * centres in the space the panels leave free. On a small screen the same
 * pieces stack in reading order.
 */
export default function App({ solver, api = httpApi, backend = true }: { solver: Solver; api?: Api; backend?: boolean }) {
  // A shared link (#c=...) opens that circuit; anything else opens the starter.
  const [linkError] = useState(() => {
    try {
      fromHash(window.location.hash)
      return undefined
    } catch (e) {
      return e instanceof ShareError ? e.message : String(e)
    }
  })
  const [state, dispatch] = useReducer(editorReducer, undefined, () => {
    let shared: Schematic | undefined
    try {
      shared = fromHash(window.location.hash)
    } catch {
      shared = undefined
    }
    return initialState(shared ?? voltageDivider.schematic)
  })
  // The name shown in the title bar: what was opened last.
  const [title, setTitle] = useState(() => (window.location.hash.startsWith('#c=') && !linkError ? 'Shared circuit' : voltageDivider.name))
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | undefined>(
    linkError ? { text: linkError, tone: 'error' } : undefined,
  )
  const [live, setLive] = useState(false)
  const [hover, setHover] = useState<Hover>()
  const [mode, setMode] = useState<Mode>('dc')
  const [settings, setSettings] = useState<TransientSettings>(() => suggestSettings(state.schematic))
  // null means "not chosen yet": show sensible defaults for the circuit.
  const [chosenSignals, setChosenSignals] = useState<Signal[] | null>(null)
  // Sample index under the plot crosshair; undefined shows the final sample.
  const [cursor, setCursor] = useState<number>()
  const [panel, setPanel] = useState<Panel>('results')
  const [photoOpen, setPhotoOpen] = useState(false)
  // What to check after loading a circuit recognized from a photo.
  const [review, setReview] = useState<RecognitionWarning[]>()
  // Bumped whenever a different circuit is opened, so the canvas re-centres on it.
  const [fitKey, setFitKey] = useState(0)

  const analysis = useMemo<Analysis>(() => (mode === 'dc' ? { mode } : { mode, settings }), [mode, settings])
  const simulation = useSimulation(solver, state.schematic, live, analysis)
  const { connectivity } = simulation
  // Explanations and checks belong to the circuit they were made for; keying
  // the panels by the netlist clears them as soon as the circuit changes.
  const netlistKey = useMemo(() => JSON.stringify(connectivity.netlist), [connectivity])

  const failed = simulation.result?.ok === false ? simulation.result : simulation.transient?.ok === false ? simulation.transient : undefined
  const diagnosis = failed && !failed.ok ? diagnose(failed.error) : undefined
  const transient = simulation.transient?.ok ? simulation.transient.solution : undefined

  // Nodes that some part connects to, and part ids, for the signal pickers.
  const { nodes, partIds } = useMemo(() => {
    const parts = state.schematic.parts
    const names = parts.flatMap((p) => [p.a, p.b].map((t) => connectivity.nodeOfPoint.get(pointKey(t))!))
    const nodes = [...new Set(names)].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
    return { nodes, partIds: parts.map((p) => p.id) }
  }, [state.schematic, connectivity])

  const signals = pruneSignals(
    chosenSignals ?? defaultSignals(state.schematic, connectivity),
    new Set(nodes),
    new Set(partIds),
  )
  const toggle = (kind: SignalKind, name: string) => setChosenSignals(toggleSignal(signals, kind, name))

  const sampleIndex = transient ? Math.min(cursor ?? transient.time.length - 1, transient.time.length - 1) : undefined
  const sample =
    transient && sampleIndex !== undefined
      ? { time: transient.time[sampleIndex]!, solution: sampleAt(transient, sampleIndex) }
      : undefined
  const solution = mode === 'dc' ? (simulation.result?.ok ? simulation.result.solution : undefined) : sample?.solution

  function switchMode(next: Mode) {
    if (next === mode) return
    if (next === 'transient') setSettings(suggestSettings(state.schematic))
    setMode(next)
    setChosenSignals(null)
    setCursor(undefined)
  }

  /** Replaces the drawing, resetting everything that belonged to the old one. */
  function replaceDrawing(schematic: Schematic, name: string) {
    dispatch({ type: 'load', schematic })
    setTitle(name)
    setFitKey((k) => k + 1)
    setChosenSignals(null)
    setCursor(undefined)
    setReview(undefined)
  }

  function loadExample(example: Example) {
    replaceDrawing(example.schematic, example.name)
    setMode(example.transient ? 'transient' : 'dc')
    if (example.transient) setSettings(example.transient)
  }

  const series = (kind: SignalKind) =>
    transient
      ? signals
          .filter((s) => s.kind === kind)
          .map((s) => ({
            key: `${kind}:${s.name}`,
            label: kind === 'voltage' ? `v(${s.name})` : `i(${s.name})`,
            slot: s.slot,
            values: (kind === 'voltage' ? transient.node_voltages : transient.branch_currents)[s.name] ?? [],
          }))
      : []
  const voltageSeries = series('voltage')
  const currentSeries = series('current')

  // Notices (link copied, import failed) fade out on their own.
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), notice.tone === 'ok' ? 2200 : 6000)
    return () => clearTimeout(timer)
  }, [notice])

  // The key handler is registered once; it reads the selection through a ref.
  const selectedRef = useRef(state.selectedId)
  useEffect(() => {
    selectedRef.current = state.selectedId
  }, [state.selectedId])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement
      if (target.closest('input, select, textarea, [role="dialog"]')) return
      const key = event.key.toLowerCase()
      const command = event.metaKey || event.ctrlKey
      if (command && key === 'z') dispatch({ type: event.shiftKey ? 'redo' : 'undo' })
      else if (command && key === 'y') dispatch({ type: 'redo' })
      else if (command || event.altKey) return
      else if (event.key === 'Escape') dispatch({ type: 'cancel' })
      else if (event.key === 'Delete' || event.key === 'Backspace') dispatch({ type: 'deleteSelected' })
      else if (key === 'r') dispatch({ type: 'rotate' })
      else if (key in TOOL_KEYS) dispatch({ type: 'setTool', tool: TOOL_KEYS[key]! })
      else if (event.key.startsWith('Arrow') && selectedRef.current) {
        const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] ?? [0, 0]
        dispatch({ type: 'move', id: selectedRef.current, dx: dx!, dy: dy! })
      } else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  async function share() {
    const url = `${window.location.origin}${window.location.pathname}${toHash(state.schematic)}`
    window.history.replaceState(null, '', toHash(state.schematic))
    try {
      await navigator.clipboard.writeText(url)
      setNotice({ text: 'Link copied. Anyone with it sees this circuit.', tone: 'ok' })
    } catch {
      setNotice({ text: 'The link is in the address bar: copy it from there.', tone: 'ok' })
    }
  }

  function exportFile() {
    const blob = new Blob([toJson(state.schematic)], { type: 'application/json' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = 'circuit.schematica.json'
    link.click()
    URL.revokeObjectURL(link.href)
  }

  async function importFile(file: File | undefined) {
    if (!file) return
    try {
      replaceDrawing(fromJson(await file.text()), file.name.replace(/\.schematica\.json$|\.json$/, ''))
      setNotice({ text: `Opened ${file.name}.`, tone: 'ok' })
    } catch (e) {
      setNotice({ text: e instanceof Error ? e.message : String(e), tone: 'error' })
    }
  }

  // Legend for the voltage colours on the wires.
  const voltageRange = solution ? extent(Object.values(solution.node_voltages)) : undefined
  // Over a transient run, dot speed is relative to the largest current at any time.
  const flowPeak = useMemo(
    () => (transient ? Math.max(0, ...Object.values(transient.branch_currents).flat().map(Math.abs)) : undefined),
    [transient],
  )
  const isEmpty = state.schematic.parts.length === 0 && state.schematic.wires.length === 0
  const drawerOpen = mode === 'transient' && transient !== undefined

  return (
    <div className="relative flex min-h-dvh flex-col gap-3 pb-3 lg:block lg:h-dvh lg:overflow-hidden lg:pb-0">
      {/* ------------------------------------------------------------------
          The stage: the circuit, full-bleed behind everything on desktop. */}
      <section
        aria-label="Schematic"
        className="relative order-3 mx-3 h-[62vh] min-h-[340px] overflow-hidden rounded-2xl lg:absolute lg:inset-0 lg:m-0 lg:h-auto lg:rounded-none"
        style={{ background: CANVAS_BG }}
      >
        {/* Ambient light: a cool wash from the top, a hint of accent below. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(1100px 600px at 30% -10%, rgb(57 135 229 / 0.10), transparent 60%), radial-gradient(900px 500px at 75% 115%, rgb(194 239 90 / 0.05), transparent 60%)',
          }}
        />
        <div
          className={`absolute inset-0 transition-[bottom] duration-300 ease-[var(--ease-spring)] lg:top-[4.5rem] lg:right-[25rem] lg:left-[5.5rem] ${
            drawerOpen ? 'lg:bottom-[calc(min(40vh,24rem)+1.5rem)]' : 'lg:bottom-4'
          }`}
        >
          <Canvas
            state={state}
            dispatch={dispatch}
            simulation={simulation}
            diagnosis={diagnosis}
            solution={solution}
            hover={hover}
            onHover={setHover}
            flowPeak={flowPeak}
            fitKey={fitKey}
          />
          {isEmpty && (
            <div className="ui-enter pointer-events-none absolute inset-0 grid place-items-center p-6">
              <div className="max-w-sm text-center">
                <p className="text-lg font-semibold tracking-[-0.02em] text-white">A blank breadboard</p>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">
                  Pick a part from the dock, or press <kbd>1</kbd>–<kbd>5</kbd>, then click the grid to place it.{' '}
                  <kbd>W</kbd> wires, <kbd>G</kbd> grounds.
                </p>
              </div>
            </div>
          )}

          {/* Status, bottom left: what the solver is doing. */}
          <div className="glass-sm pointer-events-none absolute bottom-3 left-3 flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-medium text-slate-300">
            <span
              aria-hidden
              className={`size-2 rounded-full ${diagnosis ? 'bg-red-400 shadow-[0_0_10px_rgb(248_113_113)]' : live ? 'live-dot bg-volt-400' : 'bg-slate-600'}`}
            />
            {diagnosis ? 'Can’t solve' : live ? `Live · ${mode === 'dc' ? 'DC' : 'Transient'}` : 'Idle — press Solve'}
            {live && !diagnosis && simulation.solveMs !== undefined && (
              <span className="readout text-slate-500">{simulation.solveMs < 0.1 ? '<0.1' : simulation.solveMs.toFixed(1)} ms</span>
            )}
          </div>
          {/* Voltage legend, bottom right, whenever wires are coloured by voltage. */}
          {voltageRange && voltageRange[1] - voltageRange[0] > 1e-12 && (
            <div className="glass-sm ui-enter pointer-events-none absolute top-3 right-3 flex max-sm:[&>span:last-child]:hidden sm:top-auto sm:bottom-3 items-center gap-2.5 rounded-full px-3 py-1.5 text-[11px] text-slate-400">
              <span className="readout">{formatValue(voltageRange[0], 'V')}</span>
              <span
                aria-hidden
                className="h-1.5 w-24 rounded-full shadow-[0_0_12px_rgb(57_135_229/0.5)]"
                style={{ background: `linear-gradient(90deg, ${VOLTAGE_RAMP.join(', ')})` }}
              />
              <span className="readout">{formatValue(voltageRange[1], 'V')}</span>
              <span className="ml-1 flex items-center gap-1.5">
                <span aria-hidden className="size-1.5 rounded-full bg-amber-300 shadow-[0_0_8px_rgb(252_211_77)]" /> current
              </span>
            </div>
          )}
        </div>
      </section>

      {/* ------------------------------------------------------------------
          Top bar: three islands of glass over the canvas. */}
      <header className="order-1 flex flex-wrap items-center gap-2 px-3 pt-3 max-lg:sticky max-lg:top-0 max-lg:z-30 max-lg:bg-ink-950/70 max-lg:pb-2 max-lg:backdrop-blur-xl lg:pointer-events-none lg:absolute lg:inset-x-0 lg:top-0 lg:z-20 lg:flex-nowrap lg:[&>*]:pointer-events-auto">
        {/* Identity: the product, then the circuit that is open. */}
        <div className="glass materialize flex h-12 min-w-0 items-center gap-3 px-2.5 pr-4">
          <LogoMark />
          <div className="min-w-0 leading-tight">
            <h1 className="text-[15px] font-semibold tracking-[-0.02em] text-white">Schematica</h1>
            <p className="max-w-[14rem] truncate text-[11px] text-slate-400" title={title}>
              {title}
            </p>
          </div>
        </div>

        {/* Editing: history, examples and files. */}
        <div className="glass materialize flex h-12 max-w-full items-center gap-0.5 overflow-x-auto px-1.5 [animation-delay:60ms] lg:overflow-visible">
          <IconButton label="Undo" shortcut="⌘Z" disabled={!canUndo(state)} onClick={() => dispatch({ type: 'undo' })}>
            <path d="M5.5 4 2.5 7l3 3M3 7h7a3.5 3.5 0 0 1 0 7H8" />
          </IconButton>
          <IconButton label="Redo" shortcut="⇧⌘Z" disabled={!canRedo(state)} onClick={() => dispatch({ type: 'redo' })}>
            <path d="M10.5 4l3 3-3 3M13 7H6a3.5 3.5 0 0 0 0 7h2" />
          </IconButton>
          <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-white/10 max-sm:hidden" />
          <select
            aria-label="Load an example circuit"
            value=""
            onChange={(e) => {
              const example = examples.find((x) => x.name === e.target.value)
              if (example) loadExample(example)
            }}
            className="field max-w-40 shrink-0 bg-transparent py-1.5 shadow-none hover:bg-white/[0.06] max-sm:max-w-[7.5rem]"
          >
            <option value="" disabled>
              Examples
            </option>
            {examples.map((x) => (
              <option key={x.name} value={x.name}>
                {x.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => replaceDrawing(emptySchematic, 'Untitled circuit')} className="btn btn-ghost">
            Clear
          </button>
          <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-white/10 max-sm:hidden" />
          <button type="button" onClick={share} className="btn btn-ghost" title="Copy a link to this circuit">
            <Glyph d="M6.5 9.5 9.5 6.5M7 4.5l1-1a2.8 2.8 0 0 1 4 4l-1 1M9 11.5l-1 1a2.8 2.8 0 0 1-4-4l1-1" />
            <span className="max-xl:sr-only">Share</span>
          </button>
          <button type="button" onClick={exportFile} className="btn btn-ghost btn-icon" title="Download this circuit as a file" aria-label="Export">
            <Glyph d="M8 2.5v7.5M5 7l3 3 3-3M3 12.5h10" />
          </button>
          <label className="btn btn-ghost btn-icon cursor-pointer" title="Open a circuit file">
            <Glyph d="M8 10.5V3M5 6l3-3 3 3M3 12.5h10" />
            <input
              type="file"
              accept=".json,application/json"
              aria-label="Import a circuit file"
              className="sr-only"
              onChange={(e) => {
                void importFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </label>
        </div>

        {/* Running: features, analysis and the run button. */}
        <div className="glass materialize flex h-12 items-center gap-1.5 px-1.5 [animation-delay:120ms] lg:ml-auto">
          {backend ? (
            <>
              <button
                type="button"
                onClick={() => setPhotoOpen(true)}
                aria-haspopup="dialog"
                className="btn btn-ghost"
              >
                <Glyph
                  size={15}
                  d="M2 5.5A1.5 1.5 0 0 1 3.5 4h1.3l1-1.5h4.4l1 1.5h1.3A1.5 1.5 0 0 1 14 5.5v6A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5zM10.4 8.3a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0"
                />
                <span className="max-sm:sr-only">From photo</span>
              </button>
              <Popover label="Library" icon={<Glyph d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.5 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />}>
                <LibraryMenu
                  api={api}
                  schematic={state.schematic}
                  netlist={connectivity.netlist}
                  onOpen={replaceDrawing}
                />
              </Popover>
            </>
          ) : (
            <p className="flex items-center gap-2 px-1.5 text-xs text-slate-400">
              <span className="rounded-full bg-volt-400/10 px-2 py-0.5 font-medium text-volt-300 ring-1 ring-volt-400/30 ring-inset">
                Browser demo
              </span>
              <a href={REPO_URL} className="font-medium text-slate-300 underline-offset-2 hover:text-white hover:underline">
                Source
              </a>
            </p>
          )}
          <span aria-hidden className="mx-0.5 h-5 w-px bg-white/10" />
          <Segmented
            label="Analysis"
            options={[
              ['dc', 'DC'],
              ['transient', 'Transient'],
            ]}
            value={mode}
            onChange={switchMode}
          />
          <button
            type="button"
            onClick={() => setLive((l) => !l)}
            aria-pressed={live}
            title={live ? 'Stop solving on every edit' : 'Solve now, then keep solving as you edit'}
            className={`btn h-9 min-w-[5.75rem] ${live ? 'btn-live' : 'btn-primary'}`}
          >
            {live ? (
              <>
                <span aria-hidden className="live-dot size-2 rounded-full bg-volt-400" />
                Live
              </>
            ) : (
              <>
                <svg viewBox="0 0 12 12" width={10} height={10} aria-hidden>
                  <path d="M3 1.8v8.4L10 6z" fill="currentColor" />
                </svg>
                Solve
              </>
            )}
          </button>
        </div>
      </header>

      {/* Notices float at the bottom centre, over everything. */}
      {notice && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <p
            role="status"
            className={`glass-sm ui-enter flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium ${
              notice.tone === 'ok' ? 'text-volt-200' : 'text-red-200'
            }`}
          >
            <span aria-hidden className={`size-1.5 rounded-full ${notice.tone === 'ok' ? 'bg-volt-400' : 'bg-red-400'}`} />
            {notice.text}
          </p>
        </div>
      )}

      {/* ------------------------------------------------------------------
          The tool dock: left edge, vertically centred on desktop. */}
      <div className="order-2 px-3 lg:absolute lg:top-1/2 lg:left-3 lg:z-10 lg:-translate-y-1/2 lg:px-0">
        <ToolDock tool={state.tool} dispatch={dispatch} hasSelection={state.selectedId !== undefined} />
      </div>

      {/* Review list for a circuit recognized from a photo, under the top bar. */}
      {review && (
        <div className="order-2 px-3 lg:absolute lg:top-[4.5rem] lg:left-[5.5rem] lg:z-10 lg:w-[min(36rem,calc(100%-32rem))] lg:px-0">
          <ReviewList
            warnings={review}
            onSelect={(id) => {
              dispatch({ type: 'setTool', tool: 'select' })
              dispatch({ type: 'select', id })
            }}
            onDismiss={() => setReview(undefined)}
          />
        </div>
      )}

      {/* ------------------------------------------------------------------
          The waveform drawer: rises from the bottom edge in transient mode. */}
      {drawerOpen && (
        <section
          aria-label="Waveforms"
          className="glass drawer-enter order-4 mx-3 space-y-4 overflow-y-auto p-4 lg:absolute lg:right-[25rem] lg:bottom-3 lg:left-[5.5rem] lg:z-10 lg:mx-0 lg:h-[min(40vh,24rem)]"
        >
          {voltageSeries.length === 0 && currentSeries.length === 0 && (
            <p className="text-sm text-slate-400">Choose node voltages or branch currents to plot.</p>
          )}
          {voltageSeries.length > 0 && (
            <WaveformChart title="Voltage" unit="V" time={transient.time} series={voltageSeries} cursor={cursor} onCursor={setCursor} />
          )}
          {currentSeries.length > 0 && (
            <WaveformChart title="Current" unit="A" time={transient.time} series={currentSeries} cursor={cursor} onCursor={setCursor} />
          )}
        </section>
      )}

      {/* ------------------------------------------------------------------
          The inspector sheet: the right edge, full height under the top bar. */}
      <aside className="glass materialize order-5 mx-3 flex flex-col [animation-delay:180ms] lg:absolute lg:top-[4.5rem] lg:right-3 lg:bottom-3 lg:z-10 lg:mx-0 lg:w-[23.5rem] lg:overflow-y-auto">
        <div className="p-4 pb-5">
          <Inspector
            schematic={state.schematic}
            selectedId={state.selectedId}
            dispatch={dispatch}
            connectivity={simulation.connectivity}
            solution={solution}
          />
        </div>
        <div className="mx-4 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />
        <div className="p-4">
          {mode === 'dc' ? (
            <div className="space-y-4">
              <Segmented kind="tabs" label="Sidebar" options={PANELS} value={panel} onChange={setPanel} className="w-full" />
              {panel === 'results' && (
                <Results live={live} simulation={simulation} diagnosis={diagnosis} onHover={setHover} />
              )}
              {panel !== 'results' && !backend && (
                <NeedsBackend feature={panel === 'explain' ? 'Step-by-step explanations' : 'Checking your answers'} />
              )}
              {panel === 'explain' && backend && <ExplainPanel key={netlistKey} api={api} netlist={connectivity.netlist} />}
              {panel === 'check' && backend && (
                <CheckPanel key={netlistKey} api={api} netlist={connectivity.netlist} nodes={nodes} partIds={partIds} />
              )}
            </div>
          ) : (
            <TransientPanel
              live={live}
              settings={settings}
              onSettings={setSettings}
              onSuggest={() => setSettings(suggestSettings(state.schematic))}
              result={simulation.transient}
              solveMs={simulation.solveMs}
              diagnosis={diagnosis}
              nodes={nodes}
              partIds={partIds}
              selected={signals}
              onToggle={toggle}
              sample={sample}
              onResetCursor={cursor === undefined ? undefined : () => setCursor(undefined)}
            />
          )}
        </div>
      </aside>

      {/* ------------------------------------------------------------------
          Photo import: a modal sheet over the dimmed canvas. */}
      {photoOpen && (
        <div className="fixed inset-0 z-40 grid place-items-center p-4">
          <button
            type="button"
            aria-label="Close"
            tabIndex={-1}
            onClick={() => setPhotoOpen(false)}
            className="scrim-enter absolute inset-0 cursor-default bg-ink-950/60 backdrop-blur-[3px]"
          />
          <div className="sheet-enter relative max-h-[calc(100dvh-2rem)] w-[min(46rem,100%)] overflow-y-auto">
            <PhotoImport
              api={api}
              onClose={() => setPhotoOpen(false)}
              onLoad={(schematic, warnings) => {
                replaceDrawing(schematic, 'From a photo')
                switchMode('dc')
                setReview(warnings)
                setPhotoOpen(false)
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
}

function extent(values: number[]): [number, number] | undefined {
  return values.length === 0 ? undefined : [Math.min(...values), Math.max(...values)]
}

/** A 16-unit line icon. */
function Glyph({ d, size = 14 }: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}

function IconButton({
  label,
  shortcut,
  disabled,
  onClick,
  children,
}: {
  label: string
  shortcut: string
  disabled: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button type="button" aria-label={label} title={`${label} (${shortcut})`} disabled={disabled} onClick={onClick} className="btn btn-ghost btn-icon">
      <svg viewBox="0 0 16 16" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  )
}

function NeedsBackend({ feature }: { feature: string }) {
  return (
    <div className="well ui-enter space-y-2 p-3.5 text-sm text-slate-400">
      <p>
        <b className="font-medium text-slate-100">{feature}</b> come from the Schematica server, which this browser-only
        demo doesn’t include. Everything else (drawing, solving and the plots) works here.
      </p>
      <p>
        To try it, run the app locally:{' '}
        <a href={`${REPO_URL}#running-it`} className="font-medium text-volt-300 underline-offset-2 hover:underline">
          setup instructions
        </a>
        .
      </p>
    </div>
  )
}

/** A resistor trace on a dark tile, lit in the accent: the product in one glyph. */
export function LogoMark({ size = 34, animate = false }: { size?: number; animate?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden className="shrink-0">
      <defs>
        <linearGradient id="logo-tile" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1f2a3d" />
          <stop offset="1" stopColor="#0b111d" />
        </linearGradient>
        <filter id="logo-glow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="1.4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#logo-tile)" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="none" stroke="white" strokeOpacity="0.12" />
      <path
        d="M4 16h5l2-5 3 10 3-10 3 10 2-5h6"
        fill="none"
        stroke="#c2ef5a"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        filter="url(#logo-glow)"
        className={animate ? 'trace-draw' : undefined}
      />
    </svg>
  )
}
