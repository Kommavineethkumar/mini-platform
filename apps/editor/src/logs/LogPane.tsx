// A log file to read, not to edit (Labs, `labsLogView`): the newest lines at once whatever its size, a strip that shows when
// things went wrong, and the errors gathered into kinds. It only ever reads the file.
import { Button, EmptyPanel, Icon, IconButton, MenuItem, MenuSep, Popover, Segmented, useFieldId } from "@mini/kit";
import { copyWords as copyText } from "@mini/kit/src/json/jsonParts";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain } from "../files";
import { useKeepFocus } from "../keyboard";
import { MAX_READ } from "./file";
import { LEVEL_WORDS, LogRowsView } from "./LogRowsView";
import { count, plural, sizeWords } from "./model";
import { ERROR, type Level, WARNING } from "./parse";
import { Problems, ShapeWords } from "./Problems";
import { readQuery } from "./query";
import { byName, fileOf, type Ref, refsIn } from "./refs";
import { reportOf } from "./report";
import { LogSession } from "./session";
import { ALL_LEVELS, type Filter, isFiltered, LogRows, MAX_ENTRIES } from "./store";
import { clockWords, momentWords, sameDay, stretchWords } from "./timeline";
import { TimeStrip } from "./TimeStrip";
import type { LogKeep } from "./useLogs";
import "./logs.css";

interface Props {
  name: string; path: string; keep: LogKeep;
  /** Open a file of the workspace at a line. */
  onOpen(path: string, line: number, column?: number): void;
  /** The files of the workspace. Asked for once a line names one. */
  files(): Promise<readonly string[]>;
  /** The folder was taken back: nothing is asked of the file meanwhile. */
  held: boolean;
}
/** Look again after this long, and less often while nothing comes. */
const SOONEST = 700, LATEST = 4000;
const COPY_BYTES = 8 * 1024 * 1024;
const LEVELS: Level[] = [4, 3, 2, 1, 0];

