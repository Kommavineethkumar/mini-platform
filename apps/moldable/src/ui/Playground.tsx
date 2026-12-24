// Play: a script, its result and the variables it left behind. Always mounted (the App only hides it), so the text, the result
// and the Coach's progress survive a visit to another surface.
import { useEffect, useRef, useState } from "preact/hooks";
import { ErrorNote, MenuItem, MenuSep, Skeleton, Spinner, Toolbar, ToolbarButton, formatShortcut } from "@mini/kit";
import { DATA_ACCEPT, DATA_MAX_BYTES, readData } from "../core/dataFile";
import { earlier, pageFromScript, readHistory, remember, scriptTitle } from "../core/playHistory";
import { ADD_VIEW_SNIPPET, FIRST_SCRIPT } from "../core/samples";
import type { Outcome } from "../core/session";
import { listPages, savePage } from "../pages";
import type { SurfaceProps } from "../services";
import { namedValues } from "./BasicViews";
import { Coach } from "./Coach";
import { Debugger } from "./Debugger";
import { Editor, type RunMode } from "./Editor";
import { MenuButton } from "./MenuButton";
import { requestNav } from "./nav";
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
  const [history, setHistory] = useState<string[]>([]);
  const signal = useRef<{ aborted: boolean } | null>(null);
  const running = result.state === "running";

  useEffect(() => { store.get<string>("play:source").then((saved) => setSource((now) => now ?? saved ?? FIRST_SCRIPT)); }, [store]);
  useEffect(() => { if (incoming) setSource(incoming.text); }, [incoming]);
  useEffect(() => {
    if (source === null) return;
    const t = setTimeout(() => void store.set("play:source", source), 300);
    return () => clearTimeout(t);
  }, [source, store]);

  useEffect(() => { void store.get("play:history").then((saved) => setHistory((now) => (now.length ? now : readHistory(saved)))); }, [store]);
  const keep = (script: string) => { if (!script.trim()) return; const next = remember(history, script); setHistory(next); void store.set("play:history", next); };
  // The script it replaces joins the list, run or not, so going back to it is one press too.
  const bringBack = (script: string) => { if (source !== null) keep(source); setSource(script); setResult({ state: "idle" }); };
  const saveAsPage = async () => {
    if (!source?.trim()) return;
    const page = pageFromScript(await listPages(store), source);
    try { await savePage(store, page); } catch { return announce("Could not save the page. Try again."); }
    requestNav({ surface: "notebook", pageId: page.id });
    onOpenSurface("notebook");
  };

  // A data file, chosen or dropped: it opens in the inspector and is a variable for the scripts from then on.
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [data, setData] = useState<{ said?: string; error?: string }>({});
  const openData = async (file: File | null | undefined) => {
    if (!file) return;
    if (file.size > DATA_MAX_BYTES) return setData({ error: `${file.name} is too big. Play opens files up to ${DATA_MAX_BYTES / 1024 / 1024} MB.` });
    try {
      const value = readData(file.name, await file.text());
      const name = session.addData(file.name, value);
      setData({ said: `${file.name} is open. Scripts can use it as ${name}.` });
      inspect(value, name);
    } catch (e) { setData({ error: `Couldn't open ${file.name}. ${e instanceof Error ? e.message : ""}`.trim() }); }
  };
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");

  async function run(mode: RunMode) {
    if (source === null || signal.current) return;
    keep(source);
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
    <section class="mo-play" aria-label="Play" data-drop={over ? "" : undefined}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver(false); }}
      onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setOver(false); void openData(e.dataTransfer?.files[0]); }}>
      <input ref={picker} type="file" accept={DATA_ACCEPT} hidden aria-hidden="true" tabIndex={-1} data-data-file
        onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; void openData(f); }} />
      <Toolbar roving={false} role="group" label="Script actions" class="mo-toolbar">
        <ToolbarButton kind="primary" icon="play" disabled={running} onClick={() => run("run")}>Run</ToolbarButton>
        <ToolbarButton kind="plain" icon="eye" disabled={running} title="Open the result as an object you can explore" onClick={() => run("inspect")}>Run and inspect</ToolbarButton>
        {running && <ToolbarButton kind="plain" icon="stop" onClick={() => { if (signal.current) signal.current.aborted = true; }}>Stop</ToolbarButton>}
        <MenuButton iconOnly icon="more" label="More" width={280}>
          {(close) => (
            <>
              <MenuItem shortcut={formatShortcut("Mod+P")} disabled={running} onClick={() => { close(); void run("print"); }}>Run and print</MenuItem>
              {result.state !== "idle" && !running && <MenuItem icon="x" onClick={() => { close(); setResult({ state: "idle" }); }}>Clear result</MenuItem>}
              <MenuItem icon="upload" onClick={() => { close(); picker.current?.click(); }}>Open a data file…</MenuItem>
              <MenuItem icon="book" disabled={!source?.trim()} onClick={() => { close(); void saveAsPage(); }}>Save as a notebook page</MenuItem>
              {source !== null && earlier(history, source).length > 0 && <>
                <MenuSep />
                <div class="mo-menu-head">Earlier scripts</div>
                {earlier(history, source).map((script) => <MenuItem key={script} icon="history" onClick={() => { close(); bringBack(script); }}>{scriptTitle(script)}</MenuItem>)}
              </>}
            </>
          )}
        </MenuButton>
      </Toolbar>
      {data.error && <ErrorNote error={data.error} />}
      {data.said && <p role="status" class="mo-note">{data.said}</p>}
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
        : result.outcome.result.ok && <ResultStrip outcome={result.outcome} value={result.outcome.result.value} full={result.full} session={session} onInspect={inspect} />)}
      <details class="mo-vars">
        <summary>{varCount ? `Variables (${varCount})` : "Variables"}</summary>
        {varCount ? <ViewHost spec={namedValues(vars)} onInspect={inspect} /> : <p class="mo-note">Variables you declare appear here. Drop a CSV or JSON file on Play to look at it.</p>}
      </details>
    </section>
  );
}
