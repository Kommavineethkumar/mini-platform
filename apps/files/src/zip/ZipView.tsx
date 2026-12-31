// Look inside a zip (Labs): the preview of a zip. One card says what unpacking would do, or what is happening, and holds the one button
// for it; under it, what is inside.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Disclosure, EmptyPanel, Icon, IconButton, ProgressLine, useMakesRoom } from "@mini/kit";
import { explain } from "../api";
import { nextFreeName, type FileEntry } from "../core";
import { failedWords, progressWords, resultWords, undoLabel, type JobResult } from "../pick/job";
import type { Running } from "../pick/PickFoot";
import { parentPath } from "../policy";
import { goalOf, hereSteps, openZip, packSteps, type OpenZip } from "./disk";
import { canInflate, PROBLEMS, ZipProblem } from "./format";
import { whatIsHere, type Here } from "./here";
import type { Item } from "./paths";
import { rowsOf, treeOf, type Row } from "./rows";
import type { Goal } from "./unpack";
import { ZipFile } from "./ZipFile";
import { stateWords, ZipList } from "./ZipList";
import { addLabel, countFiles, goalLine, hereLines, insideLine, programLine } from "./words";
import "./zip.css";

/** Fewer files than this are seen at a glance, and need no filter field; folders start open up to the second number. */
const FILTER_FROM = 13, OPEN_UP_TO = 40;
/** The card waits this long for what is already here, so its button does not change under the pointer. */
const WAIT_MS = 900;

export interface ZipViewProps {
  path: string;
  /** The folder on screen, and its rows: read again when they change. */
  folder: string;
  entries: readonly FileEntry[];
  running?: Running;
  ended?: JobResult;
  /** Another change is running, or a job of another kind. */
  busy: boolean;
  onUnpack: (open: OpenZip, chosen?: readonly Item[], goal?: Goal) => void;
  onStop: () => void;
  onUndo: () => void;
  onDismiss: () => void;
  onOpen: (path: string, kind: "folder" | "file") => void;
  onTrash: () => void;
  copy: (text: string) => Promise<boolean>;
}

function Card({ icon, tone, title, sub, children, acts, live }: { icon: string; tone?: string; title: ComponentChildren; sub?: ComponentChildren; children?: ComponentChildren; acts?: ComponentChildren; live?: boolean }) {
  return <section class="zip-card" aria-label="Unpack">
    <span class={`zip-card-icon${tone ? ` ${tone}` : ""}`} aria-hidden="true"><Icon name={icon} size={16} /></span>
    <div class="zip-card-text" role={live ? "status" : undefined}><strong>{title}</strong>{sub && <span>{sub}</span>}</div>
    {acts && <div class="zip-card-acts">{acts}</div>}
    {children}
  </section>;
}

