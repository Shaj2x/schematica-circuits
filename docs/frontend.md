# Frontend design

The frontend (`/frontend`) is a React + TypeScript app where users draw a DC
circuit on a grid, solve it with the Rust solver compiled to WebAssembly, and
read voltages and currents by hovering.

## Data flow

```
 pointer / keyboard
        │
        ▼
  editorReducer ──► Schematic ──buildNetlist──► Netlist ──solver.solve──► SolveResult
 (schematic/editor)   (geometry)  (schematic/netlist)  (contract)   (WASM)        │
                                       │                                         │
                                       └── nodeOfPoint, nodeOfWire ──────────────┤
                                                                                 ▼
                                                    Canvas hover readouts, Results tables
```

Each arrow is a pure function except the solve call, which is deterministic
too. React only holds the state and renders it.

| Module | Responsibility | Tested by |
|--------|----------------|-----------|
| `schematic/model.ts` | Document types: parts, wires, grounds on an integer grid | — |
| `schematic/editor.ts` | Every edit as a reducer action | `editor.test.ts` |
| `schematic/netlist.ts` | Geometry → nodes → netlist | `netlist.test.ts` |
| `solver/` | Typed wrapper around the WASM module | `wasm.test.ts` |
| `units.ts` | Engineering notation (4.7k ↔ 4700) | `units.test.ts` |
| `editor/` | React components: canvas, toolbar, inspector, results | `App.test.tsx` |

## Key decisions

### The schematic is not the netlist

The editor stores *geometry*: a resistor from (3, 4) to (5, 4), a wire from
(5, 4) to (5, 8). Nodes are *derived* from that geometry on every change. The
alternative, having the user's actions edit a netlist directly, would mean
keeping node membership in sync through every move, delete and rewire, which
is a classic source of bugs. Deriving it makes the netlist always consistent
with what is drawn. This is also exactly the problem the Phase 5 CV pipeline
solves (photo geometry → netlist), so the same idea appears twice.

**Connection rules** (`netlist.ts`): wires join their endpoints; a wire joins
any terminal or wire end lying in its interior (a T-junction); wires that only
cross do not connect; all ground symbols are one node. Union-find over
connection points implements this, the same structure the Rust solver uses for
its floating-node check. Points with three or more connections get a junction
dot, and points with only one get a hollow circle, so a missing connection is
visible before solving.

### All editing logic is a pure reducer

