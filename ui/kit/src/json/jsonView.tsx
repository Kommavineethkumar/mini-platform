// JsonView: JSON to read, not to edit. A calm outline that folds, says in words what a folded row holds, and opens a list of
// like objects as a table. It copies paths and values, finds words, and lets the app around it put one action on a row
// (`onPick`) and say something about rows (`marks`). Read in steps and drawn only where it shows, so a 10 MB answer scrolls.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, MenuSep, Popover, useFieldId } from "../components";
import { EmptyPanel } from "../parts/emptyState";
import { useDelayed } from "../pending";
import { copyWords, type JsonMark } from "./jsonParts";
import { JsonRows } from "./jsonRows";
import { fitsTable } from "./jsonTable";
import { JsonTableView } from "./jsonTableView";
import { formatJsonPath, formatPath, holds, type JsonKind, type JsonProblem, type JsonRead, JsonScan, jsonKind, type JsonTree, nodeAt, partsOf, pathStep, rawOf, ROWS_MAX, searchTree, textOf, valueAt } from "./jsonTree";
import { Outline, placeMarks } from "./outline";
import "./json.css";

export type { JsonMark } from "./jsonParts";

/** One value of the text, as `onPick` hears of it. */
export interface JsonPick {
  /** As a developer writes it: `items[0].user["first name"]`. Empty for the whole text. */
  path: string;
  /** `$.items[0].user["first name"]`, the form `marks` is keyed by. */
  jsonPath: string;
  /** The value as a program reads it. A number too long for JavaScript loses digits here, never in `raw`. */
  value: unknown;
  /** Exactly as it is written in the text. */
  raw: string;
  kind: JsonKind;
  /** Where `raw` is in the text; for a value with a name, `from` is where its name starts. */
  start: number; end: number; from: number;
}

export interface JsonViewProps {
  text: string;
  /** What this is, for a screen reader: a file's name, "Answer". */
  label: string;
  /** One action on a row, shown on the row the person is on or points at. ⌘/Ctrl+Enter does it from the keyboard. */
  onPick?: (entry: JsonPick) => void;
  /** The words on that action. */
  pickLabel?: string;
  /** What to say beside rows, by JSONPath. A folded row counts the "bad" ones inside it. A path that leads nowhere is left out. */
  marks?: Readonly<Record<string, JsonMark>>;
  /** How many levels are open at first, or "all". Left out: as much as fits on a screen. */
  initialOpen?: number | "all";
  /** Show long texts whole, on lines of their own, instead of cut at the row's end. */
  wrap?: boolean;
  /** true: one JSON value on each line. Left out, that is found out. */
  lines?: boolean;
  /** Opens a link that is a value. Without it a link only looks like one. */
  onLink?: (url: string) => void;
  /** Offers to go to the place where the text can't be read. */
  onProblem?: (problem: JsonProblem) => void;
  /** An empty box (`{ current: null }`) the view keeps its place in, so that taken away and shown again it is as it was. */
  keep?: { current: unknown };
  /** Start at the value written at this offset. */
  startAt?: number;
}

/** Reads the text a little at a time once it takes longer than a frame. Until a new text is read, the one before stays. */
function useJsonRead(text: string, lines: boolean | undefined): { read: JsonRead | null; reading: boolean } {
  const scan = useMemo(() => { const s = new JsonScan(text, { lines }); return { s, done: s.run(8) }; }, [text, lines]);
  const [, again] = useState(0);
  const last = useRef<JsonRead | null>(null);
  useEffect(() => {
    if (scan.done) return;
    let timer = setTimeout(function step() {
      scan.done = scan.s.run(8);
      if (scan.done) again((n) => n + 1); else timer = setTimeout(step, 0);
    }, 0);
    return () => clearTimeout(timer);
  }, [scan]);
  if (scan.done) last.current = scan.done;
  return { read: last.current, reading: !scan.done };
}

function Problem({ problem, onProblem }: { problem: JsonProblem; onProblem?: (problem: JsonProblem) => void }) {
  const { lineText, lineMark } = problem;
  const wide = lineText.codePointAt(lineMark) ?? 0;
  const cut = lineMark + (wide > 0xffff ? 2 : 1);
  return <EmptyPanel fill kind="error" title={`This can't be read as JSON from line ${problem.line.toLocaleString("en-US")}`} body={problem.message}>
    {lineText.trim() !== "" && <p class="jv-line"><span class="jv-ln">{problem.line}</span><code>{lineText.slice(0, lineMark)}<mark>{lineText.slice(lineMark, cut) || " "}</mark>{lineText.slice(cut)}</code></p>}
    {onProblem && <Button kind="primary" onClick={() => onProblem(problem)}>Go to line {problem.line.toLocaleString("en-US")}</Button>}
  </EmptyPanel>;
}

