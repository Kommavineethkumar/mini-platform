// Files to come back to (Labs, `labsFlags`): App hands this the folder on screen; it answers with the rows of the menus, the small mark on a
// row, the line over an open file, the “Mark…” panel and the page of everything that is marked. Off, nothing is read and none of it exists.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { homeDates, homeWeek } from "@mini/types/region";
import { Button, Popover } from "@mini/kit";
import { midnight } from "../finder/dates";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { dueWords, fullDay, isNear, type Clock } from "./day";
import type { PageHeld, PageHost } from "./MarkedPanel";
import type { MarkFormProps } from "./MarkForm";
import { MarkShape } from "./MarkShape";
import { addLately, cleanDraft, countInside, FLAGS_KEY, inTrash, LATELY_KEY, leaf, MARK_PREFIX, markWords, nameOf, NAMES_KEY, NAMES_UNREAD, namesOver, readLately, readNames, short, type Draft, type Mark, type Names } from "./model";
import { changeMarks, changeValue, loadMarks, type Batch, type Change, type Said } from "./store";
import "./flags.css";

const MarkedPanel = lazyPanel(() => import("./MarkedPanel").then((m) => m.MarkedPanel));
const MarkForm = lazyPanel<MarkFormProps>(() => import("./MarkForm").then((m) => m.MarkForm));
/** On the line that says a file was marked or done. Its own words, so it is never taken for the Undo of a move. */
const UNDO_MARK = "Undo mark";
const WIDTH = 320, HEIGHT = 400;

export interface FlagItem { path: string; kind: string; size?: number }
export interface FlagNeeds {
  folder: string;
  workspace: string | undefined;
  narrow: boolean;
  /** Narrow, and the file covers the list. */
  covered: boolean;
  selection: string | null;
  /** The open folder's own list: a new one each time it was read. */
  entries: readonly { path: string; kind: string; size: number }[];
  /** Another panel took the list's place. */
  taken: boolean;
  makeRoom: () => void;
  open: (path: string, kind: string) => void;
  /** Go to the folder it is in, with it chosen in the list. */
  show: (path: string) => void;
  openTrash: () => void;
}
export interface Flags {
  /** “Mark…” for a file or folder: from the menu of its own row, or of a button (the file's or the folder's More). */
  rows: (path: string, kind: string, from?: "row" | "button") => MoreRow[];
  /** “Marked”, in the folder's menu: only when something is. */
  folderRows: MoreRow[];
  /** For several picked items; left out while the switch is off. `done` lets go of them. */
  many?: (items: readonly FlagItem[], done: () => void) => void;
  /** The mark on a row of the list. */
  row: (path: string) => ComponentChildren;
  /** How many marked things a folder holds, for its row. */
  inside: (path: string) => ComponentChildren;
  /** Over the open file. */
  line: (path: string | null) => ComponentChildren;
  panel: ComponentChildren;
  layer: ComponentChildren;
  /** Give the list its place back. True when the page was open. */
  leave: () => boolean;
}

interface Asking { items: FlagItem[]; at: { x: number; y: number; up: boolean }; done?: () => void; workspace: string | undefined }
const localeNow = () => homeDates() || undefined;
/** The time, read again as a new day begins: "tomorrow" becomes "today" while Files is open. */
function useClock(on: boolean): Clock {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const again = () => setNow((was) => midnight(was) === midnight(Date.now()) ? was : Date.now());
    again();
    const timer = setTimeout(again, midnight(Date.now(), 1) - Date.now() + 500);
    document.addEventListener("visibilitychange", again);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", again); };
  }, [on, now]);
  return useMemo(() => ({ now, firstDay: homeWeek().first, locale: localeNow() }), [now]);
}
const batch: Batch = (checks, entries, deleteKeys, expectedWorkspace) => mini.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys, ...(expectedWorkspace ? { expectedWorkspace } : {}) }).then((r) => r?.swapped, () => undefined);
const NOTHING: ReadonlyMap<string, Mark> = new Map();

