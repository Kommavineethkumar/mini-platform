// Study (Labs, the Reader's own `labsStudy` setting; docs/design/reader-study.md), the view's half: the switch, the excerpts of
// the PDF that is open, kept in the Reader's own storage on this device and written only on the person's press, and the moves
// between a card, its passage and Canvas. The rules are in model.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Rotation } from "../core";
import { chapterAt, type OutlineItem } from "../reading/queries";
import { endPlaceLight, lightPlace } from "../placeLight";
import { offerAction } from "../toastActions";
import type { ReaderSession } from "../session";
import type { PageScrollerHandle, ScrollerStudy } from "../view/PageScroller";
import {
  EMPTY_STUDY, addExcerpt, canvasMap, cannotAdd, excerptId, readStudy, sameExcerpt, studyKey, studyMap, turnBoxes, writeStudyOver,
  type Box, type Excerpt, type MapBranch, type Study,
} from "./model";
import { isUnread, UNREAD } from "../stored";

export const CANVAS_APP = "dev.mini.canvas";
/** The Reader's Labs switch. Anything but `true` is off. */
export const studyOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsStudy === true;

const kvApi = () => { try { return mini.kv; } catch { return undefined; } };
const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };
const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };

/** The lab's switch, followed live (an older SDK, or a test without a host, reads as off). */
export function useStudyLab(): boolean {
  const [on, setOn] = useState(() => studyOn(settingsNow()));
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(studyOn(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  return on;
}

/** A new hand-off id for Canvas: letters and digits (Canvas's handoff.ts takes 8 to 40). */
export function handoffId(random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

/** The view params Canvas reads as a map from Reader (its studyArrival.ts). */
export function studyHandoff(title: string, path: string, branches: readonly MapBranch[], now: number, id = handoffId()) {
  const { map, left } = canvasMap(title, branches);
  return { handoff: { v: 1, id, at: now, from: "reader", title: map.t, map, back: { path } }, left };
}

/** All of an excerpt's lines as one rectangle, turned as the pages are drawn now: what the light on going to it covers. */
export function excerptLight(e: Excerpt, rot: Rotation): { page: number; x: number; y: number; w: number; h: number; rot: Rotation } | null {
  const boxes = turnBoxes(e.rects, e.rot, rot);
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w)), b = Math.max(...boxes.map((q) => q.y + q.h));
  return { page: e.page, x, y, w: r - x, h: b - y, rot };
}

export interface StudyDeps {
  session: ReaderSession;
  pages: { current: PageScrollerHandle | null };
  view(): "page" | "reflow";
  /** A quiet note to the person (a toast). */
  tell(text: string): void;
  /** Say it to a screen reader too. */
  say(text: string): void;
  /** The words selected in the reading view, with their boxes on the drawn page (readingExcerpt.ts); null with none. */
  selectedInText?(): Promise<{ page: number; quote: string; rects: Box[] } | null>;
  /** The panel would lie over the page, not beside it. */
  narrow?(): boolean;
  /** Find these words from this page and light them: where the kept boxes do not apply, as in the reading view. */
  seek?(quote: string, page: number, path: string): void;
}

export interface StudyApi {
  on: boolean;
  /** Study's own switch, whatever else needs the excerpts. */
  lab: boolean;
  /** This PDF can keep excerpts: it has a workspace path, and the workspace is known. */
  keeps: boolean;
  study: Study;
  /** What is kept for this PDF has been read (`study` is empty until then). */
  loaded: boolean;
  map: MapBranch[];
  open: boolean;
  setOpen(open: boolean): void;
  focus: string | null;
  setFocus(id: string | null): void;
  /** The id that just arrived, for its card's arrival motion; cleared after a moment. */
  fresh: string | null;
  /** Keep the words selected on the page, or in the reading view, as an excerpt. */
  excerpt(): void;
  /** Change the study, read fresh from storage first so another Reader pane's excerpts are kept. */
  change(fn: (s: Study) => Study): void;
  /** Go to an excerpt's passage and light it. */
  go(id: string): void;
  /** The same for a passage that is not in the study (a teammate's). */
  goTo(e: Excerpt): void;
  /** Where this PDF's study is kept, once it has been read; null before, or when it keeps none. */
  storedAt: { key: string; workspace: string } | null;
  /** Open Canvas beside the Reader with this study's map. */
  mapInCanvas(): void;
  /** A hand-off from Canvas's "Open in Reader": go to this excerpt once the study of `path` is read. */
  arrive(path: string, id: string): void;
  /** What the page view draws, or null. */
  scroller: ScrollerStudy | null;
}

/** A change that is not in storage yet, and where it belongs. */
interface Waiting { at: string; ws: string; pages: number; title: string; fn: (s: Study) => Study }
const TRIES = 6;
/** Puts these changes of one PDF on top of what is stored now: another pane's stay, also one that lands meanwhile. */
async function store(k: NonNullable<ReturnType<typeof kvApi>>, [first, ...more]: readonly [Waiting, ...Waiting[]]): Promise<Study> {
  const { at, ws, pages, title } = first;
  for (let i = 0; i < TRIES; i++) {
    const raw = await k.get(at, ws), stored = readStudy(raw, pages), next = [first, ...more].reduce((s, w) => w.fn(s), stored);
    if (next === stored) return next;
    const value = writeStudyOver(raw, stored, next, title), swapped = await k.compareExchange?.(at, raw ?? undefined, value, ws);
    if (swapped === undefined) await k.set(at, value, ws); // a host from before swaps
    if (swapped !== false) return next;
  }
  throw new Error("busy");
}

export const NOT_SAVED = "Couldn't save this change to the study. It is still here, and Mini keeps trying.";
export const SAVED_NOW = "Your change to the study is saved now.";
/** How long until storage is asked again for what it refused, the first time and at most. */
const AGAIN_MS = 5000, AGAIN_MOST = 60_000;

/** How long a card keeps its arrival motion. */
const FRESH_MS = 900;

/** `also`: another lab that is on needs the excerpts (Team highlights), whatever Study's own switch says. */
export function useStudy(deps: StudyDeps, s: { path: string; pages: number; generation: number; status: string; rotation: Rotation; outline: OutlineItem[]; title: string; name: string }, also = false, moves = 0): StudyApi {
  const lab = useStudyLab(), on = lab || also;
  const workspace = workspaceNow();
  const key = on && s.status === "ready" && s.path && workspace ? studyKey(workspace, s.path) : null;
  const [loaded, setLoaded] = useState<{ key: string; study: Study } | null>(null);
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const [focus, setFocus] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const keyRef = useRef(key);
  keyRef.current = key;
  const arrival = useRef<{ path: string; id: string } | null>(null);
  const writes = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef<Waiting[]>([]);
  const study = loaded && loaded.key === key ? loaded.study : EMPTY_STUDY;
  const studyRef = useRef(study);
  studyRef.current = study;
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const sRef = useRef(s);
  sRef.current = s;

  const goTo = useCallback((e: Excerpt) => {
    const d = depsRef.current, handle = d.pages.current;
    setFocus(e.id);
    if (d.view() !== "page" || !handle) { d.session.goto(e.page); d.seek?.(e.quote, e.page, sRef.current.path); return; }
    const lit = excerptLight(e, sRef.current.rotation);
    // Kept without boxes (words the page draws another way): they are looked for instead.
    if (!lit && d.seek) { d.session.goto(e.page); d.seek(e.quote, e.page, sRef.current.path); return; }
    handle.scrollToPage(e.page, lit ? { y: Math.max(0, lit.y - 0.08) } : undefined);
    if (lit && handle.light) {
      const generation = sRef.current.generation;
      lightPlace(lit, handle.light, () => sRef.current.generation === generation);
    }
  }, []);
  const go = useCallback((id: string) => {
    const e = studyRef.current.excerpts.find((x) => x.id === id);
    if (e) goTo(e);
  }, [goTo]);

  // Read the study of the PDF that is open; nothing is read with the lab off.
  useEffect(() => {
    if (!key || !workspace) return;
    let live = true;
    const k = kvApi();
    if (!k) return;
    void k.get(key, workspace).then((raw) => {
      if (live && keyRef.current === key) setLoaded({ key, study: waiting.current.filter((w) => w.at === key).reduce((s, w) => w.fn(s), readStudy(raw, sRef.current.pages)) });
    }).catch(() => { if (live) depsRef.current.tell("Couldn't read this PDF's study. Try opening it again."); });
    return () => { live = false; };
  }, [key, workspace, s.generation, moves]);
  // Canvas's "Open in Reader": once the study of that PDF is read, open its card and light its passage.
  const [arrivals, setArrivals] = useState(0);
  const ready = loaded !== null && loaded.key === key;
  useEffect(() => {
    const a = arrival.current;
    // (`askedFor`: the map names the path the PDF had before it was renamed.)
    if (!a || !ready || (a.path !== sRef.current.path && a.path !== depsRef.current.session.askedFor)) return;
    arrival.current = null;
    if (!studyRef.current.excerpts.some((e) => e.id === a.id)) { depsRef.current.tell("That excerpt is no longer in this PDF's study."); return; }
    setOpen(true);
    // After the page view has its layout for this PDF.
    const t = setTimeout(() => go(a.id), 120);
    return () => clearTimeout(t);
  }, [ready, arrivals, s.generation, go]);
  // A new PDF starts with nothing focused.
  useEffect(() => { setFocus(null); endPlaceLight(true); }, [s.generation]);

  /** Writes what waits. `asked`: the PDF of a change just made, which the person is told of when it can't be saved. */
  const again = useRef<ReturnType<typeof setTimeout>>(), wait = useRef(AGAIN_MS), refused = useRef(false), alive = useRef(true);
  const keep = useCallback((asked?: string) => {
    const k = kvApi();
    if (!k) return;
    clearTimeout(again.current);
    writes.current = writes.current.then(async () => {
      // What storage refused before goes along with this one.
      for (const at of new Set(waiting.current.map((w) => w.at))) {
        const mine = waiting.current.filter((w) => w.at === at), settle = () => { waiting.current = waiting.current.filter((w) => !mine.includes(w)); }, [first, ...more] = mine;
        if (!first) continue;
        try {
          const next = await store(k, [first, ...more]);
          settle();
          if (keyRef.current === at) setLoaded({ key: at, study: waiting.current.filter((w) => w.at === at).reduce((s, w) => w.fn(s), next) });
        } catch (e) {
          // Never to be written there: it is not shown as kept either.
          if (isUnread(e)) { settle(); if (keyRef.current === at) setLoaded({ key: at, study: EMPTY_STUDY }); } else refused.current = true;
          if (at === asked) depsRef.current.tell(isUnread(e) ? UNREAD : NOT_SAVED);
        }
      }
      clearTimeout(again.current);
      if (waiting.current.length) {
        // Nobody may change anything here again: it is not left to the next change.
        if (alive.current) { again.current = setTimeout(() => keep(), wait.current); wait.current = Math.min(AGAIN_MOST, wait.current * 2); }
      } else {
        if (refused.current && alive.current) depsRef.current.tell(SAVED_NOW);
        refused.current = false; wait.current = AGAIN_MS;
      }
    });
  }, []);
  // The window is put away or closed: once more now, as no timer may run after this.
  useEffect(() => {
    alive.current = true;
    const hidden = () => { if (document.hidden && refused.current) keep(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { alive.current = false; document.removeEventListener("visibilitychange", hidden); clearTimeout(again.current); if (refused.current) keep(); };
  }, [keep]);

  const change = useCallback((fn: (st: Study) => Study) => {
    const k = kvApi();
    if (!k || !key || !workspace) return;
    // Of the PDF this was drawn for: a card that goes with it hands in its last words when another one is open already.
    const now = keyRef.current === key ? sRef.current : s;
    // Show it at once; write it on top of what is stored now, one write after another.
    setLoaded((l) => (l && l.key === key ? { key, study: fn(l.study) } : l));
    waiting.current.push({ at: key, ws: workspace, pages: now.pages, title: now.title || now.name, fn });
    keep(key);
  }, [key, workspace]);

  const excerpt = useCallback(async () => {
    const d = depsRef.current, st = sRef.current;
    if (!keyRef.current) {
      d.tell(st.path ? "Study keeps excerpts once the workspace is ready." : "Study keeps excerpts of PDFs in your workspace. Save this one there to study it.");
      return;
    }
    const inText = d.view() !== "page", at = keyRef.current;
    const got = inText ? await d.selectedInText?.() : d.pages.current?.excerpt?.();
    if (keyRef.current !== at) return; // another PDF was opened meanwhile
    if (!got) { d.tell("Select some words on the page first."); return; }
    const n = { page: got.page, quote: got.quote, rects: got.rects as Box[], rot: inText ? (0 as const) : st.rotation, chapter: chapterAt(st.outline, got.page)?.title ?? "" };
    const there = sameExcerpt(studyRef.current, n);
    if (there) { setOpen(true); setFocus(there.id); d.say("Already in your study."); return; }
    const no = cannotAdd(studyRef.current, n);
    if (no) { d.tell(no); return; }
    const id = excerptId();
    change((x) => addExcerpt(x, n, id, Date.now()));
    try { window.getSelection?.()?.removeAllRanges(); } catch { /* nothing selected */ }
    if (openRef.current || !d.narrow?.()) setOpen(true);
    // In a narrow pane the panel would lie over the page, between the person and the next passage: it is offered instead.
    else offerAction("Kept in Study", "Open Study", () => { if (keyRef.current === at) { setOpen(true); setFocus(id); } });
    setFocus(id);
    setFresh(id);
    setTimeout(() => setFresh((f) => (f === id ? null : f)), FRESH_MS);
    d.say(`Excerpted from page ${got.page}.`);
  }, [change]);

  const press = useCallback(() => { void excerpt(); }, [excerpt]);
  const map = useMemo(() => studyMap(study, s.outline), [study, s.outline]);

  const mapInCanvas = useCallback(() => {
    const d = depsRef.current, st = sRef.current;
    if (!studyRef.current.excerpts.length) { d.tell("Excerpt a passage first, then map it in Canvas."); return; }
    const { handoff, left } = studyHandoff(st.title || st.name, st.path, map, Date.now());
    try {
      mini.ui.openView({ app: CANVAS_APP, view: "main", slot: "pane", params: { handoff } } as Parameters<typeof mini.ui.openView>[0]);
    } catch (e) {
      d.tell(`Canvas could not be opened: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    d.say(left ? `Opening Canvas with the first ${150 - 1} parts of the map; ${left} more stay here.` : "Opening Canvas beside the PDF with the map.");
  }, [map]);

  const arrive = useCallback((path: string, id: string) => {
    arrival.current = { path, id };
    setArrivals((n) => n + 1);
  }, []);

  const rot = s.rotation;
  const scroller = useMemo<ScrollerStudy | null>(() => {
    if (!key || !study.excerpts.length) return null;
    return {
      marks: study.excerpts.map((e) => ({
        id: e.id, page: e.page, rects: turnBoxes(e.rects, e.rot, rot), hue: e.hue, focused: e.id === focus,
        label: `Open the excerpt “${e.quote.length > 40 ? `${e.quote.slice(0, 39)}…` : e.quote}” in Study`,
      })),
      onPick: (id) => { setOpen(true); setFocus(id); },
    };
  }, [key, study, rot, focus]);

  const storedAt = useMemo(() => (key && workspace && ready ? { key, workspace } : null), [key, workspace, ready]);

  return {
    goTo, storedAt, lab,
    on, keeps: !!key, study, loaded: ready, map, open: on && open, setOpen, focus, setFocus, fresh, excerpt: press, change, go, mapInCanvas, arrive, scroller,
  };
}
