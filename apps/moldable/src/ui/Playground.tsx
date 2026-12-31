// Play: a script, its result and the variables it left behind. Always mounted (the App only hides it), so the text, the result
// and the Coach's progress survive a visit to another surface.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, ErrorNote, MenuItem, Skeleton, Spinner, Toolbar, ToolbarButton, formatShortcut } from "@mini/kit";
import { whenBack } from "@mini/kit/src/whenBack";
import type { SheetText } from "@mini/bring/sheet";
import { exportFromScript, MOLDABLE_EXPORT_LABEL } from "../core/builderExport";
import { DATA_ACCEPT, DATA_MAX_BYTES, isWorkbook, openedLine, parseCsv, pastedTable, readData, textOf } from "../core/dataFile";
import { didYouMean, withWord } from "../core/didYouMean";
import { missing, missingSaid, type OpenTable, readTables, withTable } from "../core/openTables";
import { earlier, pageFromScript, readHistory, remember } from "../core/playHistory";
import { EXAMPLE_VIEW, FIRST_SCRIPT } from "../core/samples";
import type { Outcome } from "../core/session";
import { listPages, savePage } from "../pages";
import type { SurfaceProps } from "../services";
import { changer } from "../store";
import { namedValues } from "./BasicViews";
import { Coach } from "./Coach";
import { Debugger } from "./Debugger";
import { EarlierScripts } from "./EarlierScripts";
import { Editor, type RunMode } from "./Editor";
import { ExportDialog } from "./ExportDialog";
import { useFocusAfter } from "./hooks";
import { MenuButton } from "./MenuButton";
import { ResultStrip } from "./ResultStrip";
import { Room, useResultRoom } from "./Room";
import { requestNav, useNav } from "./nav";
import type { SurfaceId } from "./surfaces";
import { ViewHost } from "./ViewHost";

type Result =
  | { state: "idle" | "running" | "stopped" }
  | { state: "done"; outcome: Outcome; source: string; full: boolean };

interface Props extends SurfaceProps {
  /** Play is the section on screen (this stays mounted under the others). */
  active?: boolean;
  /** Text sent by "Open in Play". */
  incoming: { text: string } | null;
  announce(text: string): void;
  onOpenSurface(s: SurfaceId): void;
}

