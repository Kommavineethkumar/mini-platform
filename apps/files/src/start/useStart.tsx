// The start page (Labs, `labsStart`): App hands this the folder on screen; it answers with the page that stands in place of the list and
// the preview, the buttons for the bar (start page, back, forward), "Go to folder", and what a bookmark of a file needs. While the page is
// open Files itself stands at the workspace's top folder with no file chosen, so what is made or dropped there lands there. With the
// switch off nothing is read, counted, kept or listened for.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { formatShortcut, IconButton, isApplePlatform } from "@mini/kit";
import { api } from "../api";
import type { Asked } from "../finder/kept";
import type { Kind } from "../finder/model";
import type { Collections } from "../collections/useCollections";
import type { Look } from "../look/useLook";
import type { Rules } from "../rules/useRules";
import { labSwitchOn, useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { stillThere } from "../openPlaces";
import { noteDay } from "../overtime/keep";
import { parentPath } from "../policy";
import { Count, COUNT_KEY } from "./count";
import { GoTo } from "../later";
import { BACK, FORWARD, GO_TO } from "./keys";
import { FIRST_PREFS, joinPins, LAST_KEY, leafOf, MAX_FILE_PINS, NO_TRAIL, PINS_KEY, PREFS_KEY, readLast, readPins, readPrefs, sameStop, stopName, visit, without, type Pin, type Prefs, type Stop, type TopEntry, type Trail } from "./model";
import type { PageHost } from "./StartPage";
import "./start.css";

const StartPage = lazyPanel<{ host: PageHost }>(() => import("./StartPage").then((m) => m.StartPage));
export const START_KEY = "labsStart";
const mac = isApplePlatform();

export interface StartNeeds {
  workspace: string | undefined;
  folder: string;
  /** The open folder's own list, once it is read. */
  listed: readonly TopEntry[] | undefined;
  /** The open file, when the person chose it. */
  selection: string | null;
  narrow: boolean;
  bookmarks: readonly string[];
  /** No folder to show, or it may not be read. */
  shut: boolean;
  /** The last page of this workspace's life in which bookmarks were read. */
  bookmarksRead: boolean;
  guard: (action: () => void) => void;
  /** Into a folder, with no file chosen. Answers with what is in it. */
  enter: (folder: string) => Promise<readonly { path: string }[]>;
  /** Up to a folder this one is in, where the row it came from is marked. */
  out: (folder: string) => void;
  /** A file in its own folder. */
  file: (path: string) => void;
  makeRoom: () => void;
}
/** What the page's own buttons do; handed over as the page is drawn, when all of it is there. */
export interface StartActs {
  newFile: () => void;
  newFolder: () => void;
  addFiles: () => void;
  /** "New from a layout…" (Labs: layouts/). */
  layout?: MoreRow;
  unbookmark: (path: string) => Promise<void>;
  /** The page of marked files (Labs: flags/), and of what is new (Labs: newhere/). */
  marked?: () => void;
  fresh?: () => void;
  search?: (asked: Asked & { root: string }) => void;
  checkpoint: (path: string) => void;
  /** How the space changed (Labs: overtime/). */
  overTime?: () => void;
  /** In its folder, with it marked in the list. */
  showIn: (path: string) => void;
  /** "Add to a collection…" (collections/). */
  more?: (path: string, kind: string) => MoreRow[];
  /** The other parts of Files, while each is on in Labs (look/, collections/, rules/). */
  look?: Pick<Look, "at">;
  collections?: Collections["home"];
  rules?: Rules["home"];
}
export interface Start {
  on: boolean;
  /** The page stands in place of the list. */
  open: boolean;
  /** It would, if there were a folder to show. */
  wanted: boolean;
  /** Decides what Files opens with. `otherwise`: as it opens without this. */
  first: (otherwise: () => void, last: (folder: string, file?: string) => void) => void;
  /** Give the list its place back. True when the page was open. */
  leave: () => boolean;
  buttons: ComponentChildren;
  title: string;
  page: (acts: StartActs) => ComponentChildren;
  layer: ComponentChildren;
  /** For the folder's More. */
  rows: MoreRow[];
  /** "Bookmark this file", for a file's More. */
  fileRows: (path: string) => MoreRow[];
}

const quietly = async <T,>(run: () => Promise<T> | undefined): Promise<T | undefined> => { try { return await run(); } catch { return undefined; } };

/** One count for each workspace, for as long as this view lives. */
const counts = new Map<string, Count>();
const outOfSight = () => document.visibilityState === "hidden" || mini.visible === false;
export function countFor(workspace: string | undefined): Count {
  const key = workspace ?? "", had = counts.get(key);
  if (had) return had;
  const made = new Count({
    list: (folder) => { if (workspace !== mini.context?.workspace) throw new Error("The workspace changed."); return api.list(folder); },
    rest: async () => { do await new Promise<void>((done) => setTimeout(done, outOfSight() ? 1500 : 12)); while (outOfSight() && workspace === mini.context?.workspace); },
    load: () => mini.kv.get(COUNT_KEY, workspace), save: async (value) => { await mini.kv.set(COUNT_KEY, value, workspace); },
    ended: (files, at, partly) => void noteDay(workspace, files, at, partly),
  });
  counts.set(key, made);
  return made;
}
/** Nothing is counted any more: the switch went off (and for the tests, where each begins with nothing counted). */
export const forgetCounts = (): void => { for (const c of counts.values()) c.stop(); counts.clear(); };

const HomeShape = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10.6 12 4l8 6.6V19a1.4 1.4 0 0 1-1.4 1.4H5.4A1.4 1.4 0 0 1 4 19Z" /><path d="M9.6 20.2v-5.4h4.8v5.4" /></svg>;

export function useStart(needs: StartNeeds): Start {
  const on = useLabSwitch(START_KEY), { workspace, folder, selection } = needs;
  const now = useRef(needs);
  now.current = needs;
  // `null`: Files is still deciding what to open with, so nothing is noted yet.
  const [shown, setShown] = useState<Stop | null | undefined>(() => labSwitchOn(START_KEY) ? null : undefined);
  const [prefs, setPrefs] = useState<Prefs>(FIRST_PREFS), [pins, setPins] = useState<Pin[]>([]), [pinsOf, setPinsOf] = useState<string>();
  const [trail, setTrail] = useState<Trail>(NO_TRAIL), [asking, setAsking] = useState(false);
  const here = shown?.t === "start" ? shown : undefined, open = on && !!here && !needs.shut;
  const opened = useRef(open);
  opened.current = open;
  const trailNow = useRef(trail);
  trailNow.current = trail;
  /** On its way to the top folder: until it is there, the folder it came from is still the one on screen. */
  const leaving = useRef<string>(), aim = useRef<number>();
  /** On its way from the page to a folder: the top folder, which is on screen until that one is read, was only passed through. */
  const passing = useRef(false);
  const count = useMemo(() => on ? countFor(workspace) : undefined, [on, workspace]);

  // ---- what is kept
  const loadKept = async () => {
    const at = mini.context?.workspace;
    const [kept, order] = await Promise.all([quietly(() => mini.kv?.get(PREFS_KEY, at)), quietly(() => mini.kv?.get(PINS_KEY, at))]);
    if (at !== mini.context?.workspace) return undefined;
    const read = readPrefs(kept);
    setPrefs(read); setPins(readPins(order)); setPinsOf(at ?? "");
    return read;
  };
  const choose = (next: Prefs) => { setPrefs(next); void quietly(() => mini.kv?.set(PREFS_KEY, { v: 1, ...next }, mini.context?.workspace)); };
  const keepPins = (next: Pin[]) => { setPins(next); void quietly(() => mini.kv?.set(PINS_KEY, { v: 1, items: next }, mini.context?.workspace)); };
  useEffect(() => { if (on && shown !== null) void loadKept(); }, [on, workspace]);
  useEffect(() => on ? mini.on("storage.changed", (e) => {
    const { workspace: of, key } = (e ?? {}) as { workspace?: string; key?: string };
    if ((key === PINS_KEY || key === PREFS_KEY) && (!of || of === mini.context?.workspace)) void loadKept();
  }) : undefined, [on]);
  const joined = useMemo(() => needs.bookmarksRead && pinsOf === (workspace ?? "") ? joinPins(pins, needs.bookmarks) : [], [pins, pinsOf, workspace, needs.bookmarks, needs.bookmarksRead]);

  // ---- open and close
  const close = () => { leaving.current = undefined; setShown(undefined); };
  const show = (of?: Kind | "all") => now.current.guard(() => {
    now.current.makeRoom();
    setAsking(false);
    leaving.current = now.current.folder || undefined;
    setShown({ t: "start", ...(of ? { of } : {}) });
    if (!opened.current) void now.current.enter("");
  });
  const [leave] = useState(() => () => { if (opened.current) close(); return opened.current; });
  // Whatever took Files to another place (a link, the sidebar, the Agent): the page makes way for it.
  useEffect(() => {
    if (!folder) leaving.current = undefined;
    if (here && (selection || (folder && folder !== leaving.current))) close();
  }, [folder, selection, here]);
  useEffect(() => { if (!on) { forgetCounts(); setShown(undefined); setTrail(NO_TRAIL); setAsking(false); } }, [on]);
  const wasIn = useRef(workspace);
  useEffect(() => {
    if (wasIn.current === workspace) return;
    wasIn.current = workspace;
    aim.current = undefined; leaving.current = undefined;
    setTrail(NO_TRAIL); setAsking(false);
    if (on) void loadKept().then((read) => { if (read?.opens === "start") setShown({ t: "start" }); });
  }, [workspace]);

  const first: Start["first"] = (otherwise, last) => {
    if (!labSwitchOn(START_KEY)) { otherwise(); return; }
    const at = mini.context?.workspace;
    void Promise.all([loadKept(), quietly(() => mini.kv?.get(LAST_KEY, at))]).then(async ([read, left]) => {
      if (!read || at !== mini.context?.workspace) return;
      if (read.opens === "start") { setShown({ t: "start" }); void now.current.enter(""); return; }
      setShown(undefined);
      const was = readLast(left);
      if (!was || (!was.folder && !was.file)) { otherwise(); return; }
      const file = was.file && await stillThere(was.file, api.list) ? was.file : undefined;
      if (was.folder && !file && !(await stillThere(was.folder, api.list))) { otherwise(); return; }
      if (at === mini.context?.workspace) last(was.folder, file);
    });
  };
  // A view that was opened to show something else has decided already.
  const settled = shown !== null || !!folder || !!selection;
  useEffect(() => { if (shown === null && (folder || selection)) setShown(undefined); }, [shown, folder, selection]);

  // ---- where the person was
  const stop: Stop | undefined = !on || !settled ? undefined : here ?? (needs.listed ? { t: "folder", folder } : undefined);
  useEffect(() => {
    if (!stop) return;
    const note = () => {
      const next = visit(trailNow.current, stop, aim.current);
      if (aim.current !== undefined && next.at === aim.current) aim.current = undefined;
      if (next !== trailNow.current) { trailNow.current = next; setTrail(next); }
    };
    const { stops, at } = trailNow.current, was = stops[at];
    if (stop.t === "folder" && !stop.folder && was?.t === "start" && !sameStop(stops[aim.current ?? -1], stop)) {
      if (passing.current) return;
      // Something else may be on its way elsewhere too: a link, the Agent.
      const timer = setTimeout(note, 600);
      return () => clearTimeout(timer);
    }
    passing.current = false;
    note();
  }, [stop?.t, stop?.t === "folder" ? stop.folder : stop?.of, !!stop]);
  useEffect(() => {
    if (!on || !settled || here || !needs.listed) return;
    const { stops, at } = trailNow.current, mine = stops[at];
    // The open file belongs to the place, so Back opens it again.
    if (mine?.t === "folder" && mine.folder === folder && selection && parentPath(selection) === folder && mine.file !== selection) {
      trailNow.current = { stops: stops.map((s, i) => i === at ? { ...mine, file: selection } : s), at };
      setTrail(trailNow.current);
    }
    const file = selection && parentPath(selection) === folder ? selection : undefined, timer = setTimeout(() => void quietly(() => mini.kv?.set(LAST_KEY, { folder, ...(file ? { file } : {}) }, workspace)), 700);
    return () => clearTimeout(timer);
  }, [on, settled, here, folder, selection, !!needs.listed, workspace]);

  const go = (by: -1 | 1) => now.current.guard(() => void (async () => {
    const at = mini.context?.workspace;
    let gone = "";
    for (;;) {
      const { stops, at: from } = trailNow.current, to = from + by, target = stops[to];
      if (!target) break;
      if (target.t === "folder" && target.folder && !(await stillThere(target.folder, api.list))) {
        if (at !== mini.context?.workspace) return;
        gone = leafOf(target.folder);
        trailNow.current = without(trailNow.current, to);
        setTrail(trailNow.current);
        continue;
      }
      if (at !== mini.context?.workspace) return;
      aim.current = to;
      if (target.t === "start") { show(target.of); break; }
      const inside = !opened.current && target.folder !== now.current.folder && (!target.folder || now.current.folder.startsWith(`${target.folder}/`));
      passing.current = opened.current && !!target.folder;
      close();
      now.current.makeRoom();
      if (inside && !target.file) { now.current.out(target.folder); break; }
      const rows = await now.current.enter(target.folder);
      if (target.file && at === mini.context?.workspace && now.current.folder === target.folder && !now.current.narrow && rows.some((row) => row.path === target.file)) now.current.file(target.file);
      break;
    }
    if (gone) mini.ui.toast(`${gone} is no longer here.`);
  })());
  const goNow = useRef(go), showNow = useRef(show);
  goNow.current = go; showNow.current = show;

  useEffect(() => {
    if (!on) return;
    const free = () => !document.querySelector('.files [aria-modal="true"]');
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (mod && e.shiftKey && !e.altKey && e.code === "KeyG" && free()) { e.preventDefault(); setAsking(true); return; }
      if (e.target instanceof Element && e.target.closest("textarea, [contenteditable]:not([contenteditable=false])")) return;
      const by = e.altKey && !mod && !e.shiftKey && !mac ? e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0
        : e.metaKey && mac && !e.shiftKey && !e.altKey ? e.key === "[" ? -1 : e.key === "]" ? 1 : 0 : 0;
      if (by && free()) { e.preventDefault(); goNow.current(by); }
      else if (e.altKey && e.key === "Home" && free()) { e.preventDefault(); showNow.current(); }
    };
    // The two buttons at the side of a mouse. The page they would leave is Files itself, so the window does not take them.
    const side = (e: MouseEvent) => e.button === 3 || e.button === 4;
    const hold = (e: MouseEvent) => { if (side(e)) e.preventDefault(); };
    const up = (e: MouseEvent) => { if (!side(e)) return; e.preventDefault(); if (free()) goNow.current(e.button === 3 ? -1 : 1); };
    window.addEventListener("keydown", key);
    window.addEventListener("mousedown", hold); window.addEventListener("auxclick", hold); window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("mousedown", hold); window.removeEventListener("auxclick", hold); window.removeEventListener("mouseup", up); };
  }, [on]);

  // The page goes and comes with the keyboard: into its heading, and back into the list.
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (!open && (document.activeElement === document.body || !document.activeElement)) document.querySelector<HTMLElement>(".files .file-list")?.focus({ preventScroll: true });
  }, [open]);

  const lately = useMemo(() => {
    const seen = new Set<string>();
    for (let i = trail.stops.length - 1; i >= 0; i--) { const s = trail.stops[i]; if (s?.t === "folder" && s.folder && s.folder !== folder) seen.add(s.folder); }
    for (const pin of joined) if (pin.kind === "dir" && pin.path) seen.add(pin.path);
    return [...seen];
  }, [trail, joined, folder]);

  if (!on || !count) return { on: false, open: false, wanted: false, first, leave, buttons: null, title: "", page: () => null, layer: null, rows: [], fileRows: () => [] };

  const back = trail.stops[trail.at - 1], ahead = trail.stops[trail.at + 1];
  const goFolder = (path: string) => { setAsking(false); needs.guard(() => { passing.current = open && !!path; close(); needs.makeRoom(); void needs.enter(path); }); };
  const hasPin = (path: string) => pins.some((p) => p.kind === "file" && p.path === path);
  const pinFile = (path: string) => {
    if (hasPin(path)) { keepPins(pins.filter((p) => !(p.kind === "file" && p.path === path))); mini.ui.toast(`Removed the bookmark for ${leafOf(path)}`); return; }
    if (joined.filter((p) => p.kind === "file").length >= MAX_FILE_PINS) { mini.ui.toastError(`There are ${MAX_FILE_PINS} bookmarked files already. Remove one before adding another.`); return; }
    keepPins([...joined, { path, kind: "file" }]);
    mini.ui.toast(`Bookmarked ${leafOf(path)}. It is on the start page.`);
  };
  return {
    on: true, open, wanted: !!here, first, leave, title: open ? stopName(here) : "",
    buttons: <span class="start-ways">
      <button type="button" class="ib mini-ib" aria-label="Start page" title="Start page" aria-pressed={open && !here?.of} onClick={() => show()}><HomeShape /></button>
      <IconButton icon="left" label={back ? `Back to ${stopName(back)}` : "Back"} shortcut={formatShortcut(BACK)} disabled={!back} onClick={() => go(-1)} />
      {(!needs.narrow || ahead) && <IconButton icon="right" label={ahead ? `Forward to ${stopName(ahead)}` : "Forward"} shortcut={formatShortcut(FORWARD)} disabled={!ahead} onClick={() => go(1)} />}
    </span>,
    page: (acts) => open && here && <StartPage key={workspace} host={{
      of: here.of, count, prefs, choose, pins: joined, order: keepPins, narrow: needs.narrow, workspace, acts, listed: folder ? undefined : needs.listed,
      unpin: async (pin) => { if (pin.kind === "dir") await acts.unbookmark(pin.path); keepPins(joined.filter((p) => !(p.path === pin.path && p.kind === pin.kind))); },
      open: (path, kind) => { if (kind === "dir") goFolder(path); else needs.guard(() => { passing.current = !!parentPath(path); close(); needs.makeRoom(); needs.file(path); }); },
      show, back: () => { if (sameStop(back, { t: "start" })) go(-1); else show(); }, goTo: () => setAsking(true),
    }} />,
    layer: asking && <GoTo count={count} lately={lately} onGo={goFolder} onClose={() => setAsking(false)} />,
    rows: [{ key: "go-to", label: "Go to folder…", icon: "folder", shortcut: formatShortcut(GO_TO), onSelect: () => setAsking(true) }],
    fileRows: (path) => [{ key: "bookmark-file", label: hasPin(path) ? "Remove file bookmark" : "Bookmark this file", icon: "bookmark", selected: hasPin(path), onSelect: () => pinFile(path) }],
  };
}
