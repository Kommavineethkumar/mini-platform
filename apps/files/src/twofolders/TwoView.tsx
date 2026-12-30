// Two folders side by side. Each side has its own place, order and picks; files go across by drag, button or key as one job with one
// Undo (pick/useJobs.ts), and the two are compared and made to match (CompareView.tsx).
import { Button, Dialog, Field, formatShortcut, Icon, IconButton, Segmented } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api, explain } from "../api";
import type { FileEntry } from "../core";
import type { MoreRow } from "../MoreMenu";
import { failedWords, resultWords, runJob, undoable, undoJob } from "../pick/job";
import { JobLine, JobProgress, pickedWords } from "../pick/PickFoot";
import { leafName } from "../pick/usePicks";
import { steps } from "../pick/useJobs";
import { joinPath, parentPath } from "../policy";
import { CompareView, sideNames, type Looking } from "./CompareView";
import { Divider } from "./Divider";
import { carry, match, takeBack, type Going, type Taken, type Trail } from "./jobs";
import { heldPart, type Kept } from "./keep";
import { cannotCompare, other, type Side, type Step } from "./model";
import { Pane, placeName } from "./Pane";
import { TakenDialog, type Clash } from "./TakenDialog";
import type { TwoNeeds } from "./useTwoFolders";
import { usePane } from "./usePane";
import { useTwoDrag } from "./useTwoDrag";
import "../pick/pick.css";
import "./two.css";

type Verb = "copy" | "move";
const BUSY = "Files is busy with another change. Try again in a moment.";
const typing = (target: EventTarget | null) => target instanceof Element && !!target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");