export function ZipView(p: ZipViewProps) {
  const { path } = p;
  const [open, setOpen] = useState<OpenZip>(), [failed, setFailed] = useState(""), [turn, setTurn] = useState(0);
  const [here, setHere] = useState<Here>(), [checked, setChecked] = useState(false), [names, setNames] = useState<readonly string[]>([]);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set()), [folders, setFolders] = useState<ReadonlySet<string>>(new Set());
  const [words, setWords] = useState(""), [cursor, setCursor] = useState<string>(), [shown, setShown] = useState<Item>();
  const list = useRef<HTMLDivElement>(null), top = useRef(0), card = useRef<HTMLDivElement>(null);
  const beside = parentPath(path), own = p.entries.find((entry) => entry.path === path), stamp = own ? `${own.size}:${own.mtime}` : "";

  useEffect(() => {
    let live = true;
    setFailed("");
    openZip(path).then((next) => {
      if (!live) return;
      setOpen(next); setTicked(new Set()); setShown(undefined); setHere(undefined); setChecked(false);
      setFolders(new Set(next.layout.items.length <= OPEN_UP_TO ? next.layout.folders : []));
    }, (error) => { if (live) { setOpen(undefined); setFailed(error instanceof ZipProblem ? error.message : explain(error)); } });
    return () => { live = false; };
  }, [path, stamp, turn]);

  // What is here already: looked at again when the folder changes, and after an unpacking or its undo.
  const around = useMemo(() => p.folder === beside ? p.entries.map((entry) => `${entry.name}:${entry.size}:${entry.mtime}`).join("\n") : "", [p.folder, p.entries, beside]);
  const working = !!p.running;
  useEffect(() => {
    if (!open || working) return;
    let live = true;
    // After an unpacking or its undo the marks on the rows are no longer true.
    if (p.ended) { setHere(undefined); setChecked(false); }
    const timer = setTimeout(() => { if (live) setChecked(true); }, WAIT_MS);
    (async () => {
      const now = await packSteps.names(beside).catch(() => []);
      if (live) setNames(now);
      const found = await whatIsHere(path, open.layout, hereSteps(() => live));
      if (live) { setHere(found); setChecked(true); }
    })().catch(() => { if (live) setChecked(true); });
    return () => { live = false; clearTimeout(timer); };
  }, [open, around, working]);

  const layout = open?.layout, items = layout?.items ?? [];
  const tree = useMemo(() => layout && treeOf(layout), [layout]);
  const rows = useMemo(() => layout && tree ? rowsOf(tree, folders, words, layout) : [], [layout, tree, folders, words]);
  const can = useMemo(() => items.filter((item) => !item.why), [items]);
  // The button that was pressed goes when the work begins or ends: the keyboard goes on at the one that took its place.
  const step = p.running ? "running" : p.ended ? "ended" : "rest", was = useRef(step);
  useEffect(() => {
    if (was.current === step) return;
    was.current = step;
    const at = document.activeElement;
    if (!shown && (!at || at === document.body)) card.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [step]);

  // Files ticked, the work, how it went: the card says something else, and the list under it follows when it is taller. More files ticked is the same.
  useMakesRoom(card, step === "rest" && ticked.size ? "ticked" : step, ":scope > .zip-card > *");

  if (failed) return <EmptyPanel fill kind="error" title="This zip can’t be opened" body={failed} action={{ label: "Try again", icon: "refresh", onClick: () => setTurn(turn + 1) }} />;
  if (!open || !layout) return <EmptyPanel fill kind="loading" title="Looking inside" />;

  const toggle = (row: Row) => setFolders((all) => { const next = new Set(all); if (!next.delete(row.path)) next.add(row.path); return next; });
  const tick = (row: Row) => {
    const which = (row.folder ? row.under : [row.item ?? -1]).filter((i) => items[i] && !items[i]?.why), all = which.every((i) => ticked.has(i));
    setTicked((now) => { const next = new Set(now); for (const i of which) if (all) next.delete(i); else next.add(i); return next; });
  };
  const chosen = items.filter((_, i) => ticked.has(i));
  // The ones the card names already are not listed a second time under it.
  const told = new Set(p.ended && !p.ended.undo ? p.ended.failed.map((one) => one.path) : []);
  const stay = [...items.filter((item) => item.why).map((item) => ({ name: item.path, why: item.why ?? "" })), ...layout.left].filter((one) => !told.has(one.name));

  const warn = (which: readonly Item[]) => { const said = programLine(which.filter((item) => item.program).length, which.length); return said && checked ? <p class="zip-warn"><Icon name="shield" size={14} />{said}</p> : null; };
  const nameFor = (goal: Goal, which: readonly Item[]) => goal.kind === "folder" ? nextFreeName(goal.name, names, "dir") : nextFreeName((which[0]?.path ?? "").split("/").at(-1) ?? "", names);

  const theCard = () => {
    if (p.running) {
      const now = progressWords(p.running.kind, p.running.undo, p.running.finished, p.running.total, p.running.doing);
      return <Card icon="box" title={p.running.stopping ? "Stopping…" : p.running.undo ? "Moving to Trash…" : `${now}…`} acts={<Button size="sm" disabled={p.running.stopping} onClick={p.onStop}>Stop</Button>}>
        <ProgressLine value={p.running.share ?? (p.running.total ? p.running.finished / p.running.total : 0)} label={now} color="var(--ink2)" /></Card>;
    }
    // An Undo that took everything back is said on the card of the zip itself.
    if (p.ended && (!p.ended.undo || p.ended.rest?.length)) {
      const { failed: missed, done, folder, file, undo } = p.ended, said = resultWords(p.ended), bad = missed.length > 0, made = !undo && done.length > 0, again = undoLabel(p.ended);
      return <Card icon={bad ? "warn" : "check"} tone={bad ? "warn" : "ok"} title={said && !/\. /.test(said) ? said.replace(/\.$/, "") : said}
        acts={<>{made && folder !== undefined && folder !== p.folder && <Button size="sm" kind="primary" onClick={() => p.onOpen(folder, file ? "file" : "folder")}>{file ? "Open file" : "Open folder"}</Button>}
          {again && <Button size="sm" disabled={p.busy} onClick={p.onUndo}>{again}</Button>}
          {made && !bad && !p.ended.stopped && <Button size="sm" kind="ghost" disabled={p.busy} onClick={p.onTrash}>Move the zip to Trash</Button>}
          <IconButton icon="x" label="Dismiss" onClick={p.onDismiss} /></>}>
        {bad && <ul class="zip-stay zip-missed" aria-label={failedWords(p.ended)}>{missed.slice(0, 100).map((one) => <li key={one.path}><b>{one.path}</b><span>{one.why}</span></li>)}</ul>}
      </Card>;
    }
    const undone = p.ended?.said;
    if (!items.length) return <Card icon="box" title={stay.length ? "Nothing in it can be unpacked" : "This zip is empty"} sub={stay.length ? undefined : layout.folders.length ? "It holds folders with no files in them." : undefined} />;
    if (!can.length) return <Card icon="lock" tone="warn" title={items.every((item) => item.entry.locked) ? "This zip needs a password" : "Nothing in it can be unpacked"} sub={items.every((item) => item.entry.locked) ? "You can see what it holds, but Mini can’t open zips with a password yet." : items[0]?.why} />;
    if (!canInflate() && can.some((item) => item.entry.method === 8)) return <Card icon="warn" tone="warn" title={PROBLEMS.window} sub="You can still see what it holds." />;
    if (chosen.length) {
      const goal = goalOf(path, layout, chosen, false), name = nameFor(goal, chosen);
      return <Card icon="box" title={`${countFiles(chosen.length)} ticked`} sub={`${goalLine(goal, name)}.`}
        acts={<><Button size="sm" kind="primary" disabled={p.busy} onClick={() => p.onUnpack(open, chosen)}>Unpack {chosen.length.toLocaleString("en-US")}</Button><Button size="sm" kind="ghost" onClick={() => setTicked(new Set())}>Clear</Button></>}>{warn(chosen)}</Card>;
    }
    const goal = goalOf(path, layout, can, true), name = nameFor(goal, can);
    if (here && checked) {
      const said = hereLines(here, p.folder), rest = can.filter((item) => { const state = here.states[items.indexOf(item)]; return state !== "same"; }), nothing = here.fresh + here.changed + here.unsure === 0;
      return <Card icon={nothing ? "check" : "layers"} tone={nothing ? "ok" : undefined} live title={said.title} sub={<>{undone && <>{undone} </>}{said.sub}</>}
        acts={<>{nothing ? here.base !== p.folder && <Button size="sm" kind="primary" onClick={() => p.onOpen(here.base, "folder")}>Open folder</Button>
          : rest.length > 0 && <Button size="sm" kind="primary" disabled={p.busy} onClick={() => p.onUnpack(open, rest, { kind: "add", base: here.base })}>{addLabel({ ...here, fresh: rest.length - here.changed - here.unsure })}</Button>}
          <Button size="sm" kind="ghost" title={`${goalLine(goal, name)}.`} disabled={p.busy} onClick={() => p.onUnpack(open)}>{nothing ? "Unpack again" : "Unpack all"}</Button></>}>{!nothing && warn(rest)}</Card>;
    }
    return <Card icon="box" title={insideLine(layout)} sub={checked ? <>{undone && <>{undone} </>}{goalLine(goal, name)}.</> : "Checking what you have already…"}
      acts={<Button size="sm" kind="primary" disabled={!checked || p.busy} onClick={() => p.onUnpack(open)}>Unpack</Button>}>{warn(can)}</Card>;
  };

  const back = () => { setShown(undefined); requestAnimationFrame(() => list.current?.focus({ preventScroll: true })); };
  if (shown) return <ZipFile open={open} item={shown} copy={p.copy} busy={p.busy} state={stateWords(here?.states[items.indexOf(shown)])} onBack={back} onUnpack={() => { setShown(undefined); p.onUnpack(open, [shown]); }} />;
  return <div class="zip-view">
    {/* The card is drawn anew when the work ends, so how it went was not read out. */}
    <span class="sr-only" role="status">{p.running || !p.ended ? "" : resultWords(p.ended)}</span>
    <div class="zip-top" ref={card}>{theCard()}</div>
    {stay.length > 0 && <Disclosure class="zip-left" title={`${countFiles(stay.length)} ${stay.length === 1 ? "stays" : "stay"} in the zip`}>
      <ul class="zip-stay">{stay.slice(0, 100).map((one, i) => <li key={i}><b>{one.name}</b><span>{one.why}</span></li>)}</ul>
      {stay.length > 100 && <p class="zip-more">And {(stay.length - 100).toLocaleString("en-US")} more.</p>}
    </Disclosure>}
    {items.length >= FILTER_FROM && <label class="search-row zip-find"><Icon name="search" size={14} /><input value={words} placeholder="Filter this zip" aria-label="Filter what is in this zip" onInput={(e) => { setWords(e.currentTarget.value); top.current = 0; if (list.current) list.current.scrollTop = 0; }}
      onKeyDown={(e) => { if (e.key === "Escape" && words && !e.isComposing) { e.preventDefault(); e.stopPropagation(); setWords(""); } else if (e.key === "ArrowDown") { e.preventDefault(); list.current?.focus(); } }} />
      <span class="muted" role="status">{words && countFiles(rows.length)}</span></label>}
    {rows.length > 0 ? <ZipList rows={rows} items={items} states={here?.states} ticked={ticked} cursor={cursor} label="What is in this zip" boxRef={list} top={top}
      onCursor={setCursor} onTick={tick} onToggle={toggle} onClear={() => setTicked(new Set())} onOpen={(row) => { const item = items[row.item ?? -1]; if (item) setShown(item); }} />
      : words && <EmptyPanel size="compact" fill icon="search" title="No matches" body="Try a shorter name." />}
  </div>;
}
