// What is new here (Labs, `labsNewHere`): a dot on what came in or changed since the person last saw the folder, one line over the
// list that says so, and the page behind "What is new here…". With the switch off nothing is read, kept or listened for.
//
// When is a folder seen? When its list was on screen for a moment while the person was there (a pointer or a key in Files), and they
// then moved on: to another folder, out of Files, or away for ten minutes. Only then do its dots go, and only for what stood in the
// list by then: what comes in overnight, with Files left open, is still new in the morning. One file is seen as soon as it is opened.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { homeDates, homeWeek } from "@mini/types/region";
import { IconButton, LinkButton } from "@mini/kit";
import { api } from "../api";
import type { Clock } from "../finder/dates";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { parentPath, WORKSPACE } from "../policy";
import { AWAY_MS, itemsIn, Keep, keptUnder, takeIn, type Folders, type KeepIo } from "./keep";
import { diffFolder, insideWords, isUnder, itemsOf, leafOf, markWords, matchMoves, secOf, shortWords, sinceWords, type Items, type Listed } from "./model";
import type { NewHost } from "./NewPanel";
import { onOwn } from "./own";
import "./newhere.css";

const NewPanel = lazyPanel(() => import("./NewPanel").then((m) => m.NewPanel));
export const NEW_KEY = "labsNewHere";
/** A list looked at for less than this was only passed through. */
const DWELL_MS = 1500;
/** Kept folders inside this one that are looked into for their own dot, and how long the last look at them holds. */
const INSIDE = 60, AT_ONCE = 4, INSIDE_OLD_MS = 4000;

export const clockNow = (): Clock => ({ now: Date.now(), firstDay: homeWeek().first, locale: homeDates() || undefined });

const diskOf = (workspace: string | undefined): KeepIo => ({
  all: async (prefix) => {
    if (mini.kv.getPrefix) return mini.kv.getPrefix(prefix, 200, workspace);
    return Promise.all((await mini.kv.list(prefix, workspace)).map(async (key) => ({ key, value: await mini.kv.get(key, workspace) })));
  },
  get: (key) => mini.kv.get(key, workspace), set: async (key, value) => { await mini.kv.set(key, value, workspace); }, remove: async (key) => { await mini.kv.delete(key, workspace); },
  fact: async (path) => { const now = await mini.fs.stat(`${WORKSPACE}/${path}`); return now.exists === false ? undefined : now.kind === "dir" ? { size: 0, sec: 0, dir: true } : { size: now.size, sec: secOf(now.mtime) }; },
});

export interface NewNeeds {
  folder: string;
  workspace: string | undefined;
  /** The open folder's own list, once it is read; nothing before. */
  listed: readonly Listed[] | undefined;
  /** The list is on screen: no other panel in its place, and no file over it. */
  watched: boolean;
  narrow: boolean;
  /** Narrow, and the file covers the list. */
  covered: boolean;
  /** The open file, once it is there to read, and only when the person chose it. */
  opened: string | null;
  selection: string | null;
  /** Another panel took the list's place. */
  taken: boolean;
  makeRoom: () => void;
  unsaved: () => boolean;
  open: (path: string) => void;
  /** Show an item in Files' own list: a file in its folder, a folder from inside. */
  show: (path: string, kind: "file" | "dir") => void;
  trash: () => void;
}
/** One visit to the page: what was known as it opened, so what is opened from it does not leave it. */
export interface Session { folders: Folders; folder: string }
export interface NewHere {
  /** For the folder's More: before its other tools while something here is new. */
  rows: MoreRow[];
  any: boolean;
  panel: ComponentChildren;
  /** The line over the list. */
  strip: ComponentChildren;
  /** On the icon of a row, and the same in words after its name. */
  dot: (path: string) => ComponentChildren;
  words: (path: string) => ComponentChildren;
  /** The row's hint: its path, and what is new about it. */
  title: (path: string) => string;
  leave: () => boolean;
}

const NONE: ReadonlyMap<string, string> = new Map();