export function JsonView(props: JsonViewProps) {
  const { read, reading } = useJsonRead(props.text, props.lines);
  const slow = useDelayed(reading && !read);
  let body: ComponentChildren = null;
  if (!read) body = slow ? <EmptyPanel fill kind="loading" title="Reading" /> : null;
  else if (read.ok) body = <Reader {...props} t={read.tree} />;
  else if (read.empty) body = <EmptyPanel fill icon="doc" title="Nothing to read" body="There is no text here yet." />;
  else body = <Problem problem={read.problem} onProblem={props.onProblem} />;
  return <section class="jv" aria-label={props.label} aria-busy={reading ? "true" : undefined}>{body}</section>;
}

function Reader({ t, label, onPick, pickLabel = "Use this value", marks, initialOpen, wrap = false, onLink, keep, startAt }: JsonViewProps & { t: JsonTree }) {
  const id = useFieldId("jv");
  const [, draw] = useState(0);
  const redraw = () => draw((n) => n + 1);
  const made = useRef<Outline | null>(null);
  if (!made.current) {
    made.current = keep?.current instanceof Outline ? keep.current : new Outline(t, initialOpen);
    if (keep) keep.current = made.current;
    if (startAt !== undefined) { if (made.current.t !== t) made.current.adopt(t); made.current.start(nodeAt(t, startAt)); }
  }
  const o = made.current;
  const fit = useRef(new Map<number, boolean>());
  if (o.t !== t) { o.adopt(t); fit.current.clear(); }
  const fits = (node: number) => { let f = fit.current.get(node); if (f === undefined) { f = fitsTable(t, node); fit.current.set(node, f); } return f; };
  if (o.table >= 0 && !fits(o.table)) o.table = -1;
  const placed = useMemo(() => placeMarks(t, marks), [t, marks]);
  const [come, setCome] = useState(0);
  const focusSoon = useRef(false);
  const [said, setSaid] = useState("");
  const saidTimer = useRef<ReturnType<typeof setTimeout>>();
  const say = (words: string, ms = 1600) => { setSaid(words); clearTimeout(saidTimer.current); saidTimer.current = setTimeout(() => setSaid(""), ms); };
  useEffect(() => () => clearTimeout(saidTimer.current), []);

  // Finding: looked for once the typing pauses, in the table while it shows and in everything else otherwise.
  const [typed, setTyped] = useState(""), [words, setWords] = useState(""), [found, setFound] = useState(-1);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { const q = typed.trim(); if (q === words) return; const timer = setTimeout(() => setWords(q), t.size > 5000 && q ? 160 : 60); return () => clearTimeout(timer); }, [typed]);
  const everywhere = useMemo(() => searchTree(t, words), [t, words]);
  const table = o.table;
  const hits = useMemo(() => (table < 0 ? everywhere : everywhere.filter((n) => n > table && n < t.after[table])), [everywhere, table]);
  const hit = found >= 0 && found < hits.length ? hits[found] : -1;
  const goTo = (node: number) => { o.show(node); o.sel = node; setCome((n) => n + 1); };
  const step = (to: number) => { if (!hits.length) return; const i = (to + hits.length) % hits.length; setFound(i); if (table < 0) goTo(hits[i]); else { o.sel = hits[i]; redraw(); } };
  const fresh = useRef("");
  useEffect(() => {
    if (fresh.current === words) { if (found >= hits.length) setFound(hits.length ? 0 : -1); return; }
    fresh.current = words;
    if (!hits.length) { setFound(-1); return; }
    // The first one from where the person is, so refining the words does not jump back to the start.
    const next = hits.findIndex((n) => n >= o.sel);
    step(Math.max(0, next));
  }, [hits, words]);
  const onFind = () => { field.current?.focus(); field.current?.select(); };

  const copy = (what: "value" | "path" | "jsonPath") => {
    const node = o.sel, text = what === "path" ? formatPath(partsOf(t, node)) || "$" : what === "jsonPath" ? formatJsonPath(partsOf(t, node)) : jsonKind(t, node) === "string" ? textOf(t, node) : rawOf(t, node);
    void copyWords(text).then((ok) => say(ok ? (what === "value" ? "Value copied" : "Path copied") : "This could not be copied"));
  };
  const pick = onPick && ((node: number) => {
    const parts = partsOf(t, node);
    onPick({ path: formatPath(parts), jsonPath: formatJsonPath(parts), value: valueAt(t, node), raw: rawOf(t, node), kind: jsonKind(t, node), start: t.start[node], end: t.end[node], from: t.keyAt[node] >= 0 ? t.keyAt[node] : t.start[node] });
  });
  const level = () => { if (!o.more()) say(`That is more than ${ROWS_MAX.toLocaleString("en-US")} rows. Open one part at a time.`, 4000); redraw(); };
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const crumbs: number[] = [];
  for (let p = o.sel; p >= t.root; p = t.parent[p]) crumbs.unshift(p);
  const trail = useRef<HTMLElement>(null);
  useEffect(() => { if (trail.current) trail.current.scrollLeft = trail.current.scrollWidth; }, [o.sel]);
  const tree = holds(t, t.root) && t.count[t.root] > 0;
  const back = (node: number) => { o.table = -1; focusSoon.current = true; o.show(node); o.sel = node; redraw(); };

  return <>
    {tree && <div class="jv-bar">
      <label class="jv-find"><Icon name="search" size={14} />
        <input ref={field} value={typed} placeholder="Find a name or a value" aria-label={`Find in ${label}`} spellcheck={false} autocomplete="off" onInput={(e) => setTyped(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.key === "Enter") { e.preventDefault(); if (typed.trim() !== words) setWords(typed.trim()); else step(found + (e.shiftKey ? -1 : 1)); }
            else if (e.key === "Escape" && typed) { e.preventDefault(); e.stopPropagation(); setTyped(""); setWords(""); }
            else if (e.key === "ArrowDown") { e.preventDefault(); document.getElementById(`${id}-main`)?.querySelector<HTMLElement>(".jv-box")?.focus(); }
          }} />
        <span class="jv-found" role="status">{words ? (hits.length ? `${(found + 1).toLocaleString("en-US")} of ${hits.length.toLocaleString("en-US")}` : "None") : ""}</span>
      </label>
      {hits.length > 1 && <><IconButton icon="up" label="The one before" shortcut="Shift+Enter" onClick={() => step(found - 1)} /><IconButton icon="down" label="The next one" shortcut="Enter" onClick={() => step(found + 1)} /></>}
      <span class="jv-grow" />
      {table < 0 && <><Button size="sm" kind="ghost" icon="plus" label="Open a level" title="Open a level" onClick={level}><span class="jv-word">Open a level</span></Button>
        <Button size="sm" kind="ghost" icon="minus" label="Close all" title="Close all" onClick={() => { o.closeAll(); setCome((n) => n + 1); }}><span class="jv-word">Close all</span></Button></>}
    </div>}
    <div class="jv-main-area" id={`${id}-main`}>
      {table >= 0
        ? <JsonTableView key={table} t={t} node={table} id={id} label={`${label}, ${formatPath(partsOf(t, table)) || "all of it"} as a table`} words={words} hit={hit} marks={placed} sel={o.sel} onSel={(n) => { o.sel = n; redraw(); }} onGo={back} onBack={() => back(table)} onCopy={copy} onFind={onFind} />
        : <JsonRows o={o} id={id} label={`Outline of ${label}`} words={words} hit={hit} wrap={wrap} marks={placed} fits={fits} pickLabel={pickLabel} onPick={pick} onLink={onLink} onTable={(n) => { o.table = n; if (o.sel <= n || o.sel >= t.after[n]) o.sel = n + 1; redraw(); }} onCopy={copy} onFind={onFind} onChange={redraw} come={come} focusSoon={focusSoon} />}
    </div>
    <div class="jv-foot">
      <nav ref={trail} class="jv-crumbs" aria-label="Where this row is">
        {crumbs.map((n, i) => <button key={n} type="button" aria-current={n === o.sel ? "true" : undefined} onClick={() => (table >= 0 ? back(n) : goTo(n))}>{i === 0 ? "Top" : pathStep(partsOf(t, n)[i - 1], i === 1)}</button>)}
      </nav>
      <span class="jv-said" role="status">{said}</span>
      <Button size="sm" kind="ghost" icon="copy" onClick={() => copy("path")}>Copy path</Button>
      <Button size="sm" kind="ghost" onClick={() => copy("value")}>Copy value</Button>
      <IconButton icon="more" label="More for this row" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu((m) => (m ? null : { x: Math.max(8, r.right - 240), y: r.top - 6 })); }} />
    </div>
    {menu && <Popover x={menu.x} y={menu.y} up width={240} label="More for this row" onClose={() => setMenu(null)}>
      <MenuItem icon="copy" onClick={() => { setMenu(null); copy("jsonPath"); }}>Copy as JSONPath</MenuItem>
      {pick && <MenuItem onClick={() => { setMenu(null); pick(o.sel); }}>{pickLabel}</MenuItem>}
      {table < 0 && holds(t, o.sel) && t.count[o.sel] > 0 && <><MenuSep />
        <MenuItem icon="plus" onClick={() => { setMenu(null); if (!o.all(o.sel)) say(`Only the first ${ROWS_MAX.toLocaleString("en-US")} rows or so are open.`, 4000); redraw(); }}>Open everything inside</MenuItem>
        <MenuItem icon="minus" onClick={() => { setMenu(null); o.closeAll(o.sel); redraw(); }}>Close everything inside</MenuItem></>}
    </Popover>}
  </>;
}
