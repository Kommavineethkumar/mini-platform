// Play: a script, its result and the variables it left behind. Always mounted (the App only hides it), so the text, the result
// and the Coach's progress survive a visit to another surface.
import { useEffect, useRef, useState } from "preact/hooks";
import { MenuItem, Skeleton, Spinner, Toolbar, ToolbarButton } from "@mini/kit";
import { ADD_VIEW_SNIPPET, FIRST_SCRIPT } from "../core/samples";
import type { Outcome } from "../core/session";
import type { SurfaceProps } from "../services";
import { namedValues } from "./BasicViews";
import { Coach } from "./Coach";
import { Debugger } from "./Debugger";
import { Editor, type RunMode } from "./Editor";
import { MenuButton } from "./MenuButton";
import { ResultStrip } from "./ResultStrip";
import type { SurfaceId } from "./surfaces";
import { ViewHost } from "./ViewHost";

type Result =
  | { state: "idle" | "running" | "stopped" }
  | { state: "done"; outcome: Outcome; source: string; full: boolean };

interface Props extends SurfaceProps {
  /** Text sent by "Open in Play". */
  incoming: { text: string } | null;
  announce(text: string): void;
  onOpenSurface(s: SurfaceId): void;
}

export function Playground({ services, inspect, incoming, announce, onOpenSurface }: Props) {
  const { session, store } = services;
  const [source, setSource] = useState<string | null>(null); // null: saved text not read yet
  const [result, setResult] = useState<Result>({ state: "idle" });
  const [ran, setRan] = useState(0);
  const signal = useRef<{ aborted: boolean } | null>(null);
  const running = result.state === "running";

  useEffect(() => { store.get<string>("play:source").then((saved) => setSource((now) => now ?? saved ?? FIRST_SCRIPT)); }, [store]);
  useEffect(() => { if (incoming) setSource(incoming.text); }, [incoming]);
  useEffect(() => {
    if (source === null) return;
    const t = setTimeout(() => void store.set("play:source", source), 300);
    return () => clearTimeout(t);
  }, [source, store]);

  async function run(mode: RunMode) {
    if (source === null || signal.current) return;
    const ctl = { aborted: false };
    signal.current = ctl;
    setResult({ state: "running" });
    const outcome = await session.run(source, { signal: ctl, origin: "play" });
    signal.current = null;
    if (ctl.aborted) return setResult({ state: "stopped" });
    setResult({ state: "done", outcome, source, full: mode === "print" });
    if (!outcome.result.ok) return;
    setRan((n) => n + 1);
    // A script that calls inspect() asked for it; "Run and inspect" opens the last inspected value, else the final one.
    const last = outcome.inspected.length - 1;
    if (mode === "inspect" || last >= 0) inspect(last >= 0 ? outcome.inspected[last] : outcome.result.value);
  }

  const failed = result.state === "done" && !result.outcome.result.ok ? result.outcome.result.error : undefined;
  const vars = session.variables();
  const varCount = Object.keys(vars).length;
  return (
    <section class="mo-play" aria-label="Play">
      <Toolbar roving={false} role="group" label="Script actions" class="mo-toolbar">
        <ToolbarButton kind="primary" icon="play" disabled={running} onClick={() => run("run")}>Run</ToolbarButton>
        <ToolbarButton kind="plain" icon="eye" disabled={running} title="Open the result as an object you can explore" onClick={() => run("inspect")}>Run and inspect</ToolbarButton>
        {running && <ToolbarButton kind="plain" icon="stop" onClick={() => { if (signal.current) signal.current.aborted = true; }}>Stop</ToolbarButton>}
        <MenuButton iconOnly icon="more" label="More">
          {(close) => (
            <>
              <MenuItem shortcut="Mod+P" disabled={running} onClick={() => { close(); void run("print"); }}>Run and print</MenuItem>
              {result.state !== "idle" && !running && <MenuItem icon="x" onClick={() => { close(); setResult({ state: "idle" }); }}>Clear result</MenuItem>}
            </>
          )}
        </MenuButton>
      </Toolbar>
      <Coach services={services} ran={ran} running={running}
        onAddView={() => setSource((s) => (s === null ? s : `${s.trimEnd()}\n\n${ADD_VIEW_SNIPPET}`))}
        onLoadSample={async () => { await services.loadSample(); onOpenSurface("notebook"); }} />
      {source === null ? <Skeleton height={200} /> : <Editor value={source} onChange={setSource} onRun={run}
        errorLine={failed && result.state === "done" && result.source === source ? failed.line : undefined} />}
      {result.state === "running" && <p role="status" class="mo-note"><Spinner /> Running…</p>}
      {result.state === "stopped" && <p role="status" class="mo-note">Stopped.</p>}
      {result.state === "done" && (failed
        ? <Debugger error={failed} source={result.source} onInspect={inspect}
            onCopy={async (text) => announce((await services.copy(text)) ? "Copied." : "Could not copy.")} />
        : result.outcome.result.ok && <ResultStrip outcome={result.outcome} value={result.outcome.result.value} full={result.full} onInspect={inspect} />)}
      <details class="mo-vars">
        <summary>{varCount ? `Variables (${varCount})` : "Variables"}</summary>
        {varCount ? <ViewHost spec={namedValues(vars)} onInspect={inspect} /> : <p class="mo-note">Variables you declare appear here.</p>}
      </details>
    </section>
  );
}