Placing, wiring, rotating, flipping, editing values and deleting are actions on
`editorReducer`. They are tested as plain function calls ("with the wire tool,
click (0,0), then (4,0), then Escape") without rendering anything. The canvas
only converts pointer positions to grid points and dispatches actions.

### Solve synchronously on every change

A WASM solve of an editor-sized circuit, including the JSON round trip, takes
about 0.02 ms once warmed up, and deriving the netlist from the drawing about
the same (measured on the six-resistor Wheatstone example in Node). That is
hundreds of times below one 16 ms frame. So
the app re-solves inside a `useMemo` on every edit and every slider tick, with
no debouncing and no Web Worker. Both would add complexity for no visible
benefit at this size. The measured time is shown in the results panel, so the
claim stays checkable. A 1000-step transient run takes about 2 ms, mostly
JSON across the WASM boundary (see `docs/solver.md`). If runs get slow, typed
arrays instead of JSON come first, then a Web Worker.

### The solver is injected, not imported

`App` receives a `Solver` as a prop. In the browser `Root` loads the WASM
module over the network; in tests `testSolver()` instantiates it from the
`.wasm` file on disk. Components never deal with async loading, and the
UI tests run the *real* solver rather than a mock.

### JSON strings across the WASM boundary

`solve(json) -> json`, with errors returned in an `{ ok, solution | error }`
envelope rather than thrown. The netlist is already a JSON contract, so this
adds no new format and no dependency (such as `serde-wasm-bindgen`). TypeScript
gets a discriminated union instead of try/catch, and the envelope can be
returned unchanged by the backend later.

### Hand-written TypeScript types, checked against Rust

`solver/types.ts` mirrors the Rust types by hand. Drift is caught by
`wasm.test.ts`, which runs every Rust fixture and one netlist per error kind
through the real WASM build; the error cases are a `Record<SolverErrorKind, …>`
so a new kind without a test fails type checking. Code generation (`ts-rs`,
`tsify`) is the upgrade path if the contract grows.

### Structured errors become highlights

Solver errors carry the offending node names or component id. `diagnose.ts`
turns them into a plain-English message plus the parts and nodes to draw in
red. For example, two voltage sources in parallel highlight the one that
closes the loop.

### Logarithmic value slider

Component values span decades (10 Ω to 1 MΩ). The slider covers 0.1× to 10×
of the value it was centred on and re-centres when released, so it can travel
any distance in a few drags while staying precise near the current value.

## Build

`npm run build:wasm` runs wasm-pack on `../solver-wasm` and writes the
package to `src/solver/pkg/` (generated, not committed). `dev` and `build` run
it first. wasm-pack's optimizer, `wasm-opt`, comes from the pinned `binaryen`
npm package, because older system releases miscompile wasm-bindgen's externref
table. A test caught this as a `Table.grow` failure on load.

Production bundle: about 91 KB gzipped WASM and 93 KB gzipped JS (including d3-scale and d3-shape).

## Transient mode

The DC/Transient switch chooses the analysis. In transient mode:

- **Settings** start from `suggestSettings`: about five of the circuit's
  slowest time constants, estimated cheaply from component values (RC with the
  largest R, L/R with the smallest, the LC period 2π√(LC)) and rounded up to
  1, 2 or 5 × 10ⁿ. Exact time constants would need Thevenin resistances, which
  is itself an analysis; this only picks a starting point the user can change.
  Examples carry their own settings.
- **Plots** (`WaveformChart`) use `d3-scale` for scales and ticks and
  `d3-shape` for line paths, with React rendering the SVG. That is about 15 KB
  gzipped, and it gives full control over the crosshair and labels, which a
  chart component library would hide.
- **One axis per chart.** Voltages and currents get separate charts instead of
  a dual-axis chart, so each line is read against the scale it belongs to.
- **Colors** come from a categorical palette validated for color-vision
  deficiency (adjacent ΔE ≥ 9). Each selected signal keeps its color slot
  until it is turned off, so turning one signal off never repaints the others.
  Each chart is capped at four lines, and every line also gets a direct text
  label, because two slots are below 3:1 contrast on white.
- **Long runs are decimated** to about 1500 points per line for drawing,
  keeping each bucket's minimum and maximum. Taking every k-th sample could
  skip exactly the overshoot a student is looking for.
- **One time cursor** is shared by both charts, the values table and the
  canvas. Hover or use the arrow keys on a chart to move it; it stays put when
  the pointer leaves, so you can then hover the circuit to read every part at
  that instant.

## Backend features

The DC sidebar has three tabs: **Results** (computed in the browser),
**Explain** and **Check my work** (both from the backend), plus Save and Open
in the header.

- **One API client, passed in.** `api.ts` is a typed client for the backend,
  and `App` receives it as a prop just like the solver, so UI tests use a
  fake and never need a server. Errors come back as `ApiError`, carrying the
  structured solver error when there is one, and an unreachable server gets a
  plain "is the backend running?" message.
- **Same-origin in development.** Vite proxies `/api` to the backend on port
  8000, so there is no CORS setup.
- **Panels belong to a circuit.** Explain and Check are keyed by the
  netlist, so editing the circuit clears an explanation that no longer
  matches it.
- **Unverified numbers are shown, not hidden.** When the backend's grounding
  check flags a value in an explanation, the panel lists it above the steps.
- **Saved circuits keep their drawing.** Saving stores the editor geometry
  alongside the netlist, so a circuit reopens exactly as drawn.

## From a photo

**From photo** opens a panel that uploads the image to `/api/recognize` and
draws every detection over it: blue for parts, amber below 0.5 confidence,
red for symbols the solver cannot simulate. The current drawing is not
touched until the user presses **Load into editor**. After loading, a review
list keeps the pipeline's warnings, and each part id in it is a button that
selects that part in the inspector, so fixing a wrong value or a backwards
source takes two clicks. The design of the pipeline is in
[vision.md](vision.md).

The canvas grows to fit what is drawn (`canvasSize`), because a recognized
circuit can be wider than the default 20 × 12 grid.

## Visual design and motion

The look is an instrument at night. On a large screen the circuit is the
whole page, like a scope display, and every control floats over it on
glass: a top bar in three islands (identity, editing, running), a tool dock
on the left, an inspector sheet on the right, and a waveform drawer that
rises from the bottom in transient mode. The canvas is inset by the same
amounts, so the circuit centres in the space the panels leave free. On a
phone the same pieces stack in reading order and nothing scrolls sideways.

Tokens live in `src/index.css`: surface inks (`ink-950` to `ink-600`), the
accent (`volt`, an electric lime), glass and raised depths, and three
curves (ease-out, ease-in-out, and a critically damped spring
approximation). Shared component classes (`.glass`, `.well`, `.btn` and
variants, `.field`, `.slider`, `.check`, `.readout`, `kbd`) sit in
Tailwind's `components` layer, so utilities on an element still win. The
type is Geist and Geist Mono, self-hosted through Fontsource (no font
requests to a third party); numbers that update live use tabular figures.

**One accent, kept apart from the data.** Lime marks what you act on: Solve,
the active tool, the selection, focus rings. It was chosen to sit clear of
every data colour (the blue voltage ramp, amber current, the four chart
series), so chrome never reads as data.

**Colour carries data, and is validated.** Waveform series use the dark
steps of the dataviz reference palette, validated as a set against the
chart surface (adjacent CVD ΔE ≥ 8.4, every series ≥ 3:1 contrast), and
every line is also labelled directly. Wires are coloured by node voltage on
a one-hue blue ramp (ordinal-validated: monotone lightness, darkest step
5.2:1 against the canvas), with a legend whenever it is on. Solved wires
also carry a faint halo in their colour, so a solved circuit reads as lit
traces. The results tables repeat the same encodings as small magnitude
bars: voltages in the ramp, currents in the spark colour.

**Glass that stays legible.** Surfaces blur what is behind them, heavier for
bigger ones. A backdrop blur cannot see past an ancestor that also blurs, so
popovers inside the top bar get a solid backing under their glass.
`prefers-reduced-transparency` makes every surface solid.

**The canvas frames the circuit.** Opening a circuit fits and centres the
view on it (`fitView`); while editing the view only grows (`growView`), so
nothing shifts under the pointer. The grid fades towards its edges (an SVG
radial mask), so it dissolves into the page instead of ending at a line.

Motion is used only where it has a job:

| What | Purpose | How |
|------|---------|-----|
| Current flow | Explanation: where current goes, and how much | Sparks (a bright core over a soft halo) march along each wire segment in the direction of conventional current, at a speed ∝ √(I / I_peak). Segment currents come from `wireCurrents` (KCL on a spanning tree of each wire island). Linear, constant motion. In transient mode the peak is over the whole run, so sparks slow as a capacitor charges |
| First load | Orientation | Each glass surface materializes (scale, blur and fade together), 60 ms after the last |
| Button press | Feedback | `scale(0.96)`, 160 ms, strong ease-out, on `:active` |
| Active tool | State indication | A lit plate slides to the tool, 220 ms, no overshoot; it starts from wherever it is, so a run of key presses just redirects it |
| DC/Transient, sidebar tabs | State indication | `Segmented`: a clipped copy slides between segments (`clip-path`, 280 ms) |
| Library popover | Spatial continuity | Grows out of the button that opened it (`transform-origin`), 220 ms |
| Photo import | Focus | A modal sheet rises over a dimmed, blurred canvas |
| Waveform drawer | Spatial continuity | Rises from the bottom edge it lives on; the canvas inset follows it |
| Live indicator | Status | One slow pulse ring while the solver is running |
| Slider value | Feedback | The value flashes the accent as it changes, then settles |
| Panels, answers, errors | Preventing a jarring change | `@starting-style`: fade and rise 6 px |
| Explanation steps | Continuity for a list the user asked for | 40 ms stagger, capped at 200 ms |
| Dock labels | Feedback | CSS tooltip after a 350 ms hover delay, so sweeping across the dock doesn't flash labels |
| Selection | State indication | A lime glow (`drop-shadow`) on the selected element |
| Photo recognition | Status, then delight on a rare event | A scan beam while waiting; detections appear one by one |

**Deliberately not animated:** part placement and dragging (the part tracks
the pointer 1:1, snapping to the grid). Values in the tables don't animate
either, because they are being read; only their bars ease to new lengths.

Every animation uses `transform`, `opacity`, `filter`, `clip-path` or
`stroke-dashoffset`. Under `prefers-reduced-motion: reduce` the sparks are
hidden (the hover arrows still show direction), movement is dropped and
fades are kept.

## Editing

- **Undo/redo** keeps whole schematics (structurally shared, 200 steps).
  Edits of one gesture undo as one step: every tick of a value slider, every
  grid step of one drag.
- **Moving.** Drag a part, wire or ground, or nudge the selection with the
  arrow keys. Wires ending on a moved part's terminals stretch to follow it.
- **Sharing.** *Share* puts the whole circuit in the URL fragment
  (`#c=<base64url JSON>`) and copies the link. It works on the static site
  with no server, and fragments never reach server logs. *Export* and
  *Import* use the same JSON as files. Both are validated field by field and
  rebuilt from the checked fields only, because a link can come from anyone.

## Known limitations

- Hover readouts need a pointer. The results tables list every value for
  keyboard and touch users, and the charts' time cursor moves with the arrow
  keys.
- Sources are constant, so a transient run is a step response from the
  initial conditions. Pulse and sine sources are the natural next addition.
- No zoom or pan yet: the view fits the circuit and grows as you draw.