export function useNewHere(needs: NewNeeds): NewHere {
  const on = useLabSwitch(NEW_KEY);
  const { workspace, folder, listed } = needs;
  const now = useRef(needs);
  now.current = needs;
  const [keep, setKeep] = useState<Keep>(), [turn, setTurn] = useState(0);

  useEffect(() => {
    if (!on) return;
    const mine = new Keep(diskOf(workspace));
    let live = true;
    const offs = [mine.on(() => { if (live) setTurn((n) => n + 1); }), onOwn((own) => mine.own(own)), mine.onDid((dids) => { if (session.current) session.current = { ...session.current, folders: takeIn(session.current.folders, dids).folders }; })];
    void mine.load().then(() => { if (live) setKeep(mine); });
    return () => {
      live = false; for (const off of offs) off(); mine.close(); setKeep(undefined);
      setInside((value) => value?.keep === mine ? undefined : value);
      if (seeInside.current?.keep === mine) seeInside.current = undefined;
    };
  }, [on, workspace]);

  const items = useMemo(() => on && listed ? itemsOf(listed) : undefined, [on, listed]);
  useEffect(() => { if (keep && items) keep.begin(folder, items, Date.now()); }, [keep, folder, items]);

  // ---- the page
  const here = JSON.stringify([workspace, folder]);
  const [shown, setShown] = useState<{ at: string; turn: number }>(), session = useRef<Session>(), turns = useRef(0);
  const open = on && !!keep && !needs.taken && shown?.at === here && !!session.current;
  useEffect(() => { if (shown && (shown.at !== here || needs.taken || !on)) setShown(undefined); }, [here, shown, needs.taken, on]);
  const isOpen = useRef(false);
  isOpen.current = open;
  const [leave] = useState(() => () => { if (isOpen.current) setShown(undefined); return isOpen.current; });
  const wasCovered = useRef(needs.covered);
  useLayoutEffect(() => {
    if (open && wasCovered.current && !needs.covered) document.querySelector<HTMLElement>(".fresh [role=\"listbox\"], .fresh h2")?.focus({ preventScroll: true });
    wasCovered.current = needs.covered;
  }, [needs.covered]);

  // ---- seen
  const shownItems = useRef(items), watched = useRef(needs.watched);
  shownItems.current = items;
  watched.current = needs.watched && !open;
  const look = useRef<() => void>(() => {});
  useEffect(() => {
    if (!keep) return;
    // `last`: when the person was last here; `seen`: the list as they had it on screen by then.
    let seen: Items | undefined, last = Date.now(), timer: ReturnType<typeof setTimeout> | undefined;
    const dwell = () => {
      if (timer || !watched.current || !shownItems.current || seen === shownItems.current) return;
      timer = setTimeout(() => { timer = undefined; if (watched.current && document.visibilityState !== "hidden") seen = shownItems.current ?? seen; }, DWELL_MS);
    };
    const act = () => {
      const at = Date.now();
      if (at - last >= AWAY_MS && seen && !isOpen.current) { keep.commit(folder, seen, last); seen = undefined; }
      last = at;
      dwell();
    };
    look.current = () => { if (Date.now() - last < 30_000) dwell(); };
    // Mini may put this view away without another word: what is on screen now is noted, and counts once the person stays away.
    const hide = () => { clearTimeout(timer); timer = undefined; if (seen) keep.hold(folder, seen, last); void keep.save(); };
    const acts = ["pointermove", "pointerdown", "wheel", "keydown"] as const;
    for (const name of acts) window.addEventListener(name, act, { passive: true });
    const hidden = () => { if (document.visibilityState === "hidden") hide(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", hide);
    const off = mini.on("visibility", (visible) => { if (!visible) hide(); });
    return () => {
      clearTimeout(timer); off();
      for (const name of acts) window.removeEventListener(name, act);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", hide);
      look.current = () => {};
      if (seen) { keep.commit(folder, seen, last); void keep.save(); }
    };
  }, [keep, folder]);
  useEffect(() => { look.current(); }, [keep, items, needs.watched, open]);
  // A file the person opened is seen, as it is now.
  useEffect(() => {
    const fact = needs.opened !== null && parentPath(needs.opened) === folder ? items?.get(leafOf(needs.opened)) : undefined;
    if (keep && needs.opened !== null && fact) keep.seen(needs.opened, fact, Date.now());
  }, [keep, needs.opened, !!items]);

  // ---- folders inside: only the ones Files keeps already, each read once
  const [inside, setInside] = useState<{ of: string; keep: Keep; lists: ReadonlyMap<string, Items> }>(), insideAt = useRef(0);
  // A re-enabled lab has a new Keep, even when the folder and workspace are unchanged.
  const currentInside = inside?.of === here && inside.keep === keep ? inside : undefined;
  const [again, setAgain] = useState(0), seeInside = useRef<{ of: string; keep: Keep }>();
  useEffect(() => { if (on) return mini.on("visibility", (visible) => { if (visible && Date.now() - insideAt.current > INSIDE_OLD_MS) setAgain((n) => n + 1); }); }, [on]);
  useEffect(() => {
    if (!keep || !items || !keptUnder(keep.folders, folder).length) return;
    let live = true;
    const wait = Math.max(350, currentInside ? INSIDE_OLD_MS - (Date.now() - insideAt.current) : 0);
    const timer = setTimeout(async () => {
      const todo = keptUnder(keep.folders, folder).slice(0, INSIDE).reverse(), lists = new Map<string, Items>();
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let path = todo.pop(); path !== undefined && live; path = todo.pop()) try { const { entries } = await api.list(path); if (Array.isArray(entries)) lists.set(path, itemsOf(entries)); } catch { /* it went, or can't be read: nothing is said of it */ }
      }));
      if (!live) return;
      insideAt.current = Date.now();
      // "Mark all as seen" was pressed before the folders inside had been looked into.
      if (seeInside.current?.of === here && seeInside.current.keep === keep) { seeInside.current = undefined; seeAll(lists); }
      setInside({ of: here, keep, lists });
    }, wait);
    return () => { live = false; clearTimeout(timer); };
  }, [keep, here, items, again]);

  /** These folders are seen, as they are now. */
  function seeAll(lists: ReadonlyMap<string, Items>) {
    if (!keep) return;
    const at = Date.now(), known = [...lists].filter(([path]) => keep.folders.has(path));
    keep.commitAll(new Map(known), [], known.flatMap(([path, list]) => { const was = keep.folders.get(path); return was ? diffFolder(path, itemsIn(was), list, was.at, at, keep.isMine) : []; }), at);
  }
  const news = useMemo(() => {
    const rec = keep?.folders.get(folder);
    if (!keep || !rec || !items) return undefined;
    const till = Date.now(), own = diffFolder(folder, itemsIn(rec), items, rec.at, till, keep.isMine);
    const deeper = currentInside ? [...currentInside.lists].flatMap(([path, list]) => { const was = keep.folders.get(path); return was ? diffFolder(path, itemsIn(was), list, was.at, till, keep.isMine) : []; }) : [];
    const all = matchMoves([...own, ...deeper]), mine = all.filter((c) => parentPath(c.path) === folder), below = all.filter((c) => parentPath(c.path) !== folder);
    const words = new Map<string, string>(), counts = new Map<string, number>();
    for (const c of all) if (c.kind !== "gone") {
      words.set(c.path, markWords(c));
      if (!c.dir) for (let up = parentPath(c.path); up && up !== folder; up = parentPath(up)) counts.set(up, (counts.get(up) ?? 0) + 1);
    }
    for (const [path, n] of counts) if (!words.has(path)) words.set(path, insideWords(n));
    return { at: rec.at, mine, below, words };
  }, [keep, turn, folder, items, currentInside, here]);

  if (!on) return { rows: [], any: false, panel: null, strip: null, dot: () => null, words: () => null, title: (path) => path, leave };

  const marks = news?.words ?? NONE;
  const start = () => {
    if (!keep) return;
    needs.makeRoom();
    session.current = { folders: new Map(keep.folders), folder };
    setShown({ at: here, turn: ++turns.current });
  };
  const toList = () => setTimeout(() => document.querySelector<HTMLElement>(".files .file-list")?.focus({ preventScroll: true }), 0);
  const markSeen = () => {
    if (!keep || !news || !items) return;
    // What was in a folder that is gone goes with it.
    const gone = keptUnder(keep.folders, folder).filter((path) => news.mine.some((c) => c.kind === "gone" && c.dir && (path === c.path || isUnder(path, c.path))));
    const lost = gone.flatMap((path) => { const was = keep.folders.get(path); return was ? diffFolder(path, itemsIn(was), new Map(), was.at, Date.now()) : []; });
    seeAll(new Map([[folder, items], ...(currentInside?.lists ?? [])]));
    if (gone.length) keep.commitAll(new Map(), gone, lost, Date.now());
    if (!currentInside) seeInside.current = { of: here, keep };
    toList();
  };
  const host: NewHost | undefined = open && keep ? {
    folder, keep, session, listed: needs.listed, narrow: needs.narrow, covered: needs.covered, selection: needs.selection, unsaved: () => now.current.unsaved(),
    open: (path) => now.current.open(path), trash: () => now.current.trash(),
    show: (path, kind) => { setShown(undefined); now.current.show(path, kind); },
    close: () => { setShown(undefined); setTimeout(() => document.querySelector<HTMLElement>('.files [aria-haspopup="menu"][aria-label="More"]')?.focus({ preventScroll: true }), 0); },
    here: () => { if (workspace !== mini.context?.workspace) throw new Error("The workspace changed. Open this again from the folder you want."); },
  } : undefined;
  const count = (news?.mine.length ?? 0) + (news?.below.length ?? 0);
  const line = !news || !count ? "" : news.mine.length ? `${sinceWords(news.at, clockNow()).replace("since", "Since")}: ${shortWords([...news.mine, ...news.below])}` : `In folders inside: ${shortWords(news.below)}`;
  return {
    leave, any: count > 0,
    rows: [{ key: "newhere", label: "What is new here…", icon: "clock", disabled: !keep, onSelect: start }],
    panel: host && <NewPanel key={`${workspace}:${shown?.turn}`} host={host} />,
    strip: news && line && <div class="fresh-strip"><p role="status"><i class="fresh-dot" aria-hidden="true" />{line.replace(/(\d) (?=\p{L})/gu, "$1\u00a0")}</p>
      <LinkButton onClick={start}>Show</LinkButton><IconButton icon="check" size={14} label="Mark all as seen" onClick={markSeen} /></div>,
    dot: (path) => marks.has(path) && <i class="fresh-dot" />,
    words: (path) => { const said = marks.get(path); return said && <span class="sr-only">, {said}</span>; },
    title: (path) => { const said = marks.get(path); return said ? `${path}\n${said}` : path; },
  };
}
