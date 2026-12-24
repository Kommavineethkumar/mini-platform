import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Field, MenuItem, MenuSep, Segmented } from "@mini/kit";
import { fileStats } from "../core/code";
import { rank, type Candidate } from "../core/spotter";
import { list } from "../core/views";
import type { SurfaceProps } from "../services";
import { indexedSymbols } from "./codeIndex";
import { FilesTab, MAP_ITEMS } from "./FilesTab";
import { HistoryTab } from "./HistoryTab";
import { useDebounced } from "./hooks";
import { ImportsTab } from "./ImportsTab";
import { MenuButton } from "./MenuButton";
import { OutlineTab } from "./OutlineTab";
import { useNav } from "./nav";
import { useFolder } from "./useFolder";
import { useOpenFile } from "./useOpenFile";
import { ViewHost } from "./ViewHost";
import "./surfaces.css";

type Tab = "files" | "outline" | "imports" | "history";
const TABS: { value: Tab; label: string }[] = [{ value: "files", label: "Files" }, { value: "outline", label: "Outline" }, { value: "imports", label: "Imports" }, { value: "history", label: "History" }];

interface Found { path: string; line: number; name: string }

export function Coder(p: SurfaceProps) {
  const ws = p.services.workspace;
  const { file, open, close } = useOpenFile(ws);
  const { openPages } = p.services;
  const [tab, setTab] = useState<Tab>("files");
  const [line, setLine] = useState<number>();
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const [mapOn, setMapOn] = useState(false);
  const q = useDebounced(query, 150);
  // The workspace folder taken back (accessTaken.ts): the App's banner says why. Once it comes back, the tree is listed again
  // and a file that could not be read meanwhile is read again.
  const { taken, opened } = useFolder(p.services);
  useEffect(() => { if (opened && file?.status === "error") void open(file.path); }, [opened]);

  const show = (path: string, at?: number) => { setTab("files"); setLine(at); void open(path); };
  const asked = useRef(false);
  useNav("code", (r) => { if (ws.available) { asked.current = true; show(r.path, r.line); } });
  // Its row in Mini's sidebar follows the file shown here. Back from another tab of the app, this view's own file is there again.
  useEffect(() => {
    if (ws.available && !asked.current && openPages?.lastFile) show(openPages.lastFile);
    return openPages?.attach("file", { close: () => { openPages.lastFile = undefined; close(); } });
  }, []);
  useEffect(() => {
    if (file && openPages) openPages.lastFile = file.path;
    openPages?.showFile(file?.path ?? null);
  }, [file?.path]);

  const found = useMemo(() => {
    if (!q.trim()) return undefined;
    const candidates: Candidate[] = indexedSymbols().map(({ path, sym }) => ({ id: `${path}:${sym.line}:${sym.name}`, group: "Symbols", title: sym.name, detail: `${sym.kind} in ${path}:${sym.line}`, payload: { path, line: sym.line, name: sym.name } }));
    return list(rank(q, candidates, 50).flatMap((g) => g.items).map((i) => i.payload as Found), (f) => f.name, (f) => `${f.path}:${f.line}`);
  }, [q, file]); // `file` changing means a file was read, so the index may have grown

  const ok = file?.status === "ok" ? file : undefined;

  if (!ws.available) return <div class="sf sf-center"><Empty icon="folder" title="No workspace folder yet" sub="Code shows the files in your workspace's folder. Choose one in Settings, then come back."
    action={p.services.folder?.chooseFolder && <Button kind="primary" onClick={p.services.folder.chooseFolder}>Open Workspace settings</Button>} /></div>;

  const inspectFile = () => {
    if (!ok) return;
    const stats = fileStats(new Map([[ok.path, ok.source]]))[0];
    p.inspect({ path: ok.path, language: stats.language, lines: stats.lines, size: stats.bytes, symbols: ok.symbols }, ok.path);
  };
  const fileTab = tab === "files" || tab === "outline";
  const copyPath = async () => { if (file) setNote((await p.services.copy(file.path)) ? "Copied the path." : "Could not copy to the clipboard."); };

  return (
    <div class="sf sf-code">
      <div class="sf-toolbar">
        <Segmented label="Code view" items={ws.gitAvailable ? TABS : TABS.filter((t) => t.value !== "history")} value={tab} onChange={setTab} />
        <div class="sf-grow"><Field placeholder="Find a symbol" icon="search" value={query} onInput={setQuery} /></div>
        {ok && fileTab && <Button kind="primary" onClick={inspectFile}>Inspect file</Button>}
        {(tab === "files" || (tab === "outline" && file)) && (
          <MenuButton iconOnly icon="more" label="More">
            {(close) => (
              <>
                {tab === "files" && <MenuItem icon="grid" sub={`The ${MAP_ITEMS} biggest files`} check={mapOn} onClick={() => { close(); setMapOn(!mapOn); }}>Size map</MenuItem>}
                {tab === "files" && file && <MenuSep />}
                {file && <MenuItem icon="copy" onClick={() => { close(); void copyPath(); }}>Copy path</MenuItem>}
                {file && <MenuItem icon="play" onClick={() => { close(); p.openInPlay(`await fs.read(${JSON.stringify(file.path)})`); }}>Open in Play</MenuItem>}
              </>
            )}
          </MenuButton>
        )}
      </div>
      <p role="status" class="sf-muted">{note}</p>
      {found && (
        <section class="sf-found" aria-label="Symbols found">
          {found.kind === "list" && found.rows.length ? <ViewHost spec={found} onInspect={(v) => { const f = v as Found; setQuery(""); show(f.path, f.line); }} />
            : <p class="sf-muted">No matches. Symbols come from the files you have opened or scanned under Imports.</p>}
        </section>
      )}
      <div role="tabpanel" aria-label="Files" hidden={tab !== "files"} class="sf-panel">
        <FilesTab key={opened} ws={ws} file={file} line={line} held={taken !== null} mapOn={mapOn} onMapOn={setMapOn} onOpen={(path) => show(path)} inspect={p.inspect} />
      </div>
      <div role="tabpanel" aria-label="Outline" hidden={tab !== "outline"} class="sf-panel"><OutlineTab file={file} line={line} onLine={setLine} inspect={p.inspect} /></div>
      <div role="tabpanel" aria-label="Imports" hidden={tab !== "imports"} class="sf-panel"><ImportsTab ws={ws} inspect={p.inspect} /></div>
      {ws.gitAvailable && <div role="tabpanel" aria-label="History" hidden={tab !== "history"} class="sf-panel"><HistoryTab ws={ws} path={file?.path} active={tab === "history"} inspect={p.inspect} /></div>}
    </div>
  );
}