export function TwoView({ workspace, narrow, jobs, available, compareTwo, keys, mode: last, kept, keep, leave, open, showIn }: TwoNeeds & { mode: { current: "browse" | "compare" }; kept: Kept; keep(kept: Kept): void; leave(): void; open(path: string): void; showIn(path: string): void }) {
  const [side, setSide] = useState<Side>(kept.side), [part, setPart] = useState(heldPart(kept.part));
  const [mode, setMode] = useState(last.current);
  last.current = mode;
  const [asking, setAsking] = useState<{ verb: Verb; from: Side; items: FileEntry[]; folder: string; clashes: Clash[] }>();
  const [naming, setNaming] = useState<{ side: Side; folder: string; was?: FileEntry }>();
  const refuse = (words: string) => mini.ui.toast(words);
  const changed = useRef(() => {});
  const left = usePane("left", true, workspace, refuse, () => changed.current()), right = usePane("right", true, workspace, refuse, () => changed.current());
  const panes = { left, right }, pane = panes[side], across = panes[other(side)];
  const root = useRef<HTMLDivElement>(null), lists = useRef<Record<Side, HTMLElement | null>>({ left: null, right: null });

  // Where it was the last time.
  const ready = useRef(false);
  useLayoutEffect(() => { left.go(kept.left.path, kept.left.order); right.go(kept.right.path, kept.right.order); }, []);
  useEffect(() => {
    if (!ready.current) { ready.current = true; return; }
    keep({ on: true, left: { path: left.path, order: left.order }, right: { path: right.path, order: right.order }, part, side });
  }, [left.path, left.order, right.path, right.order, part, side]);

  // The keyboard goes to a list once it is on the page.
  const wanted = useRef<Side | undefined>(kept.side);
  const focus = (to: Side) => { wanted.current = to; setSide(to); if (lists.current[to]) { wanted.current = undefined; lists.current[to]?.focus({ preventScroll: true }); } };
  useEffect(() => { const to = wanted.current; if (to && lists.current[to]) { wanted.current = undefined; lists.current[to]?.focus({ preventScroll: true }); } });

  // ---- What differs ----
  const [looking, setLooking] = useState<Looking>({ state: "looking" });
  const flight = useRef<{ again: boolean }>(), comparing = mode === "compare", live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const at = useRef({ left: left.path, right: right.path, comparing });
  at.current = { left: left.path, right: right.path, comparing };
  const compare = () => {
    if (!at.current.comparing || !live.current) return;
    // One at a time: it reads files. What changes meanwhile is looked at right after.
    if (flight.current) { flight.current.again = true; return; }
    const { left, right } = at.current, no = cannotCompare(left, right);
    if (no) { setLooking({ state: "no", why: no }); return; }
    setLooking((was) => ({ state: "looking", ...(was.state === "done" && was.compared.left === left && was.compared.right === right ? { before: was.compared } : {}) }));
    const mine = { again: false };
    flight.current = mine;
    void api.compareFolders(left, right).then((compared): Looking => ({ state: "done", compared }), (error): Looking => ({ state: "no", why: explain(error), again: true })).then((next) => {
      flight.current = undefined;
      if (!live.current) return;
      if (mine.again || at.current.left !== left || at.current.right !== right) { compare(); return; }
      setLooking(next);
    });
  };
  useEffect(compare, [comparing, left.path, right.path]);
  const running = !!jobs.running;
  changed.current = () => { if (!running) compare(); };
  // A job ended, done or taken back: both sides are read again.
  const ran = useRef(false);
  useEffect(() => {
    if (running) { ran.current = true; return; }
    if (!ran.current) return;
    ran.current = false;
    left.read(); right.read(); compare();
  }, [running]);

  // ---- Jobs ----
  const free = () => { if (!available() || jobs.running) { mini.ui.toast(BUSY); return false; } return true; };
  const go = (verb: Verb, from: Side, items: FileEntry[], folder: string, taken: ReadonlyMap<string, Taken>) => {
    if (!free()) return;
    let trail: Trail = [];
    const going: Going[] = items.map((item) => ({ path: item.path, kind: item.kind, size: item.size, ...(taken.has(item.path) ? { taken: taken.get(item.path) } : {}) }));
    panes[from].picks.clear();
    jobs.start({ owner: "", kind: verb, total: going.filter((item) => item.taken !== "skip").length,
      run: async (watch) => { const out = await carry(verb, going, folder, api, watch); ({ trail } = out); return out.result; }, back: (job, watch) => takeBack(job, trail, watch) });
  };
  /** Files of one side go to `folder`. A taken name is asked about first; nothing is replaced on its own account. */
  const send = async (verb: Verb, from: Side, items: FileEntry[], folder: string) => {
    if (!items.length) { mini.ui.toast(`Pick something to ${verb} first.`); return; }
    if (!free()) return;
    const inside = items.find((item) => item.kind === "dir" && (folder === item.path || folder.startsWith(`${item.path}/`)));
    if (inside) { mini.ui.toast(`“${leafName(inside.path)}” can't go into itself. Open another folder on the other side.`); return; }
    const here = items.every((item) => parentPath(item.path) === folder);
    if (here && verb === "move") { mini.ui.toast("Both sides show the same folder. Open another one to move files there."); return; }
    // A copy beside the original gets a number, as everywhere in Files.
    if (here) { go(verb, from, items, folder, new Map(items.map((item) => [item.path, "both"]))); return; }
    let there: FileEntry[];
    try { there = (await api.list(folder, true)).entries; } catch (error) { mini.ui.toastError(explain(error)); return; }
    if (!live.current) return;
    const names = new Map(there.map((entry) => [entry.name.normalize("NFC").toLowerCase(), entry]));
    const clashes = items.flatMap((item): Clash[] => { const old = names.get(leafName(item.path).normalize("NFC").toLowerCase()); return old ? [{ path: item.path, kind: item.kind, size: item.size, mtime: item.mtime, there: old, ...(old.kind !== item.kind || old.blocked || item.path.startsWith(`${old.path}/`) ? { noReplace: true as const } : {}) }] : []; });
    if (clashes.length) setAsking({ verb, from, items, folder, clashes }); else go(verb, from, items, folder, new Map());
  };
  const sendAcross = (verb: Verb) => void send(verb, side, pane.chosen(), across.path);
  const toTrash = (from: Side, items: FileEntry[]) => {
    if (!items.length || !free()) return;
    panes[from].picks.clear();
    jobs.start({ owner: "", kind: "trash", total: items.length, run: (watch) => runJob("trash", items.map(({ path }) => ({ path })), undefined, steps, watch), back: (job, watch) => undoJob(job, steps, watch) });
  };
  const makeMatch = (todo: Step[]) => {
    if (!free()) return;
    let trail: Trail = [];
    jobs.start({ owner: "", kind: todo.some((step) => step.kind === "copy") ? "copy" : "trash", total: todo.length,
      run: async (watch) => { const out = await match(todo, api, watch); ({ trail } = out); return out.result; }, back: (job, watch) => takeBack(job, trail, watch) });
  };
  const undo = () => { if (jobs.ended && undoable(jobs.ended.result).length && free()) jobs.undo(); };

  const swap = () => {
    const [a, b] = [{ path: left.path, order: left.order }, { path: right.path, order: right.order }];
    left.go(b.path, b.order); right.go(a.path, a.order);
  };
  const openEntry = (from: Side, entry: FileEntry) => { if (entry.kind === "dir") panes[from].go(entry.path); else if (entry.blocked) refuse(entry.blockReason ?? "This file is protected."); else open(entry.path); };

  // ---- Keys ----
  const mod = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;
  /** What a list does with a key before it moves about in it. */
  const listKey = (e: KeyboardEvent): boolean => {
    const act = e.key === "F5" || (e.key === "Enter" && mod(e) && !e.shiftKey) ? () => sendAcross("copy") : e.key === "F6" || (e.key === "Enter" && mod(e) && e.shiftKey) ? () => sendAcross("move")
      : (e.key === "Delete" && !mod(e)) || (e.key === "Backspace" && mod(e)) ? () => toTrash(side, pane.chosen())
      : e.key === "F2" ? () => { const [one] = pane.chosen(); if (one) setNaming({ side, folder: pane.path, was: one }); } : undefined;
    if (!act) return false;
    e.preventDefault();
    if (!e.repeat) act();
    return true;
  };
  const hears = useRef((_: KeyboardEvent) => {});
  hears.current = (e) => {
    if (e.defaultPrevented || e.isComposing || typing(e.target) || document.querySelector('[aria-modal="true"]')) return;
    const letter = e.key.toLowerCase();
    if (mod(e) && !e.shiftKey && !e.altKey && letter === "z") { if (jobs.ended && undoable(jobs.ended.result).length) { e.preventDefault(); if (!e.repeat) undo(); } return; }
    // Keys of the usual view, which is not on the page: they would open something behind this one.
    if ((e.key === "/" && !mod(e)) || (mod(e) && !e.altKey && (letter === "p" || (letter === "z" && e.shiftKey)))) e.preventDefault();
    if (mod(e) && !e.shiftKey && !e.altKey && letter === "n") { e.preventDefault(); if (!e.repeat && mode === "browse") setNaming({ side, folder: pane.path }); }
  };
  // On the document, so before Files' own keys, which stand on the window.
  useEffect(() => { const heard = (e: KeyboardEvent) => hears.current(e); document.addEventListener("keydown", heard); return () => document.removeEventListener("keydown", heard); }, []);

  const drag = useTwoDrag({ lists, drop: (held, folder, copy) => void send(copy ? "copy" : "move", held.side, held.items, folder), openIn: (to, folder) => panes[to].go(folder), showSide: setSide });
  const names = { left: placeName(left.path), right: placeName(right.path) }, to = sideNames(left.path, right.path), dest = to[other(side)], arrow = side === "left" ? "right" : "left";
  const same = left.path === right.path, picked = pane.picks.picked, said = pickedWords(picked), ended = jobs.ended?.result;

  const rowMenu = (from: Side) => (entry: FileEntry): MoreRow[][] => {
    const me = panes[from], many = me.picks.has(entry.path) && me.picks.picked.length > 1, items = many ? me.picks.picked.length : 1, all = () => (many ? me.chosen() : [entry]), there = to[other(from)], what = many ? ` ${items} items` : "";
    if (entry.blocked) return [[{ key: "blocked", label: "Protected", icon: "lock", sub: entry.blockReason, disabled: true, onSelect: () => {} }]];
    return [
      [{ key: "open", label: "Open", icon: entry.kind === "dir" ? "folder" : "file", onSelect: () => openEntry(from, entry) },
        ...(entry.kind === "dir" ? [{ key: "open-other", label: `Open on the ${other(from)}`, icon: other(from), onSelect: () => { panes[other(from)].go(entry.path); if (narrow) setSide(other(from)); } }] : [])],
      [{ key: "copy", label: `Copy${what} to ${there}`, icon: "copy", shortcut: "F5", disabled: running || same, onSelect: () => void send("copy", from, all(), panes[other(from)].path) },
        { key: "move", label: `Move${what} to ${there}`, icon: "move", shortcut: "F6", disabled: running || same, onSelect: () => void send("move", from, all(), panes[other(from)].path) }],
      [{ key: "rename", label: "Rename", icon: "edit", shortcut: "F2", disabled: running || many, onSelect: () => setNaming({ side: from, folder: me.path, was: entry }) },
        { key: "trash", label: `Move${what} to Trash`, icon: "trash", disabled: running, onSelect: () => toTrash(from, all()) }],
    ];
  };
  const more = (from: Side): MoreRow[][] => [
    [{ key: "new-folder", label: "New folder", icon: "plus", shortcut: formatShortcut("Mod+N"), onSelect: () => setNaming({ side: from, folder: panes[from].path }) },
      { key: "same", label: `Show this folder on the ${other(from)} too`, icon: other(from), disabled: same, onSelect: () => panes[other(from)].go(panes[from].path) },
      { key: "show", label: "Close, and stay in this folder", icon: "folder", onSelect: () => showIn(panes[from].path) }],
    [{ key: "keys", label: "Keyboard shortcuts", icon: "keyboard", onSelect: keys }],
  ];
  const draw = (one: Side) => <Pane key={one} pane={panes[one]} active={side === one} over={drag.over && (drag.over.side === undefined || drag.over.side === one) ? drag.over.folder : undefined}
    open={(entry) => openEntry(one, entry)} keyed={listKey} focus={focus} activate={setSide} rowMenu={rowMenu(one)} more={more(one)} listRef={(el) => { lists.current[one] = el; }}
    drag={(entry) => drag.row(one, entry, () => panes[one].picks.has(entry.path) ? panes[one].chosen() : [entry])} />;

  return <div class={`two${narrow ? " narrow" : ""}`} ref={root} data-mini-region="two-folders" data-mini-region-label="Two folders" {...drag.on}>
    <header class="two-top" data-mini-region="toolbar" data-mini-region-label="Toolbar">
      <Segmented label="What to show" value={mode} onChange={setMode} items={[{ value: "browse", label: "Browse" }, { value: "compare", label: "Compare" }]} />
      <span class="toolbar-grow" />
      <Button size="sm" kind="ghost" onClick={swap}>Swap sides</Button>
      <IconButton icon="x" label="Close two folders" onClick={leave} />
    </header>
    {narrow && !comparing && <div class="two-switch"><Segmented kind="choice" label="Folder to show" value={side} onChange={setSide} items={(["left", "right"] as const).map((value) => ({ value, label: <span class="two-tab" data-two-side={value} data-two-drop={panes[value].path} data-two-over={drag.over?.side === value && value !== side ? "" : undefined}><Icon name="folder" size={13} /><b>{to[value]}</b></span> }))} /></div>}
    {comparing ? <CompareView looking={looking} left={left.path} right={right.path} narrow={narrow} busy={running} onAgain={compare} onGo={makeMatch} onOpen={open} compareTwo={compareTwo} />
      : <div class="two-body" style={{ "--two-part": part }}>{narrow ? draw(side) : <>{draw("left")}<Divider part={part} onPart={setPart} names={[names.left, names.right]} />{draw("right")}</>}</div>}
    <div class="two-under">
      <span class="sr-only" role="status">{running ? "" : ended ? resultWords(ended) + (ended.failed.length ? ` ${failedWords(ended)}.` : "") : !comparing && picked.length ? `${said.count} on the ${side}.` : ""}</span>
      {jobs.running ? <JobProgress job={jobs.running} onStop={jobs.stop} /> : ended && <JobLine job={ended} busy={running} onUndo={undo} onDismiss={() => { jobs.dismiss(); focus(side); }} />}
      {!comparing && !running && picked.length > 0 && <fieldset class="two-act" aria-label="Picked items" data-from={side}>
        <span class="two-count"><strong>{said.count}</strong>{said.size && <span class="muted">{said.size}</span>}</span>
        <Button kind="primary" disabled={same} title={same ? "Both sides show the same folder" : formatShortcut("F5")} onClick={() => sendAcross("copy")}><Icon name="copy" size={14} /><span class="two-to">Copy to {dest}</span><Icon name={arrow} size={14} /></Button>
        <Button disabled={same} title={same ? "Both sides show the same folder" : formatShortcut("F6")} onClick={() => sendAcross("move")}><span class="two-to">Move to {dest}</span><Icon name={arrow} size={14} /></Button>
        <IconButton icon="trash" label="Move to Trash" onClick={() => toTrash(side, pane.chosen())} />
        <IconButton icon="x" label="Let go of picked items" onClick={() => { pane.picks.clear(); focus(side); }} />
      </fieldset>}
    </div>
    {drag.layer}
    {asking && <TakenDialog verb={asking.verb === "copy" ? "Copy" : "Move"} clashes={asking.clashes} folder={asking.folder} rest={asking.items.length - asking.clashes.length} onClose={() => setAsking(undefined)}
      onGo={(taken) => { const { verb, from, items, folder } = asking; setAsking(undefined); go(verb, from, items, folder, taken); }} />}
    {naming && <NameSheet was={naming.was} place={placeName(naming.folder)} onClose={() => setNaming(undefined)} onGo={async (name) => {
      if (!available() || jobs.running) throw new Error(BUSY);
      const path = naming.was ? (await api.rename(naming.was.path, name)).path : (await api.createFolder(joinPath(naming.folder, name))).path;
      setNaming(undefined); panes[naming.side].read(); panes[naming.side].setCursor(path); if (same) across.read(); focus(naming.side);
    }} />}
  </div>;
}

function NameSheet({ was, place, onGo, onClose }: { was?: FileEntry; place: string; onGo(name: string): Promise<void>; onClose(): void }) {
  const [name, setName] = useState(was?.name ?? ""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const verb = was ? "Rename" : "Create folder", ready = !!name.trim() && name !== was?.name && !busy;
  const go = () => { if (!ready) return; setBusy(true); setError(""); onGo(name.trim()).catch((e) => { setError(explain(e)); setBusy(false); }); };
  return <Dialog title={was ? `Rename ${was.name}` : `New folder in ${place}`} width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={go}>{verb}</Button></>}>
    <Field label="Name" value={name} onInput={(v) => { setName(v); setError(""); }} error={error || undefined} autoFocus onEnter={go} />
  </Dialog>;
}
