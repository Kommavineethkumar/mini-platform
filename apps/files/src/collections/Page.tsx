// Collections (Labs): the page of one. It stands where the file list stands, so a file opens beside it. What was added by hand keeps the
// order it was given; what the rules find is looked for again while it is open. One that is no longer there says so, and is found again here.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, Field, Icon, IconButton, Popover, Segmented, Select, Spinner, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { fileIcon, formatBytes, relativeTime } from "../core";
import type { Clock } from "../finder/dates";
import { kindOf, kindWord, type FileFact } from "../finder/model";
import { fold } from "../finder/words";
import { carriedFile } from "../drag/useCarry";
import { carryImage } from "../drag/sheet";
import { FolderPicker } from "../FolderPicker";
import type { Names } from "../flags/model";
import { seek, type Trail } from "../flags/seek";
import { useRowMenu } from "../handoff/useRowMenu";
import { MoreMenu, type MoreRow } from "../MoreMenu";
import { undoLabel } from "../pick/job";
import { AddFiles } from "./AddFiles";
import { Cover, Leaf } from "./Cover";
import type { List } from "./gather";
import { fileName, listOf, type ListKind } from "./list";
import { asMark, lookAtItems, rowsOf, type Now } from "./look";
import { COLLECTIONS_KEY, countWords, follow, holds, inOrder, inTrash, leaf, MAX_NOTE, place, placeOf, plural, setNote, short, sortOf, sortRows, SORTS, type Adding, type Collection, type Row, type SortId } from "./model";
import { rulesWords } from "./rules";
import { copyAll, saveList, whole, zipAll } from "./run";
import type { Acts, Wired } from "./useCollections";

/** What stays as it was while Files is open. */
export interface PageHeld { query: string; /** Files are being chosen for it, so the workspace is looked through. */ choosing?: boolean }
export interface PageHost {
  c: Collection;
  held: PageHeld;
  clock: Clock;
  names: Names;
  /** What its rules find now; left out while that is not known. */
  found?: readonly FileFact[];
  files?: readonly FileFact[];
  looking: boolean;
  /** Not every folder was looked through. */
  partial: boolean;
  listed: unknown;
  narrow: boolean;
  covered: boolean;
  selection: string | null;
  folder: string;
  workspace: string | undefined;
  acts: Acts;
  list: List;
  wired: () => Wired | undefined;
  /** Look through the workspace again, or for the first time. */
  want: (now?: boolean) => void;
  /** These are being dragged: the pockets of the other collections come up. */
  lift: (items: readonly Adding[]) => void;
  /** What the keys are on, or what is picked, for the details beside the preview. */
  spot: (rows: readonly Row[]) => void;
  open: (row: Pick<Row, "path" | "kind">) => void;
  show: (path: string) => void;
  openTrash: () => void;
  back: () => void;
}
const ROWS = 200, STALE_MS = 4000, MARK = "application/x-mini-files-collect";
const NONE: readonly FileFact[] = [], NO_ROWS: readonly Row[] = [];

