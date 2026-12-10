import { useEffect, useState } from 'react'
import App, { LogoMark } from './App.tsx'
import { type Solver, loadSolver } from './solver'

/** Loads the WebAssembly solver once, then renders the editor. */
export default function Root() {
  const [solver, setSolver] = useState<Solver>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    loadSolver().then(setSolver, (e: unknown) => setError(String(e)))
  }, [])

  if (error || !solver) {
    return (
      <div className="grid min-h-dvh place-items-center p-8">
        <div className="flex flex-col items-center gap-4 text-center">
          <LogoMark size={56} animate={!error} />
          {error ? (
            <p className="max-w-md text-sm text-red-300">Could not load the solver: {error}</p>
          ) : (
            <p className="text-sm text-slate-400">Warming up the solver…</p>
          )}
        </div>
      </div>
    )
  }
  // The static website build sets VITE_STATIC=1: no server behind it.
  return <App solver={solver} backend={import.meta.env.VITE_STATIC !== '1'} />
}