export function useFlags(needs: FlagNeeds): Flags {
  const on = useLabSwitch(FLAGS_KEY), clock = useClock(on), { folder, workspace, taken } = needs;
  const [kept, setKept] = useState<{ workspace: string | undefined; marks: ReadonlyMap<string, Mark>; names: Names; lately: Draft[] }>();
  const [asking, setAsking] = useState<Asking>(), [shown, setShown] = useState<{ at: string }>();
  const now = useRef(needs), held = useRef<PageHeld>({ by: "day" }), undoable = useRef<{ changes: Change[]; workspace: string | undefined }>();
  now.current = needs;
  const own = on && kept?.workspace === workspace ? kept : undefined, marks = own?.marks ?? NOTHING, names = own?.names ?? {};
  const marksNow = useRef(marks);
  marksNow.current = marks;

  // ---- what is kept
  const reads = useRef(0);
  const read = async () => {
    const turn = ++reads.current, at = mini.context?.workspace;
    try {
      const [all, called, lately] = await Promise.all([loadMarks(mini.kv, at), mini.kv.get(NAMES_KEY, at), mini.kv.get(LATELY_KEY, at)]);
      if (turn === reads.current && at === mini.context?.workspace) setKept({ workspace: at, marks: all, names: readNames(called), lately: readLately(lately) });
    } catch { /* Nothing shows as marked. A change is still refused where a mark is, so none is written over. */ }
  };
  useEffect(() => {
    if (!on) { reads.current++; setKept(undefined); setAsking(undefined); setShown(undefined); undoable.current = undefined; return; }
    void read();
    let timer = 0;
    // Another window, or the worker taking marks along with a file that moved.
    const off = mini.on("storage.changed", (e) => {
      const { workspace: of, key } = (e ?? {}) as { workspace?: string; key?: string };
      if (typeof key !== "string" || !(key.startsWith(MARK_PREFIX) || key === NAMES_KEY || key === LATELY_KEY) || (of && of !== mini.context?.workspace)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void read(), 80);
    });
    return () => { off(); window.clearTimeout(timer); reads.current++; };
  }, [on, workspace]);
  useEffect(() => { setAsking(undefined); undoable.current = undefined; }, [workspace]);

  const change = async (changes: Change[]): Promise<Said[]> => {
    const at = mini.context?.workspace, out = await changeMarks(mini.kv, at, changes, batch);
    if (at === mini.context?.workspace) {
      setKept((k) => {
        if (!k || k.workspace !== at) return k;
        const next = new Map(k.marks);
        out.forEach((said, i) => { const c = changes[i]; if (said !== "done" || !c) return; if (c.next) next.set(c.path, c.next); else next.delete(c.path); });
        return { ...k, marks: next };
      });
      if (out.includes("unread")) mini.ui.toastError("There is a mark here already that Files cannot read. It was left as it is. An update of Mini, or a backup, may bring it back.");
      else if (out.includes("failed")) mini.ui.toastError(out.includes("done") ? "Files could not save some of the marks. Try those again." : "Files could not save the mark. Try again.");
      else if (out.includes("changed")) { mini.ui.toast(out.includes("done") ? "Some marks had changed meanwhile and were left as they are." : "That mark had changed meanwhile, so it was left as it is."); void read(); }
    }
    return out;
  };
  const did = (changes: Change[], out: Said[], words: string) => {
    const done = changes.filter((_, i) => out[i] === "done");
    if (!done.length) return false;
    undoable.current = { changes: done, workspace: mini.context?.workspace };
    mini.ui.toast(words, UNDO_MARK);
    return true;
  };
  useEffect(() => on ? mini.on("command", ({ name, args }) => {
    if (name !== "toast.action" || (args as { action?: unknown } | undefined)?.action !== UNDO_MARK) return;
    const last = undoable.current;
    undoable.current = undefined;
    if (!last || last.workspace !== mini.context?.workspace) { mini.ui.toast("There is no mark left to undo here."); return; }
    void change(last.changes.map((c) => ({ path: c.path, was: c.next, next: c.was }))).then((out) => { if (!out.some((s) => s !== "done")) mini.ui.toast(last.changes.length === 1 ? "The mark is as it was." : "The marks are as they were."); });
  }) : undefined, [on]);

  // ---- marking
  const mark = (items: readonly FlagItem[], draft: Draft, done?: () => void) => {
    const clean = cleanDraft(draft), at = Date.now();
    const changes = items.map((item): Change => ({ path: item.path, was: marksNow.current.get(item.path), next: { path: item.path, kind: item.kind === "dir" ? "dir" : "file", ...clean, at, ...(item.kind !== "dir" && item.size !== undefined ? { size: item.size } : {}) } }));
    setAsking(undefined);
    void change(changes).then((out) => {
      const n = out.filter((s) => s === "done").length, said = nameOf(clean.mark, names);
      if (!did(changes, out, n === 1 && items.length === 1 ? `Marked ${short(items[0]?.path ?? "")}: ${said}` : `Marked ${n.toLocaleString("en-US")} ${n === 1 ? "item" : "items"}: ${said}`)) return;
      done?.();
      const lately = (value: unknown) => addLately(readLately(value), clean);
      setKept((k) => k && { ...k, lately: lately(k.lately) });
      changeValue(mini.kv, mini.context?.workspace, LATELY_KEY, lately).catch(() => {});
    });
  };
  const unmark = (path: string) => {
    const was = marksNow.current.get(path);
    setAsking(undefined);
    if (was) { const changes = [{ path, was, next: undefined }]; void change(changes).then((out) => did(changes, out, `${short(path)} is done`)); }
  };
  const setNames = (next: Names) => {
    const clean = readNames({ names: next });
    setKept((k) => k && { ...k, names: clean });
    changeValue(mini.kv, mini.context?.workspace, NAMES_KEY, (was) => namesOver(was, clean)).catch((e: unknown) => { mini.ui.toastError((e as Error)?.message === NAMES_UNREAD ? NAMES_UNREAD : "Files could not save the names. Try again."); void read(); });
  };
  /** Under the row it is about, over it when there is no room, else by the button that was pressed. */
  const place = (el: Element | null | undefined): Asking["at"] => {
    const box = el?.getBoundingClientRect();
    if (!box) return { x: window.innerWidth / 2 - WIDTH / 2, y: 80, up: false };
    const up = box.bottom + HEIGHT > window.innerHeight && box.top > HEIGHT, wide = box.width > WIDTH / 2;
    return { x: wide ? box.left + 24 : Math.max(8, box.right - WIDTH), y: up ? box.top - 4 : box.bottom + 4, up };
  };
  const ask = (items: FlagItem[], by: Element | null | undefined, done?: () => void) => setAsking({ items, at: place(by), ...(done ? { done } : {}), workspace });
  const sizeOf = (path: string) => now.current.entries.find((e) => e.path === path)?.size;
  // The menu has just closed and given the keyboard back to where it was: for a button's menu, to the button.
  const askFor = (path: string, kind: string, from: "row" | "button") => {
    const row = from === "row" ? [...document.querySelectorAll<HTMLElement>(".file-list [data-flip-key]")].find((el) => el.dataset.flipKey === path) : undefined;
    ask([{ path, kind, size: marks.get(path)?.size ?? sizeOf(path) }], row ?? document.activeElement);
  };

  // ---- the page
  const here = JSON.stringify([workspace, folder]), open = on && !taken && shown?.at === here && !!own;
  useEffect(() => { if (shown && (shown.at !== here || taken)) setShown(undefined); }, [here, shown, taken]);
  const isOpen = useRef(false);
  isOpen.current = open;
  const [leave] = useState(() => () => { if (isOpen.current) setShown(undefined); return isOpen.current; });
  // Back from a file in a narrow pane: to the row that opened it.
  const wasCovered = useRef(needs.covered);
  useLayoutEffect(() => {
    if (open && wasCovered.current && !needs.covered) (document.querySelector<HTMLElement>('.flags-page [aria-current="true"]') ?? document.querySelector<HTMLElement>(".flags-page .flag-open"))?.focus({ preventScroll: true });
    wasCovered.current = needs.covered;
  }, [needs.covered]);

  const inside = useMemo(() => countInside(marks.values()), [marks]);
  const count = useMemo(() => { let n = 0; for (const path of marks.keys()) if (!inTrash(path)) n++; return n; }, [marks]);
  if (!on) return { rows: () => [], folderRows: [], row: () => null, inside: () => null, line: () => null, panel: null, layer: null, leave };

  const page: PageHost | undefined = open ? {
    held: held.current, marks, names, clock, narrow: needs.narrow, covered: needs.covered, selection: needs.selection, listed: needs.entries, change, setNames,
    here: () => { if (workspace !== mini.context?.workspace) throw new Error("The workspace changed. Open this again from the folder you want."); },
    open: (m) => { if (m.kind === "dir") setShown(undefined); now.current.open(m.path, m.kind); },
    show: (m) => { setShown(undefined); now.current.show(m.path); },
    edit: (m, at) => ask([m], at),
    openTrash: () => now.current.openTrash(),
    close: () => {
      setShown(undefined);
      setTimeout(() => document.querySelector<HTMLElement>('.files [aria-haspopup="menu"][aria-label="More"]')?.focus({ preventScroll: true }), 0);
    },
  } : undefined;
  const one = asking?.items.length === 1 ? asking.items[0] : undefined, had = one && marks.get(one.path);
  return {
    leave,
    rows: (path, kind, from = "row") => path && own ? [{ key: "mark", label: marks.has(path) ? "Change mark…" : "Mark…", icon: "flag", onSelect: () => askFor(path, kind, from) }] : [],
    folderRows: count ? [{ key: "marked", label: "Marked", icon: "flag", sub: count.toLocaleString("en-US"), onSelect: () => { needs.makeRoom(); setShown({ at: here }); } }] : [],
    many: own ? (items, done) => ask([...items], document.activeElement, done) : undefined,
    row(path) {
      const m = marks.get(path);
      if (!m) return null;
      const words = markWords(m, names, clock);
      return <span class="flag-on" title={words}><span class="sr-only">, marked {words}, </span><MarkShape mark={m.mark} />{m.day && isNear(m.day, clock.now) && <span class="flag-due" aria-hidden="true">{dueWords(m.day, clock)}</span>}</span>;
    },
    inside(path) {
      const n = inside.get(path);
      return n ? <span class="row-meta" title={`${n.toLocaleString("en-US")} marked in this folder`}>{n.toLocaleString("en-US")} marked</span> : null;
    },
    line(path) {
      const m = path ? marks.get(path) : undefined;
      if (!m) return null;
      return <fieldset class="flag-line" aria-label="Mark" data-mini-region="preview/mark" data-mini-region-label="Mark">
        <MarkShape mark={m.mark} size={12} /><p><strong>{nameOf(m.mark, names)}</strong>{m.day && <span class="flag-line-day" title={fullDay(m.day, clock)}>{dueWords(m.day, clock)}</span>}{m.words && <bdi>{m.words}</bdi>}</p>
        <Button size="sm" kind="ghost" haspopup="dialog" onClick={(e) => ask([m], e.currentTarget as HTMLElement)}>Change</Button>
        <Button size="sm" onClick={() => { unmark(m.path); setTimeout(() => document.querySelector<HTMLElement>('.preview-head [aria-haspopup="menu"]')?.focus({ preventScroll: true }), 0); }}>Done</Button></fieldset>;
    },
    panel: page && <MarkedPanel key={workspace} host={page} />,
    layer: asking && asking.workspace === workspace && own && <Popover key={asking.items[0]?.path} {...asking.at} width={WIDTH} role="dialog" modal label={one ? `Mark ${leaf(one.path)}` : "Mark the picked items"} onClose={() => setAsking(undefined)}>
      <MarkForm about={one ? leaf(one.path) : `${asking.items.length.toLocaleString("en-US")} items`} now={had} replaced={one ? 0 : asking.items.filter((i) => marks.has(i.path)).length} lately={own.lately} names={names} clock={clock}
        onMark={(draft) => mark(asking.items, draft, asking.done)} onDone={had ? () => unmark(had.path) : undefined} onNames={setNames} /></Popover>,
  };
}