export function Page({ host }: { host: PageHost }) {
  const { c, held, acts, clock, narrow } = host;
  const [query, setQuery] = useState(held.query), [picked, setPicked] = useState<ReadonlySet<string>>(new Set()), [cursor, setCursor] = useState<string>(), [more, setMore] = useState(ROWS), [seen, setSeen] = useState<ReadonlyMap<string, Now>>(new Map());
  const [trails, setTrails] = useState<ReadonlyMap<string, Trail>>(new Map()), [seeking, setSeeking] = useState<readonly string[]>([]), [noting, setNoting] = useState<{ row: Row; x: number; y: number }>(), [choosing, setChoosing] = useState(false), [copying, setCopying] = useState<Row[]>(), [drop, setDrop] = useState<string | null>(), [said, setSaid] = useState("");
  held.query = query; held.choosing = choosing;
  const box = useRef<HTMLElement>(null), now = useRef(host), live = useRef(true), known = useRef(new Map<string, Now>()), dragged = useRef<readonly string[]>([]);
  now.current = host;
  useEffect(() => () => { live.current = false; held.choosing = false; }, []);

  // ---- are they still there, and how are they now
  const [turn, setTurn] = useState(0), lookedAt = useRef(0), paths = useMemo(() => c.items.filter((i) => !i.auto).map((i) => i.path).sort().join("\n"), [c.items]);
  useEffect(() => {
    let stopped = false;
    const fresh = Date.now() - lookedAt.current > STALE_MS || turn > 0, todo = now.current.c.items.filter((i) => !i.auto && (fresh || !known.current.has(i.path)));
    if (fresh) lookedAt.current = Date.now();
    void lookAtItems(todo, now.current.list, async () => new Set((await api.trash()).items.map((t) => t.id)), () => stopped, (part) => {
      for (const [path, one] of part) known.current.set(path, one);
      setSeen(new Map(known.current));
      // Quietly kept right: how big a file is now, and a name that only changed its capital letters.
      const sizes = new Map([...part].flatMap(([path, one]) => { const was = now.current.c.items.find((i) => i.path === path); return one.size !== undefined && was && was.size !== one.size ? [[path, one.size] as const] : []; })), renamed = new Map([...part].flatMap(([path, one]) => one.renamed ? [[path, one.renamed] as const] : []));
      if (sizes.size || renamed.size) void now.current.acts.change(now.current.c.id, (at) => { const next = { ...at, items: at.items.map((i) => sizes.has(i.path) ? { ...i, size: sizes.get(i.path) } : i) }; return renamed.size ? follow(next, (p) => renamed.get(p) ?? p) ?? next : next; });
    });
    return () => { stopped = true; };
  }, [paths, turn]);
  const first = useRef(host.listed);
  useEffect(() => { if (first.current !== host.listed) { first.current = host.listed; if (Date.now() - lookedAt.current > 500) setTurn((n) => n + 1); } }, [host.listed]);
  useEffect(() => {
    const back = () => { if (document.visibilityState !== "hidden" && Date.now() - lookedAt.current > STALE_MS) setTurn((n) => n + 1); };
    document.addEventListener("visibilitychange", back); window.addEventListener("focus", back);
    return () => { document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); };
  }, []);

  // ---- what shows
  const by = sortOf(c), rows = useMemo(() => rowsOf(c, seen, host.found ?? NONE), [c, seen, host.found]), wanted = fold(query.trim()).split(/\s+/).filter(Boolean);
  const listed = useMemo(() => sortRows(wanted.length ? rows.filter((r) => { const at = fold(`${r.from ?? r.path} ${r.note ?? ""}`); return wanted.every((w) => at.includes(w)); }) : rows, by, (name) => kindWord(kindOf(name))), [rows, by, wanted.join(" ")]);
  // Among tiles, what is lost has a line across: after the others, so it leaves no holes between them.
  const away = (r: Row) => r.state === "gone" || r.state === "trash", shown = useMemo(() => c.view === "tiles" ? [...listed.filter((r) => !away(r)), ...listed.filter(away)] : listed, [listed, c.view]);
  const chosen = shown.filter((r) => picked.has(r.path)), lost = rows.filter((r) => r.state === "gone"), byRules = useMemo(() => new Set(rows.filter((r) => !r.hand).map((r) => r.path)), [rows]);
  const byHand = by === "hand" && !wanted.length, tiles = c.view === "tiles", bytes = rows.reduce((n, r) => n + (r.kind === "file" && r.state !== "gone" ? r.size : 0), 0), at = cursor && shown.some((r) => r.path === cursor) ? cursor : shown[0]?.path;
  const adding = (r: Row): Adding => ({ path: r.path, kind: r.kind, size: r.size });

  // ---- quick look and details (look/), of what is here and in the order it is here
  const there = shown.filter((r) => !away(r)), spots = chosen.length > 1 ? chosen : there.filter((r) => r.path === cursor), spotKey = spots.map((r) => r.path).join("\n"), canLook = !!host.wired()?.look;
  useEffect(() => { if (canLook) now.current.spot(spots); }, [spotKey, canLook]);
  useEffect(() => () => now.current.spot(NO_ROWS), []);
  const lookAt = (r: Row) => {
    const several = chosen.length > 1 && picked.has(r.path);
    host.wired()?.look?.at(several ? chosen.filter((x) => !away(x)) : there, { path: r.path, several, onAt: setCursor, back: focusOn, open: (path, kind) => { host.open({ path, kind }); } });
  };

  // ---- the keyboard
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>(".coll-row") ?? [])];
  const focusOn = (path: string | undefined) => setTimeout(() => { const row = items().find((r) => r.dataset.flipKey === path) ?? items()[0]; (row?.querySelector<HTMLElement>(".coll-open, .btn") ?? box.current?.querySelector<HTMLElement>(".btn.primary, button"))?.focus(); }, 40);
  useEffect(() => {
    const first = () => (box.current?.querySelector<HTMLElement>(".coll-open") ?? box.current?.querySelector<HTMLElement>(".btn.primary, button"))?.focus({ preventScroll: true });
    first();
    // The form a new one was made in gives its focus back as it goes, to a button that went with the page before this one.
    const again = setTimeout(() => { if (document.activeElement === document.body) first(); }, 400);
    return () => clearTimeout(again);
  }, []);
  const next = (path: string) => { const n = shown.findIndex((r) => r.path === path); return shown[n + 1]?.path ?? shown[n - 1]?.path; };
  const tick = (path: string) => setPicked((p) => { const to = new Set(p); if (!to.delete(path)) to.add(path); return to; });
  const takeOut = (gone: readonly Row[]) => {
    const last = gone.at(-1), to = last && next(last.path);
    void acts.takeOut(c.id, gone.map((r) => r.path), byRules).then((ok) => { if (!ok || !live.current) return; setPicked(new Set()); focusOn(to); });
  };
  const move = (path: string, by1: 1 | -1) => {
    const n = shown.findIndex((r) => r.path === path), to = n + by1;
    if (!byHand || n < 0 || to < 0 || to >= shown.length) return;
    const before = by1 < 0 ? shown[to]?.path : shown[to + 1]?.path, order = c.items.map((i) => i.path), sort = c.sort;
    setSaid(`${shown[n]?.name ?? ""} is number ${to + 1} of ${shown.length} now.`);
    void acts.change(c.id, (now1) => place(now1, [path], before, Date.now()), undefined, (now1) => inOrder(now1, order, sort)).then(() => focusOn(path));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented || !(e.target instanceof Element)) return;
    const row = e.target.closest<HTMLElement>(".coll-row"), path = row?.dataset.flipKey, r = path ? shown.find((x) => x.path === path) : undefined;
    if (menu.onKey(e, path)) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && r && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); move(r.path, e.key === "ArrowDown" ? 1 : -1); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "a" && row) { e.preventDefault(); setPicked(new Set(shown.map((x) => x.path))); return; }
    // With quick look on, Space looks and Ctrl+Space picks, as in the list.
    if (canLook && r && !away(r) && row) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "y") { e.preventDefault(); if (!e.repeat) lookAt(r); return; }
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === " ") { e.preventDefault(); if (!e.repeat) tick(r.path); return; }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") { e.preventDefault(); if (picked.size) setPicked(new Set()); else host.back(); return; }
    if (!row || !r) return;
    if (e.key === " " && e.target.classList.contains("coll-open")) { e.preventDefault(); if (e.repeat) return; if (canLook) lookAt(r); else tick(r.path); return; }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); if (!e.repeat) takeOut(picked.has(r.path) ? chosen : [r]); return; }
    if (!/^(Arrow(Down|Up|Left|Right)|Home|End)$/.test(e.key) || (!tiles && /Left|Right/.test(e.key))) return;
    const all = items(), n = all.indexOf(row), top = all[0]?.offsetTop, across = tiles ? Math.max(1, all.filter((x) => x.offsetTop === top).length) : 1;
    const to = all[e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : Math.max(0, Math.min(all.length - 1, n + (e.key === "ArrowDown" ? across : e.key === "ArrowUp" ? -across : e.key === "ArrowRight" ? 1 : -1)))];
    if (!to) return;
    e.preventDefault(); setCursor(to.dataset.flipKey); to.querySelector<HTMLElement>("button:not([tabindex='-1']), .coll-open")?.focus(); to.scrollIntoView?.({ block: "nearest" });
  };

  // ---- one row's menu: what is done to it here, then what the list does with a file
  const note = (r: Row) => { const el = items().find((x) => x.dataset.flipKey === r.path)?.getBoundingClientRect(); setNoting({ row: r, x: el ? el.left + 24 : 80, y: el ? el.bottom + 2 : 80 }); };
  const menu = useRowMenu<Row>({
    workspace: host.workspace, shown, point: setCursor,
    rows: (r) => {
      const out: MoreRow = { key: "take-out", label: "Take out", icon: "minus", shortcut: "Delete", onSelect: () => takeOut([r]) }, words: MoreRow = { key: "note", label: r.note ? "Change the note…" : "Add a note…", icon: "note", onSelect: () => note(r) };
      if (r.state === "gone" || r.state === "trash") return [[words, out]];
      const n = shown.indexOf(r), rest = host.wired()?.rows(r) ?? [], theirs = rest.flat().filter((x) => ["quick-look", "details", "rename", "mark", "copy-path", "trash"].includes(x.key)).sort((x, y) => Number(x.key === "trash") - Number(y.key === "trash"));
      return [
        [{ key: "open", label: "Open", icon: fileIcon(r), onSelect: () => host.open(r) }, { key: "show", label: "Show in its folder", icon: "folder", onSelect: () => host.show(r.path) }],
        [words, ...(byHand ? [{ key: "up", label: "Move up", icon: "up", disabled: n === 0, onSelect: () => move(r.path, -1) }, { key: "down", label: "Move down", icon: "down", disabled: n === shown.length - 1, onSelect: () => move(r.path, 1) }] : []), out],
        // Their keys are the list's own: Delete takes a file out here, and never to Trash.
        theirs.map(({ shortcut, ...x }): MoreRow => x.key === "quick-look" ? { ...x, shortcut: "Space", onSelect: () => lookAt(r) } : x.key === "details" ? { ...x, shortcut, onSelect: () => host.wired()?.look?.tell([r]) } : x),
      ];
    },
  });

  // ---- putting in order by hand, and dragging to another collection
  const dropAt = (e: DragEvent): string | null | undefined => {
    const row = e.target instanceof Element ? e.target.closest<HTMLElement>(".coll-row") : null, path = row?.dataset.flipKey;
    if (!row || !path) return undefined;
    const r = row.getBoundingClientRect(), after = tiles ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
    return after ? shown[shown.findIndex((x) => x.path === path) + 1]?.path ?? null : path;
  };
  const drag = (r: Row) => ({
    draggable: r.state !== "gone" && r.state !== "trash",
    onDragStart: (e: DragEvent) => {
      if (!e.dataTransfer) return;
      const going = picked.has(r.path) ? chosen : [r];
      dragged.current = going.map((x) => x.path);
      e.dataTransfer.setData(MARK, "1"); e.dataTransfer.effectAllowed = "copyMove";
      carryImage(e.dataTransfer, going.map(carriedFile), document);
      host.lift(going.map(adding));
    },
    onDragEnd: () => { dragged.current = []; setDrop(undefined); },
  });
  const onDrop = (e: DragEvent) => {
    const before = drop, going = dragged.current;
    dragged.current = []; setDrop(undefined);
    if (before === undefined || !going.length || !byHand) return;
    e.preventDefault();
    if (before !== null && going.includes(before)) return;
    const order = c.items.map((i) => i.path), sort = c.sort;
    void acts.change(c.id, (now1) => place(now1, going, before ?? undefined, Date.now()), undefined, (now1) => inOrder(now1, order, sort));
  };

  // ---- one that is gone
  const find = async (gone: readonly Row[]) => {
    setSeeking(gone.map((r) => r.path)); setSaid("Looking for them.");
    try {
      const marks = gone.map((r) => ({ ...asMark(r), ...(r.size ? { size: r.size } : {}) })), { trails: out, all } = await seek(marks, new Set(c.items.map((i) => i.path)), { list: host.list, stopped: () => !live.current });
      if (!live.current) return;
      // One place that has the same name and size is the file; two never go to one place.
      const taken = new Set<string>(), sure = gone.flatMap((r) => { const t = out.get(r.path), to = t?.leads[0]?.path; if (!t?.sure || !to || taken.has(to)) return []; taken.add(to); return [[r.path, to] as const]; });
      if (sure.length) await use(new Map(sure), sure.length === 1 ? `Found “${short(sure[0]?.[1] ?? "")}” in ${placeOf({ path: sure[0]?.[1] ?? "" })}` : `Found ${sure.length.toLocaleString("en-US")} of ${gone.length.toLocaleString("en-US")}`);
      if (!live.current) return;
      setTrails((t) => new Map([...t, ...[...out].filter(([path]) => !sure.some(([from]) => from === path))]));
      if (sure.length < gone.length) setSaid(`${sure.length ? `Found ${sure.length} of ${gone.length}.` : "Not found by its name and size."}${all ? "" : " Not every folder could be looked at."}`);
    } catch { if (live.current) setSaid("Files could not look through this workspace. Try again."); }
    finally { if (live.current) setSeeking([]); }
  };
  const use = (to: ReadonlyMap<string, string>, words: string) => {
    const back = new Map([...to].map(([from, path]) => [path, from]));
    for (const from of to.keys()) known.current.delete(from);
    setTrails((t) => new Map([...t].filter(([path]) => !to.has(path))));
    const plain = (now1: Collection, moved: ReadonlyMap<string, string>): Collection => ({ ...now1, changed: Date.now(), items: now1.items.map((i) => { const path = moved.get(i.path); if (!path) return i; const { from: _from, ...rest } = i; return { ...rest, path }; }) });
    return acts.change(c.id, (now1) => plain(now1, to), words, (now1) => plain(now1, back));
  };

  // ---- the whole of it
  const ready = () => { const w = host.wired(); return w?.available() ? w : undefined; };
  const everything = whole(rows), nothing = !everything.length;
  const save = async (kind: ListKind) => {
    try { const path = await saveList(fileName(c.name, kind === "page" ? " list.md" : " list.csv"), listOf(c, sortRows(rows, by, (name) => kindWord(kindOf(name))), kind, host.folder ? "../".repeat(host.folder.split("/").length) : ""), host.folder); mini.ui.toast(`Saved “${leaf(path)}” in ${host.folder ? leaf(host.folder) : "the workspace folder"}`); now.current.open({ path, kind: "file" }); }
    catch (e) { mini.ui.toastError(explain(e)); }
  };
  const pickAll: MoreRow[] = shown.length > 1 ? [{ key: "pick-all", label: "Pick all shown", icon: "check", onSelect: () => { setPicked(new Set(shown.map((r) => r.path))); } }] : [];
  const actions: MoreRow[][] = [
    [{ key: "edit", label: "Edit collection…", icon: "edit", onSelect: () => acts.edit(c) }, ...pickAll, { key: "again", label: "Look again now", icon: "refresh", onSelect: () => { setTurn((n) => n + 1); lookedAt.current = 0; host.want(true); } }],
    [{ key: "copy-all", label: "Copy files to a folder…", icon: "copy", disabled: nothing, onSelect: () => { if (ready()) setCopying(everything); } }, { key: "zip-all", label: "Make a zip", icon: "box", disabled: nothing, onSelect: () => { const w = ready(); if (w) zipAll(w.jobs, c, rows, host.folder, host.show); } },
      { key: "list-page", label: "Save a list as a page", icon: "doc", disabled: !rows.length, onSelect: () => void save("page") }, { key: "list-table", label: "Save a list as a table", icon: "grid", disabled: !rows.length, onSelect: () => void save("table") }],
    [{ key: "delete", label: "Delete collection", sub: "Its files stay", icon: "trash", onSelect: () => acts.remove(c) }],
  ];
  const choose = () => { setChoosing(true); held.choosing = true; host.want(); };
  const jobs = host.wired()?.jobs, running = jobs?.running, ended = jobs?.ended?.owner === COLLECTIONS_KEY ? jobs.ended : undefined;

  const line = (r: Row) => {
    const entry = { kind: r.kind, name: r.name }, on = picked.has(r.path), date = relativeTime(r.mtime), busy = seeking.includes(r.path), trail = trails.get(r.path);
    if (r.state === "gone" || r.state === "trash") return <li key={r.path} class="coll-row coll-lost" data-flip-key={r.path}>
      <span class="coll-thumb" aria-hidden="true"><span class="coll-paper coll-mark"><Icon name={r.state === "trash" ? "trash" : fileIcon(entry)} size={15} /></span></span>
      <div class="coll-row-what"><bdi class="coll-name" title={r.from ?? r.path}>{r.name}</bdi><span class="coll-sub coll-away">{r.state === "trash" ? <span>In Trash, from <bdi>{placeOf(r)}</bdi></span> : <span>No longer in <bdi>{placeOf(r)}</bdi></span>}</span>{r.note && <span class="coll-note"><bdi>{r.note}</bdi></span>}
        {trail && !trail.leads.length && <span class="coll-sub">Nothing here has its name or its size.</span>}
        {trail && trail.leads.length > 0 && <ul class="coll-leads">{trail.leads.map((l) => <li key={l.path}><span><bdi title={l.path}>{leaf(l.path) === r.name ? placeOf({ path: l.path }) : l.path}</bdi><small>{l.why}</small></span><Button size="sm" label={`Use ${l.path}`} onClick={() => void use(new Map([[r.path, l.path]]), `It is “${short(l.path)}” now`)}>Use this one</Button></li>)}</ul>}</div>
        <div class="coll-acts">{busy ? <span class="coll-busy"><Spinner size={12} label="" /> Looking…</span> : r.state === "trash" ? <Button size="sm" onClick={host.openTrash}>Open Trash</Button> : !trail && <Button size="sm" label={`Find ${r.name}`} onClick={() => void find([r])}>Find it</Button>}
          <Button size="sm" label={`Take out ${r.name}`} onClick={() => takeOut([r])}>Take out</Button></div>
    </li>;
    return <li key={r.path} class={`coll-row${host.selection === r.path ? " open" : ""}${on ? " picked" : ""}`} data-flip-key={r.path} data-drop={drop === r.path ? "" : undefined}>
      <button type="button" class="coll-pick" aria-pressed={on} aria-label={`Pick ${r.name}`} tabIndex={-1} onClick={() => tick(r.path)}><span class="coll-tick" data-on={on ? "" : undefined} aria-hidden="true">{on && <Icon name="check" size={11} />}</span></button>
      <button type="button" class="coll-open" {...drag(r)} title={r.path} tabIndex={r.path === at ? 0 : -1} aria-current={host.selection === r.path ? "true" : undefined} aria-keyshortcuts={`${canLook ? "Space Control+Space " : "Space "}${byHand ? "Alt+ArrowUp Alt+ArrowDown Delete" : "Delete"}`} onFocus={() => setCursor(r.path)}
        onClick={(e) => { if (e.metaKey || e.ctrlKey) tick(r.path); else if (e.shiftKey && at) { const a = shown.findIndex((x) => x.path === at), b = shown.indexOf(r); setPicked(new Set([...picked, ...shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.path)])); } else host.open(r); }}>
        <span class={tiles ? "coll-tile-face" : "coll-thumb"} aria-hidden="true"><Leaf of={r} plain={!tiles} /></span>
        <span class="coll-row-what"><bdi class="coll-name">{r.name}</bdi><span class="coll-sub"><span class="coll-where"><span class="sr-only">in </span><bdi>{placeOf(r)}</bdi></span>{!tiles && r.kind === "file" && r.size > 0 && <span>{formatBytes(r.size)}</span>}{!tiles && date && <span>{date}</span>}</span>
          {r.note && <span class="coll-note"><bdi>{r.note}</bdi></span>}</span></button>
      <span class="coll-row-more"><IconButton icon="more" size={14} label={`More for ${r.name}`} haspopup="menu" onClick={menu.onMenu} /></span>
    </li>;
  };
  const waiting = !!c.rules && !host.found;
  return <><section ref={box} class={`coll-page${host.covered ? " hidden-narrow" : ""}`} aria-label={c.name} data-colour={c.colour} data-mini-region="collection" data-mini-region-label="Collection" onKeyDown={onKey}>
    <header class="coll-head"><IconButton icon="left" label="All collections" onClick={host.back} /><Cover colour={c.colour} icon={c.icon} shown={[]} size="chip" />
      <div class="coll-title"><h2 title={c.name}><bdi>{c.name}</bdi></h2><p><span>{waiting ? "Looking for what fits…" : countWords(rows)}{bytes > 0 && `, ${formatBytes(bytes)}`}</span>{host.looking && !waiting && <Spinner size={10} label="Looking again" />}</p></div>
      <Button kind="primary" size="sm" icon="plus" haspopup="dialog" onClick={choose}>Add files</Button><MoreMenu label={`More for ${c.name}`} menuLabel="Collection" groups={actions} /></header>
    {(c.words || c.rules) && <div class="coll-about">{c.words && <p><bdi>{c.words}</bdi></p>}{c.rules && <button type="button" class="coll-rule" title="Change what goes in" onClick={() => acts.edit(c)}><Icon name="wand" size={12} /><span>{rulesWords(c.rules, clock, host.names)}</span></button>}</div>}
    {rows.length > 0 && <div class="coll-tools"><Field icon="search" ariaLabel="Find in this collection" placeholder="Find in this collection" value={query} onInput={(v) => { setQuery(v); setMore(ROWS); }} />
      <Select<SortId> ariaLabel="Order" value={by} onChange={(sort) => void acts.change(c.id, (now1) => ({ ...now1, sort }))} options={SORTS.filter((s) => s.id !== "hand" || !c.rules).map((s) => ({ value: s.id, label: s.label }))} />
      <Segmented label="Show as" kind="choice" value={tiles ? "tiles" : "list"} onChange={(v) => void acts.change(c.id, ({ view: _view, ...rest }) => v === "tiles" ? { ...rest, view: "tiles" } : rest)} items={[{ value: "list", label: <><Icon name="list" size={14} /><span class="sr-only">List</span></> }, { value: "tiles", label: <><Icon name="grid" size={14} /><span class="sr-only">Pictures</span></> }]} /></div>}
    {lost.length > 1 && <div class="coll-gone"><span>{plural(lost.length, "item is", "items are")} no longer where {lost.length === 1 ? "it was" : "they were"}.</span><Button size="sm" disabled={seeking.length > 0} onClick={() => void find(lost)}>Find them</Button></div>}
    {/* biome-ignore lint/a11y/noStaticElementInteractions: a row let go below the last one goes to the end; the keyboard has Alt with the arrows, and the menu Move up and Move down. */}
    <div class="coll-body mini-scroll-fade" onContextMenu={menu.onMenu} onDragOver={(e) => { if (!dragged.current.length || !byHand) return; const to = dropAt(e); if (to === undefined && !(e.target instanceof Element && e.target.closest(".coll-rows"))) { setDrop(undefined); return; } e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; if (to !== undefined) setDrop(to); }} onDrop={onDrop}>
      {!rows.length ? waiting ? <div class="loading"><Spinner /> Looking through your files</div>
        : <EmptyPanel size="compact" fill art={<span class="coll-empty-art"><Cover colour={c.colour} icon={c.icon} shown={[]} art /></span>} title={c.rules ? "Nothing fits right now" : "Nothing in it yet"} body={c.rules ? "Files that fit come in by themselves. You can add others too." : "Add files from any folder. They stay where they are."} action={{ label: "Add files", icon: "plus", onClick: choose }} secondary={c.rules ? { label: "Change what fits", onClick: () => acts.edit(c) } : undefined} />
        : !shown.length ? <EmptyPanel size="compact" fill icon="search" title="Nothing here fits" body="Names, folders and notes were looked at." action={{ label: "Clear search", onClick: () => setQuery("") }} announce />
        : <ul class={tiles ? "coll-rows coll-tiles" : "coll-rows"} data-drop-end={drop === null ? "" : undefined}>{shown.slice(0, more).map(line)}</ul>}
      {shown.length > more && <p class="coll-quiet"><Button size="sm" onClick={() => setMore((n) => n + ROWS)}>Show {Math.min(ROWS, shown.length - more)} more</Button></p>}
      {c.rules && host.partial && <p class="coll-quiet">Not every folder was looked through, so there may be more.</p>}
    </div>
    {chosen.length > 0 ? <fieldset class="coll-foot" aria-label="Picked items"><strong>{chosen.length.toLocaleString("en-US")} picked</strong><span class="toolbar-grow" />
        <Button size="sm" onClick={() => takeOut(chosen)}>Take out</Button><Button size="sm" haspopup="dialog" onClick={() => acts.addTo(chosen.map(adding), () => setPicked(new Set()))}>Add to…</Button><Button size="sm" haspopup="dialog" onClick={() => { if (ready()) setCopying(whole(chosen)); }}>Copy to…</Button><IconButton icon="x" label="Let go of picked items" onClick={() => setPicked(new Set())} /></fieldset>
      : running ? <div class="coll-foot" role="status"><Spinner size={12} label="" /><span>{running.stopping ? "Stopping…" : `${running.doing ?? "Working"}…`}</span><Button size="sm" disabled={running.stopping} onClick={jobs?.stop}>Stop</Button></div>
      : ended ? <div class="coll-foot" role="status"><span>{ended.result.said}</span>{ended.show && <Button size="sm" onClick={ended.show}>Show it</Button>}{undoLabel(ended.result) && <Button size="sm" onClick={jobs?.undo}>{undoLabel(ended.result)}</Button>}<IconButton icon="x" label="Dismiss" onClick={() => jobs?.dismiss()} /></div> : null}
    <span class="sr-only" role="status">{said}</span>
    {menu.layer}
    {noting && <Popover x={noting.x} y={noting.y} width={narrow ? 280 : 320} role="dialog" modal label={`Note on ${noting.row.name}`} onClose={() => { setNoting(undefined); focusOn(noting.row.path); }}><NoteForm start={noting.row.note ?? ""} onSave={(text) => { const { row } = noting, was = row.note ?? ""; setNoting(undefined); void acts.change(c.id, (now1) => setNote(now1, row.path, row.kind, text, row.size, Date.now()), text ? "Saved the note" : "The note is gone", (now1) => setNote(now1, row.path, row.kind, was, row.size, Date.now())).then(() => focusOn(row.path)); }} /></Popover>}
  </section>
    {choosing && <AddFiles name={c.name} files={host.files} folders={foldersOf(host.files)} looking={host.looking} has={(path) => holds(c, path) || inTrash(path)} onClose={() => setChoosing(false)} onAdd={(list) => { setChoosing(false); void acts.add(c.id, list).then((ok) => { if (ok && live.current) focusOn(list[0]?.path); }); }} />}
    {copying?.[0] && <FolderPicker verb="Copy" target={copying[0].path} start={host.folder} pending={false} error="" many={{ title: copying.length === everything.length ? `Copy all of ${c.name}` : `Copy ${plural(copying.length, "item")}`, paths: copying.map((r) => r.path) }}
      onPick={(to) => { const list = copying.length === everything.length ? rows : copying, w = ready(); setCopying(undefined); if (w) { copyAll(w.jobs, c, list, to, host.show); setPicked(new Set()); } }} onClose={() => setCopying(undefined)} />}</>;
}
/** The folders that hold a file, and the ones above them. */
function foldersOf(files: readonly FileFact[] | undefined): string[] {
  const out = new Set<string>();
  for (const f of files ?? []) for (let at = f.path.lastIndexOf("/"); at > 0; at = f.path.lastIndexOf("/", at - 1)) { const up = f.path.slice(0, at); if (out.has(up)) break; out.add(up); }
  return [...out].sort((a, b) => a.localeCompare(b));
}
function NoteForm({ start, onSave }: { start: string; onSave: (text: string) => void }) {
  const [text, setText] = useState(start);
  // Enter keeps it, as it does a name. Shift+Enter is a new line, and Enter that picks a word in an input method is not ours.
  const enter = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); onSave(text); } };
  return <form class="coll-noting" onKeyDown={enter} onSubmit={(e) => { e.preventDefault(); onSave(text); }}><TextArea label="Note" rows={3} value={text} maxLength={MAX_NOTE} placeholder="Why it is here" onInput={setText} /><div>{start && <Button size="sm" kind="ghost" onClick={() => onSave("")}>Remove note</Button>}<span class="toolbar-grow" /><Button size="sm" kind="primary" type="submit">Save note</Button></div></form>;
}