export function LogPane({ name, path, keep, onOpen, files, held }: Props) {
  const s = useMemo(() => { if (!(keep.current instanceof LogSession)) keep.current = new LogSession(path); return keep.current as LogSession; }, [keep, path]);
  const [tick, draw] = useState(0);
  const redraw = useCallback(() => draw((n) => n + 1), []);
  const { file } = s, { store, phase } = file;

  // The file tells of itself many times a second while it is read; the page follows at most eight times.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, last = 0;
    const off = s.listen(() => {
      if (timer) return;
      const wait = Math.max(0, 120 - (performance.now() - last));
      timer = setTimeout(() => { timer = undefined; last = performance.now(); redraw(); }, wait);
    });
    s.start();
    redraw();
    return () => { off(); clearTimeout(timer); };
  }, [s, redraw]);

  // Follow the file as it grows, only while this is on screen.
  const [seen, setSeen] = useState(true);
  useEffect(() => mini.on("visibility", (v) => setSeen(v)), []);
  useEffect(() => {
    if (!seen || held) return;
    let timer: ReturnType<typeof setTimeout>, wait = SOONEST, gone = false;
    const step = async () => {
      if (document.visibilityState !== "hidden") {
        const was = file.startedOver, what = await file.poll();
        if (gone) return;
        if (file.startedOver !== was) s.forget();
        if (s.gone !== (what === "gone")) { s.gone = what === "gone"; redraw(); }
        wait = what === "same" || what === "gone" ? Math.min(LATEST, wait * 1.3) : SOONEST;
        if (what === "over") redraw();
      }
      timer = setTimeout(() => void step(), wait);
    };
    timer = setTimeout(() => void step(), wait);
    return () => { gone = true; clearTimeout(timer); };
  }, [seen, held, file, s, redraw]);

  const [said, setSaid] = useState("");
  const saidTimer = useRef<ReturnType<typeof setTimeout>>();
  const say = (words: string) => { setSaid(words); clearTimeout(saidTimer.current); saidTimer.current = setTimeout(() => setSaid(""), 4000); };
  useEffect(() => () => clearTimeout(saidTimer.current), []);

  // ------------------------------------------------------------------ what shows
  const [come, setCome] = useState(0);
  const filter = (next: Partial<Filter>) => {
    const { row, stick } = s.place, at = !stick && file.rows.length ? file.rows.id(Math.min(file.rows.length - 1, Math.floor(row))) : null;
    s.filter = { ...s.filter, ...next };
    file.setRows(new LogRows(file.store, s.filter));
    // Stay at the same moment.
    if (at !== null && file.rows.length) s.place.row = file.rows.row(at);
    if (s.sel !== null && !file.rows.has(s.sel)) { s.sel = null; s.mark = null; }
    redraw();
  };
  const field = useRef<HTMLInputElement>(null), root = useRef<HTMLElement>(null);
  const [problem, setProblem] = useState(""), wrongId = `${useFieldId("lg")}-wrong`;
  // "Jump to newest", or a chip that is taken off, goes away with its press: from the keyboard, on to the lines.
  const keyed = useRef(false);
  useKeepFocus(root, () => { if (keyed.current) (root.current?.querySelector<HTMLElement>(".lg-box") ?? field.current)?.focus({ preventScroll: true }); });
  const look = (typed: string) => {
    s.typed = typed;
    const asked = readQuery(typed);
    setProblem(asked && "problem" in asked ? asked.problem : "");
    const query = asked && "query" in asked ? asked.query : null;
    if (query?.words === file.query?.words) return;
    file.search(query);
    if (query && s.mode !== "lines") s.mode = "lines";
    filter({ hits: !!query && s.onlyFound });
  };
  const typing = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(typing.current), []);
  const step = (by: 1 | -1) => {
    const rows = file.rows;
    if (!rows.length) return;
    let row = s.sel === null ? (by > 0 ? -1 : rows.length) : rows.row(s.sel);
    for (let n = 0; n < rows.length; n++) {
      row = (row + by + rows.length) % rows.length;
      if (store.hit(rows.id(row))) { s.sel = rows.id(row); s.mark = null; setCome((c) => c + 1); redraw(); return; }
    }
  };
  const around = (id: number) => {
    s.typed = ""; setProblem(""); file.search(null);
    s.mode = "lines"; s.place.stick = false; s.unseen = store.next;
    filter({ levels: ALL_LEVELS, from: 0, to: 0, kind: -1, hits: false });
    s.sel = id; s.mark = null;
    s.place.row = Math.max(0, file.rows.row(id) - 8);
    redraw();
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".lg-box")?.focus());
  };
  const newest = () => { s.place.stick = true; s.unseen = null; redraw(); };

  // ------------------------------------------------------------------ places in files
  const [names, setNames] = useState<ReadonlyMap<string, readonly string[]> | null>(null);
  const asked = useRef(false);
  const find = useCallback((ref: Ref): string | null => {
    if (!asked.current) { asked.current = true; void files().then((f) => setNames(byName(f))).catch(() => { asked.current = false; }); }
    return names ? fileOf(names, ref.path) : null;
  }, [names, files]);
  const sel = s.sel !== null && file.rows.has(s.sel) ? s.sel : null;
  const shown = sel === null ? null : file.show(sel);
  /** The first place the selected entry names that is in the workspace. */
  const [text, setText] = useState<{ id: number; text: string } | null>(null);
  useEffect(() => { if (sel === null || store.level(sel) < WARNING) return; let live = true; void file.text(sel, 32_768).then((t) => { if (live) setText({ id: sel, text: t.text }); }).catch(() => {}); return () => { live = false; }; }, [sel, store]);
  const spot = useMemo(() => {
    if (sel === null) return null;
    const lines = text?.id === sel ? [...text.text.split("\n").slice(0, 60), ...(shown?.inside ?? [])] : [shown?.line ?? ""];
    for (const l of lines) for (const ref of refsIn(l)) { const path = find(ref); if (path) return { path, ref }; }
    return null;
  }, [sel, text, shown, find]);

  // ------------------------------------------------------------------ copying
  const copy = async () => {
    if (sel === null) return;
    const a = Math.min(s.mark ?? sel, sel), b = Math.max(s.mark ?? sel, sel), rows = file.rows, first = rows.row(a), last = rows.row(b);
    const parts: string[] = [];
    let bytes = 0, n = 0;
    try {
      for (let row = first; row <= last && bytes < COPY_BYTES; row++, n++) {
        const id = rows.id(row);
        bytes += store.endOf(id) - store.offset(id);
        parts.push((await file.text(id, 4 * 1024 * 1024)).text);
      }
    } catch { say("This could not be read"); return; }
    const all = last - first + 1;
    say(!(await copyText(parts.join("\n"))) ? "This could not be copied" : n < all ? `Copied the first ${count(n)} of ${plural(all, "entry", "entries")}` : n === 1 ? "Copied" : `Copied ${count(n)} entries`);
  };
  const days = !sameDay(store.from, store.to);
  const report = async () => {
    if (sel === null) return;
    const kind = store.kinds[store.kind(sel)];
    if (!kind) return;
    const id = kind.first, whole = phase === "ready" && !file.cut;
    try {
      const { text: all } = await file.text(id, 256 * 1024), at = (t: number) => (t ? momentWords(t, true) : "");
      const r = reportOf({ words: file.show(id)?.message || all.split("\n")[0] || "", from: kind.from, file: s.path, line: whole ? store.lineOf(id) : null, times: kind.count, first: at(store.time(id)), last: at(store.time(kind.last)), text: all, whole });
      say(!(await copyText(r.text)) ? "This could not be copied" : r.count ? `Copied, with ${plural(r.count, "private value")} covered` : "Copied. Read it before you share it");
    } catch { say("This could not be read"); }
  };

  const [menu, setMenu] = useState<{ what: "levels" | "more"; x: number; y: number } | null>(null);
  const openMenu = (what: "levels" | "more", width: number) => (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu((m) => (m ? null : { what, x: Math.max(8, what === "more" ? r.right - width : r.left), y: r.bottom + 6 })); };

  if (phase === "opening" && !store.size) return <Whole label={name}><EmptyPanel fill kind="loading" title="Opening the end of the file" /></Whole>;
  if (phase === "failed") return <Whole label={name}><EmptyPanel fill kind="error" title="This file can't be read" body={explain(file.error)} action={{ label: "Try again", onClick: () => { s.forget(); void file.open(); } }} /></Whole>;
  if (phase === "binary") return <Whole label={name}><EmptyPanel fill icon="doc" title="This doesn't read as text" body="It may be compressed, or written in an encoding other than UTF-8. Mini reads logs that are plain text." /></Whole>;
  if (phase === "empty") return <Whole label={name}><EmptyPanel fill icon="doc" title="Nothing in this log yet" body="Lines show here as they are written." /></Whole>;

  const f = s.filter, rows = file.rows, filtered = isFiltered(f), reading = phase === "reading";
  const on = LEVELS.filter((l) => f.levels[l]), there = LEVELS.filter((l) => store.levels[l] > 0);
  const levelWord = (l: Level) => (l === 0 ? "No level" : l === ERROR ? "Errors" : l === WARNING ? "Warnings" : LEVEL_WORDS[l]);
  const levelsSaid = f.levels.every(Boolean) ? "All levels" : on.length <= 2 ? on.map((l, i) => (i ? levelWord(l).toLowerCase() : levelWord(l))).join(", ") : `${on.length} levels`;
  const setLevels = (which: (l: Level) => boolean) => filter({ levels: [which(0), which(1), which(2), which(3), which(4)] });
  const fresh = s.unseen === null ? 0 : rows.length - (rows.length && rows.id(rows.length - 1) >= s.unseen ? rows.row(s.unseen) : rows.length);
  const kind = f.kind >= 0 ? store.kinds[f.kind] : undefined;
  const many = sel !== null && s.mark !== null && s.mark !== sel ? Math.abs(rows.row(s.mark) - rows.row(sel)) + 1 : 1;
  const found = file.query ? (file.searching && !file.hits ? "Looking" : file.hits ? `${count(file.hits)}${file.searching || file.unfinished ? " so far" : ""}` : file.unfinished ? "Not finished" : "None") : "";
  const notice = s.gone ? "This file is no longer there. What was read still shows." : file.startedOver && s.told !== file.startedOver ? "This file was emptied or replaced while it was open. This is the new one." : "";

  return <section ref={root} class="lg" aria-label={`Log ${name}`} onKeyDownCapture={() => { keyed.current = true; }} onPointerDownCapture={() => { keyed.current = false; }} onKeyDown={(e) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") { e.preventDefault(); e.stopPropagation(); field.current?.focus(); field.current?.select(); }
  }}>
    <div class="lg-bar">
      <label class="lg-find" data-bad={problem ? "" : undefined}><Icon name="search" size={14} />
        <input ref={field} value={s.typed} placeholder="Find words or /a pattern/" aria-label={`Find in ${name}`} aria-invalid={problem ? "true" : undefined} aria-describedby={problem ? wrongId : undefined} spellcheck={false} autocomplete="off" autocapitalize="off"
          onInput={(e) => { const v = e.currentTarget.value; s.typed = v; clearTimeout(typing.current); typing.current = setTimeout(() => look(v), v.trim() ? 220 : 0); redraw(); }}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.key === "Enter") { e.preventDefault(); clearTimeout(typing.current); if (file.unfinished || readQueryWords(s.typed) !== (file.query?.words ?? "")) look(s.typed); else step(e.shiftKey ? 1 : -1); }
            else if (e.key === "Escape" && s.typed) { e.preventDefault(); e.stopPropagation(); clearTimeout(typing.current); look(""); }
            else if (e.key === "ArrowDown") { e.preventDefault(); root.current?.querySelector<HTMLElement>(".lg-box")?.focus(); }
          }} />
        <span class="lg-found num" role="status" title={file.unfinished ? "A part of the file could not be read. Press Enter to look again." : undefined}>{found}</span>
        {file.hits > 1 && <><button type="button" class="lg-step-b" aria-label="The one before" title="The one before (Enter)" onClick={() => step(-1)}><Icon name="up" size={14} /></button><button type="button" class="lg-step-b" aria-label="The one after" title="The one after (Shift+Enter)" onClick={() => step(1)}><Icon name="down" size={14} /></button></>}
      </label>
      {there.length > 1 && <Button size="sm" kind="ghost" haspopup="menu" expanded={menu?.what === "levels"} label={`Levels shown: ${levelsSaid}`} pressed={undefined} class={f.levels.every(Boolean) ? "lg-levels" : "lg-levels lg-chosen"} onClick={openMenu("levels", 240)}><Icon name="filter" size={14} /><span class="lg-word">{levelsSaid}</span><Icon name="down" size={12} /></Button>}
      <Segmented label="Show" items={[{ value: "lines", label: "Lines" }, { value: "problems", label: "Problems" }]} value={s.mode} onChange={(v) => { s.mode = v; redraw(); }} />
      <span class="lg-grow" />
      <Button size="sm" kind="ghost" pressed={s.place.stick} label="Follow new lines" title={s.place.stick ? "New lines come into view as they are written" : "Go to the newest line and stay with it"} class="lg-follow"
        onClick={() => { if (s.place.stick) { s.place.stick = false; s.unseen = store.next; redraw(); } else { s.mode = "lines"; newest(); } }}><Icon name={s.place.stick ? "check" : "down"} size={14} /><span class="lg-word">Follow</span></Button>
      <IconButton icon="more" label="More for this log" haspopup="menu" expanded={menu?.what === "more"} onClick={openMenu("more", 260)} />
    </div>

    <TimeStrip store={store} size={store.size} from={f.from} to={f.to} onStretch={(from, to) => { filter({ from, to }); if (to) { s.place.stick = false; s.place.row = 0; s.unseen = store.next; redraw(); } }} />

    {(filtered || reading || notice || problem || file.cut) && <div class="lg-now">
      {problem ? <span class="lg-bad" id={wrongId} role="alert">{problem}</span> : <>
        {notice && <span class="lg-notice" role="status"><Icon name="info" size={14} />{notice}{!s.gone && <button type="button" class="lg-x" aria-label="Hide this" title="Hide this" onClick={() => { s.told = file.startedOver; redraw(); }}><Icon name="x" size={12} /></button>}</span>}
        {f.to > 0 && <Chip onEnd={() => filter({ from: 0, to: 0 })} label="Show all of the time">{stretchWords(f.from, f.to, days)}</Chip>}
        {kind && <Chip onEnd={() => filter({ kind: -1 })} label="Show every line"><ShapeWords words={kind.words || "Other errors"} /></Chip>}
        {filtered && s.mode === "lines" && <span class="lg-count num">{count(rows.length)} of {plural(store.size, "entry", "entries")}</span>}
        <span class="lg-grow" />
        {reading ? <span class="lg-read num" role="status">Reading {sizeWords(Math.min(file.size, MAX_READ))}, newest first: {Math.min(99, Math.round(((file.size - file.start) / Math.min(file.size, MAX_READ)) * 100))}%</span>
          : file.cut && <span class="lg-read">{store.size >= MAX_ENTRIES ? `Only the newest ${count(MAX_ENTRIES)} entries are shown` : `Only the newest ${sizeWords(MAX_READ)} of ${sizeWords(file.size)} are shown`}</span>}
      </>}
    </div>}

    <div class="lg-main">
      {s.mode === "problems" ? <Problems store={store} size={store.size + tick * 0} reading={reading} from={f.from} to={f.to} onKind={(k) => { s.mode = "lines"; s.typed = ""; file.search(null); filter({ kind: k, levels: ALL_LEVELS, hits: false }); s.place.stick = false; s.unseen = store.next; s.place.row = 0; s.sel = file.rows.length ? file.rows.id(0) : null; redraw(); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".lg-box")?.focus()); }} onAll={() => { s.mode = "lines"; redraw(); }} />
        : rows.length ? <LogRowsView s={s} label={`Lines of ${name}`} find={find} onOpen={onOpen} onCopy={() => void copy()} onFind={() => { field.current?.focus(); field.current?.select(); }} onChange={redraw} come={come} />
        : reading || file.searching ? <EmptyPanel fill kind="loading" title={file.query ? "Looking" : "Reading"} />
        : <EmptyPanel fill icon="search" title={file.query && f.hits && !file.hits ? `Nothing says “${file.query.words}”` : "No line fits"} body="Lines that were left out are still in the file." action={{ label: "Show every line", onClick: () => { s.typed = ""; file.search(null); s.place.stick = true; filter({ levels: ALL_LEVELS, from: 0, to: 0, kind: -1, hits: false }); } }} announce />}
      {s.mode === "lines" && !s.place.stick && fresh > 0 && <button type="button" class="lg-jump" onClick={newest}><Icon name="down" size={14} />Jump to newest, {count(fresh)} new</button>}
    </div>

    {s.mode === "lines" && sel !== null && <div class="lg-foot">
      <span class="lg-about num" role="status">{said || <>{many > 1 ? `${plural(many, "entry", "entries")} selected` : <>{phase === "ready" && !file.cut && <span>Line {count(store.lineOf(sel))}</span>}{store.time(sel) > 0 && days && <span>{momentWords(store.time(sel), true)}</span>}{store.time(sel) > 0 && !days && <span>{clockWords(store.time(sel))}</span>}{shown?.thread && <span class="lg-thread">{shown.thread}</span>}</>}</>}</span>
      {many === 1 && spot && <Button size="sm" kind="ghost" icon="code" title={`Open ${spot.path} at line ${spot.ref.line}`} onClick={() => onOpen(spot.path, spot.ref.line, spot.ref.column)}>{spot.path.slice(spot.path.lastIndexOf("/") + 1)}:{spot.ref.line}</Button>}
      {many === 1 && filtered && <Button size="sm" kind="ghost" onClick={() => around(sel)}>Show around this</Button>}
      <Button size="sm" kind="ghost" icon="copy" onClick={() => void copy()}>Copy</Button>
      {many === 1 && store.kind(sel) >= 0 && <Button size="sm" kind="ghost" onClick={() => void report()}>Copy for a bug report</Button>}
    </div>}

    {menu?.what === "levels" && <Popover x={menu.x} y={menu.y} width={240} label="Levels shown" onClose={() => setMenu(null)}>
      <MenuItem check={f.levels.every(Boolean)} onClick={() => { setMenu(null); setLevels(() => true); }}>All levels</MenuItem>
      {store.levels[ERROR] + store.levels[WARNING] > 0 && <MenuItem check={on.length === 2 && f.levels[4] && f.levels[3]} onClick={() => { setMenu(null); setLevels((l) => l >= WARNING); }}>Only errors and warnings</MenuItem>}
      <MenuSep />
      {there.map((l) => <MenuItem key={l} icon={l === ERROR ? "danger" : l === WARNING ? "warn" : undefined} check={f.levels[l]} sub={count(store.levels[l])} onClick={() => { if (on.length === 1 && f.levels[l]) return; setLevels((x) => (x === l ? !f.levels[x] : f.levels[x])); }}>{levelWord(l)}</MenuItem>)}
    </Popover>}
    {menu?.what === "more" && <Popover x={menu.x} y={menu.y} width={260} label="More for this log" onClose={() => setMenu(null)}>
      <MenuItem icon="up" onClick={() => { setMenu(null); s.mode = "lines"; s.place.stick = false; s.place.row = 0; s.unseen = store.next; if (rows.length) s.sel = rows.id(0); redraw(); }}>Go to the oldest line</MenuItem>
      <MenuItem icon="down" onClick={() => { setMenu(null); s.mode = "lines"; newest(); }}>Go to the newest line</MenuItem>
      <MenuSep />
      <MenuItem check={!s.onlyFound} onClick={() => { setMenu(null); s.onlyFound = !s.onlyFound; filter({ hits: !!file.query && s.onlyFound }); }}>Show every line while finding</MenuItem>
      <MenuItem icon="refresh" onClick={() => { setMenu(null); s.forget(); void file.open(); }}>Read the file again</MenuItem>
    </Popover>}
  </section>;
}
const readQueryWords = (typed: string): string => { const q = readQuery(typed); return q && "query" in q ? q.query.words : ""; };

function Whole({ label, children }: { label: string; children: ComponentChildren }) { return <section class="lg" aria-label={`Log ${label}`}>{children}</section>; }
function Chip({ children, label, onEnd }: { children: ComponentChildren; label: string; onEnd(): void }) {
  return <span class="lg-chip"><span class="lg-chip-t">{children}</span><button type="button" class="lg-x" aria-label={label} title={label} onClick={onEnd}><Icon name="x" size={12} /></button></span>;
}