export function Playground({ services, inspect, active = true, incoming, announce, onOpenSurface }: Props) {
  const { session, store, openPages, onStored } = services;
  const [source, setSource] = useState<string | null>(null); // null: saved text not read yet
  const [result, setResult] = useState<Result>({ state: "idle" });
  const [history, setHistory] = useState<string[]>([]);
  const [chosen, setChosen] = useState(false); // the person edited or ran it in this view
  const text = useRef<string | null>(null); text.current = source;
  const saved = useRef<string>(); // as storage has it, as far as this view knows
  const signal = useRef<{ aborted: boolean } | null>(null);
  const running = result.state === "running";
  const [exampleLeads, setExampleLeads] = useState(false);
  const [ranOwn, setRanOwn] = useState(false);

  // Mini gave no answer: nothing is put in the script's place, and it is read again until it is there.
  useEffect(() => {
    let gone = false, stop: (() => void) | undefined;
    const read = () => store.get<string>("play:source").then((kept) => { saved.current ??= kept; setSource((now) => now ?? kept ?? FIRST_SCRIPT); });
    read().catch(() => { if (!gone) stop = whenBack(read, () => stop?.()); });
    return () => { gone = true; stop?.(); };
  }, [store]);
  const edit = (next: string) => { setChosen(true); setSource(next); };
  // The script it takes the place of joins the earlier ones, like one that another script is brought back over.
  useEffect(() => { if (incoming) { keepMine(); edit(incoming.text); } }, [incoming]);
  // The script is one for all views: what another view wrote comes in here, unless something typed here is still to be saved.
  useEffect(() => onStored?.((key) => {
    if (key && key !== "play:source") return;
    void store.get<string>("play:source").then((kept) => {
      if (typeof kept !== "string" || text.current !== saved.current) return;
      saved.current = kept;
      setSource(kept);
    }).catch(() => { /* read again at the next change */ });
  }), [store]);
  useEffect(() => {
    if (source === null) return;
    const t = setTimeout(() => trySave(source), 300);
    return () => clearTimeout(t);
  }, [source, store]);
  // Its row in Mini's sidebar: there while Play is on screen with a script the person works on.
  useNav("play", () => setChosen(true));
  useEffect(() => openPages?.attach("play", {
    flush: async () => { try { if (text.current !== null) await save(text.current); return true; } catch { return false; } },
    close: () => setChosen(false),
  }), []);
  useEffect(() => { openPages?.showScript(active ? source : null, chosen); }, [active, source, chosen]);

  async function save(now: string) {
    if (now === saved.current) return;
    await store.set("play:source", now);
    saved.current = now;
  }
  const [unsaved, setUnsaved] = useState(false);
  const trySave = (now: string) => void save(now).then(() => setUnsaved(false), () => setUnsaved(true));

  useEffect(() => { void store.get("play:history").then((saved) => setHistory((now) => (now.length ? now : readHistory(saved)))).catch(() => { /* the list is read again with the next script that runs */ }); }, [store]);
  const changeHistory = useMemo(() => changer(store, "play:history", readHistory), [store]);
  const scripts = useRef(history); scripts.current = history;
  const keep = (script: string) => { if (!script.trim()) return; const next = remember(scripts.current, script); scripts.current = next; setHistory(next); void changeHistory((now) => remember(now, script)).then(setHistory, () => { /* it is in the list of this window */ }); };
  // The script it replaces joins the list, run or not, so going back to it is one press too.
  const keepMine = () => { const mine = text.current; if (mine !== null && mine !== FIRST_SCRIPT) keep(mine); };
  const bringBack = (script: string) => { keepMine(); edit(script); setResult({ state: "idle" }); };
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
  const [data, setData] = useState<{ said?: string; name?: string; error?: string; asText?: () => void }>({});
  const pasted = useRef(0), root = useRef<HTMLElement>(null), toScript = useFocusAfter();
  const tables = useRef<OpenTable[]>([]);
  useEffect(() => { void store.get("play:tables").then((was) => { tables.current = readTables([...tables.current, ...readTables(was).filter((t) => !tables.current.some((x) => x.name === t.name))]); }).catch(() => { /* Play then says only that the name is not defined */ }); }, [store]);
  const opened = (name: string, file: string) => { tables.current = withTable(tables.current, { name, file }); void store.set("play:tables", tables.current).catch(() => { /* as above */ }); };
  const openData = async (file: File | null | undefined) => {
    if (!file) return;
    if (file.size > DATA_MAX_BYTES) return setData({ error: `${file.name} is too big. Play opens files up to ${DATA_MAX_BYTES / 1024 / 1024} MB.` });
    try {
      let value: unknown, book: SheetText | null = null;
      if (isWorkbook(file.name)) {
        // The reader comes with the first workbook. What only calls itself one (a web page a bank named .xls) is a table all the same.
        const { readWorkbook, tableText } = await import("@mini/bring/sheet"), bytes = new Uint8Array(await file.arrayBuffer());
        book = await readWorkbook(bytes);
        value = parseCsv(book?.text ?? await tableText(bytes));
      } else value = readData(file.name, textOf(new Uint8Array(await file.arrayBuffer())));
      const name = session.addData(file.name, value);
      opened(name, file.name);
      setData({ said: openedLine(file.name, book ?? undefined), name });
      inspect(value, name);
    } catch (e) { setData({ error: `Couldn't open ${file.name}. ${e instanceof Error ? e.message : ""}`.trim() }); }
  };
  /** Cells from a spreadsheet, CSV text and JSON records are data, not a script: they open like a file, and one press puts them in the script after all. */
  const pasteTable = (cells: string, from: number, to: number): boolean => {
    const was = text.current ?? "", rows = pastedTable(cells, was.slice(0, from));
    if (!rows) return false;
    pasted.current += 1;
    const name = session.addData(pasted.current > 1 ? `pasted${pasted.current}` : "pasted", rows);
    opened(name, "");
    setData({
      said: `Your pasted table is open, ${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "row" : "rows"}. Scripts can use it as`, name,
      asText: () => {
        // What was typed since stays: the cells go in where they were pasted, or at the end once the script before that is another one.
        const now = text.current ?? "", at = now.startsWith(was.slice(0, from)) ? from : -1;
        toScript(() => root.current?.querySelector<HTMLTextAreaElement>(".mo-editor-input"));
        edit(now === was ? was.slice(0, from) + cells + was.slice(to) : at < 0 ? `${now.trimEnd()}\n${cells}` : now.slice(0, at) + cells + now.slice(at));
        setData({});
      },
    });
    inspect(rows, name);
    return true;
  };
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");

  /** The example takes the script's place, which stays under More, Earlier scripts, unless it is the untouched starter. */
  const openExample = () => {
    keepMine();
    edit(EXAMPLE_VIEW);
    void run("inspect", EXAMPLE_VIEW);
  };

  async function run(mode: RunMode, source = text.current) {
    if (source === null || signal.current) return;
    keep(source);
    setChosen(true);
    const ctl = { aborted: false };
    signal.current = ctl;
    setResult({ state: "running" });
    const outcome = await session.run(source, { signal: ctl, origin: "play" });
    signal.current = null;
    if (ctl.aborted) return setResult({ state: "stopped" });
    setResult({ state: "done", outcome, source, full: mode === "print" });
    if (!outcome.result.ok) return;
    if (source !== FIRST_SCRIPT && source !== EXAMPLE_VIEW) setRanOwn(true);
    // A script that calls inspect() asked for it; "Run and inspect" opens the last inspected value, else the final one.
    const last = outcome.inspected.length - 1;
    if (mode === "inspect" || last >= 0) inspect(last >= 0 ? outcome.inspected[last] : outcome.result.value);
  }

  const failed = result.state === "done" && !result.outcome.result.ok ? result.outcome.result.error : undefined;
  const gone = failed && missing(failed.message, tables.current);
  // One name was meant and one letter was wrong: said, and put right with one press while the script is still as it was run.
  const meant = failed && !gone ? didYouMean(failed.message, [...Object.keys(session.variables()), ...failed.frames.flatMap((f) => Object.keys(f.locals))]) : null;
  const slip = meant && failed ? /([\w$]+)(?:\(\.{3}\))? is not /.exec(failed.message)?.[1] ?? "" : "";
  const putRight = meant && slip && result.state === "done" && result.source === source ? withWord(result.source, failed?.line ?? 0, slip, meant) : null;
  const changeAndRun = () => {
    if (putRight === null) return;
    toScript(() => root.current?.querySelector<HTMLTextAreaElement>(".mo-editor-input"));
    edit(putRight);
    void run("run", putRight);
  };
  const [exporting, setExporting] = useState(false);
  const lastResult = () => (result.state === "done" && result.outcome.result.ok ? result.outcome.result.value ?? undefined : undefined);
  const exportToBuilder = async (withResult = false) => {
    setExporting(false);
    if (!services.exportToBuilder || !source?.trim()) return;
    try {
      const ok = await services.exportToBuilder(exportFromScript(source, { [withResult ? "sample" : "like"]: lastResult() }));
      announce(ok ? "Opened in Builder." : "Builder is not installed here. Get it in the Library.");
    } catch {
      announce("Could not hand the script to Builder.");
    }
  };
  const room = useResultRoom(failed ? "failed" : result.state);
  const vars = session.variables();
  const varCount = Object.keys(vars).length;
  return (
    <section ref={root} class="mo-play" aria-label="Play" data-drop={over ? "" : undefined}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver(false); }}
      onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setOver(false); void openData(e.dataTransfer?.files[0]); }}>
      <input ref={picker} type="file" accept={DATA_ACCEPT} hidden aria-hidden="true" tabIndex={-1} data-data-file
        onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; void openData(f); }} />
      <Toolbar roving={false} role="group" label="Script actions" class="mo-toolbar">
        <ToolbarButton kind={exampleLeads ? "plain" : "primary"} icon="play" disabled={running} onClick={() => run("run")}>Run</ToolbarButton>
        <ToolbarButton kind="plain" icon="eye" disabled={running} title="Open the result as an object you can explore" onClick={() => run("inspect")}>Run and inspect</ToolbarButton>
        {running && <ToolbarButton kind="plain" icon="stop" onClick={() => { if (signal.current) signal.current.aborted = true; }}>Stop</ToolbarButton>}
        <MenuButton iconOnly icon="more" label="More" width={280}>
          {(close) => (
            <>
              <MenuItem icon="play" shortcut={formatShortcut("Mod+P")} disabled={running} onClick={() => { close(); void run("print"); }}>Run and print</MenuItem>
              {result.state !== "idle" && !running && <MenuItem icon="x" onClick={() => { close(); setResult({ state: "idle" }); }}>Clear result</MenuItem>}
              <MenuItem icon="upload" onClick={() => { close(); picker.current?.click(); }}>Open a data file…</MenuItem>
              <MenuItem icon="book" disabled={!source?.trim()} onClick={() => { close(); void saveAsPage(); }}>Save as a notebook page</MenuItem>
              {services.exportToBuilder && <MenuItem icon="puzzle" disabled={!source?.trim()} onClick={() => { close(); if (lastResult() === undefined) void exportToBuilder(); else setExporting(true); }}>{MOLDABLE_EXPORT_LABEL}</MenuItem>}
              {source !== null && <EarlierScripts scripts={earlier(history, source)} onPick={(script) => { close(); bringBack(script); }} />}
            </>
          )}
        </MenuButton>
      </Toolbar>
      {exporting && <ExportDialog what="script" onExport={(withResult) => void exportToBuilder(withResult)} onClose={() => setExporting(false)} />}
      {unsaved && source !== null && <Banner tone="danger" layout="bleed" role="alert" action={<Button size="sm" onClick={() => trySave(source)}>Try again</Button>}>Your script could not be saved. It stays here until Moldable closes. A script over 1 MB is too long to keep.</Banner>}
      {data.error && <ErrorNote error={data.error} />}
      {data.said && <p role="status" class="mo-note">{data.said} <code>{data.name}</code>.{data.asText && <> <Button size="sm" kind="ghost" onClick={data.asText}>Paste as text instead</Button></>}</p>}
      <Coach services={services} running={running} ranOwn={ranOwn} onLead={setExampleLeads} onExample={openExample}
        onLoadSample={async () => { await services.loadSample(); onOpenSurface("notebook"); }} />
      {source === null ? <Skeleton height={200} /> : <Editor value={source} onChange={edit} onRun={run} onPaste={pasteTable}
        errorLine={failed && result.state === "done" && result.source === source ? failed.line : undefined} />}
      <Room shows={room.shows}>
      {result.state === "running" && <p role="status" class="mo-note"><Spinner /> Running…</p>}
      {result.state === "stopped" && <p role="status" class="mo-note">Stopped.</p>}
      {result.state === "done" && (failed
        ? <Debugger error={failed} source={result.source} printed={result.outcome.printed} onInspect={inspect}
            help={meant ? <p class="mo-note">Did you mean <code>{meant}</code>?{putRight !== null && <> <Button size="sm" onClick={changeAndRun}>Change it and run</Button></>}</p> : gone && <p class="mo-note">{missingSaid(gone)}{gone.file && <> <Button size="sm" onClick={() => picker.current?.click()}>Open a data file…</Button></>}</p>}
            onCopy={async (text) => announce((await services.copy(text)) ? "Copied." : "Could not copy.")} />
        : result.outcome.result.ok && <ResultStrip outcome={result.outcome} value={result.outcome.result.value} full={result.full} session={session} onInspect={inspect} again={room.again} />)}
      </Room>
      <details class="mo-vars">
        <summary>{varCount ? `Variables (${varCount})` : "Variables"}</summary>
        {varCount ? <ViewHost spec={namedValues(vars)} onInspect={inspect} /> : <p class="mo-note">Variables you declare appear here. Drop a CSV, Excel or JSON file on Play to look at it.</p>}
      </details>
    </section>
  );
}
