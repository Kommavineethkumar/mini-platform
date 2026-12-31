// "Read to here" (Labs, `labsReadTo`), what the person sees of it: a silk ribbon at the right edge of the view. Pulled down, it runs
// along a ruler of the reading time ahead and stays at the page where they will stop; then they start, or set a time aside for it on
// their Schedule. While they read it shows what is left and draws in. The rules are in model.ts, the asks of other apps in time.ts.
//
// The ribbon is one element all along: a button at rest and a slider once it is pulled, so a finger that started on it keeps it. It
// hangs in the 12 px the page view leaves beside a page, and in the reading view's margin, so at rest it covers no words.
import { Fragment, type JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { read, useActionsHere } from "../neighbours/client";
import type { DocState, ReaderSession } from "../session";
import { WORDS_PER_MINUTE } from "../readingProgress";
import {
  chaptersOf, cut, farOn, firstStop, fitted, FOOT, hungLength, MIN_PAGES, minutesWord, namesOf, nextStop, pagesWord, PEEK, placeOn, rulerOf, sittingId, sittingTitle,
  stepStop, stopAt, stopLine, stopMinutes, stopWords, swell, ticksOf, toGo, TOP, waitAtStop, wordsByPage, wordsIn, type Doc, type Ruler, type Sitting as Kept,
} from "./model";
import { NO_PACE, paceOf, withPage } from "./pace";
import type { SittingApi } from "./seam";
import { Bow, StopLine } from "./StopLine";
import { loadPace, loadSittings, savePace, savePlanned, saveSitting, workspaceNow } from "./store";
import {
  ADD_EVENT, addInput, alreadyRunning, ASKED, canPlan, FOCUS_START, focusInput, focusMinutes, OPEN_TIME, openInput, PLANNED, plannedInput, planMinutes, readAdded, readPlanned,
  readTimes, UNDO_EVENT, whenWords, type Slot,
} from "./time";
import "./sitting.css";

export interface SittingProps {
  session: ReaderSession;
  s: DocState;
  /** Words from each page to the end, once the whole text is in (App's own count). */
  left: readonly number[] | null;
  /** Goes up when what is kept for a PDF was moved in storage (home/). */
  moves: number;
  labels: readonly string[] | null;
  stage: { current: HTMLElement | null };
  root: { current: HTMLElement | null };
  /** A panel is open beside the page: the ribbon waits. */
  quiet: boolean;
  /** A presentation, a review, printing or a round of recall: the line on the page goes too. */
  off: boolean;
  tell(text: string): void;
  say(text: string): void;
  /** The keyboard goes back to the pages. */
  refocus(): void;
  onApi(api: SittingApi | null): void;
}

/** At rest; being pulled along the ruler; hung, with what to do next; or choosing a time. */
type Phase = "rest" | "pull" | "ask" | "times";
/** Reaching the stop: what was read, and what could be next. */
interface Reached { words: string; page: number; next: ReturnType<typeof nextStop> }
const WAITS = "It waits for your approval in Mini.";
/** A press that moves less than this is a press. */
const SLOP = 5;
/** A view that has no size yet (a test, a pane still opening). */
const NO_HEIGHT = 700;

export function Sitting(p: SittingProps) {
  const { s, session, quiet, off, onApi } = p;
  const deps = useRef(p);
  deps.current = p;

  // ---- the person's own pace -----------------------------------------------------------------------------------------
  const [learnt, setLearnt] = useState(NO_PACE);
  const learntRef = useRef(learnt);
  const pace = paceOf(learnt);
  useEffect(() => {
    let live = true;
    void loadPace().then((v) => { if (live && learntRef.current === NO_PACE) { learntRef.current = v; setLearnt(v); } });
    return () => { live = false; };
  }, []);

  // ---- the PDF, in words ---------------------------------------------------------------------------------------------
  const words = useMemo(() => wordsByPage(p.left), [p.left]);
  const chapters = useMemo(() => chaptersOf(s.outline, s.pages, (n) => s.model?.pages[n - 1]), [s.outline, s.pages, s.model]);
  const label = useCallback((n: number) => p.labels?.[n - 1] || String(n), [p.labels]);
  const doc = useMemo<Doc>(() => ({ pages: s.pages, words, pace, chapters, label }), [s.pages, words, pace, chapters, label]);
  const title = s.title || s.name;
  /** Counted, or known to have nothing to count: before that no minutes are said and no ribbon is offered. */
  const known = !!p.left || s.textless || !!s.textFailed;

  // ---- what is kept for it -------------------------------------------------------------------------------------------
  // A PDF of this workspace is kept under its path. One from the computer has a ribbon while it is open.
  const home = s.path && session.inThisWorkspace() ? workspaceNow() ?? null : null;
  const where = s.path && !home ? null : `${s.generation}:${home ?? ""}`;
  const whereRef = useRef(where);
  whereRef.current = where;
  const [had, setHad] = useState<{ where: string; sitting: Kept | null } | null>(null);
  const loaded = !!where && had?.where === where, kept = loaded && had?.sitting && !had.sitting.done ? had.sitting : null;
  const keptRef = useRef(kept);
  keptRef.current = kept;
  const problem = useRef(false);
  const later = useRef<{ timer: ReturnType<typeof setTimeout>; now(): void } | null>(null);
  const flush = useCallback(() => { const l = later.current; later.current = null; if (l) { clearTimeout(l.timer); l.now(); } }, []);

  /** Keep `next` in place of what this PDF had. A page turned is written a little later, with the next ones. */
  const put = useCallback((next: Kept, soon = true) => {
    const at = whereRef.current;
    if (!at) return;
    setHad({ where: at, sitting: next });
    keptRef.current = next.done ? null : next;
    clearTimeout(later.current?.timer);
    later.current = null;
    const workspace = next.path ? at.slice(at.indexOf(":") + 1) : "";
    if (!workspace) return;
    const now = () => void saveSitting(workspace, next).then(() => { problem.current = false; }, () => {
      if (!problem.current) deps.current.tell("Couldn't keep your stop on this device. It stays while this PDF is open.");
      problem.current = true;
    });
    if (soon) now(); else later.current = { now, timer: setTimeout(flush, 1500) };
  }, [flush]);
  const movedAt = useRef(p.moves);
  useEffect(() => {
    if (!where) return;
    let live = true;
    // A ribbon that came along with a renamed file, or went back on Undo: what is stored is right then.
    const again = movedAt.current !== p.moves;
    movedAt.current = p.moves;
    const settle = (sitting: Kept | null) => { if (live) setHad((h) => (h?.where === where && !again ? h : { where, sitting })); };
    if (!home) settle(null);
    else void loadSittings(home).then((all) => settle(fitted(all.find((x) => x.path === s.path), s.pages)), () => settle(null));
    return () => { live = false; flush(); };
  }, [where, p.moves]);

  // ---- where it is and what is open ----------------------------------------------------------------------------------
  const [phase, setPhase] = useState<Phase>("rest");
  const [draft, setDraft] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [reached, setReached] = useState<Reached | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [box, setBox] = useState({ height: NO_HEIGHT, right: 0 });
  const ribbon = useRef<HTMLDivElement>(null), self = useRef<HTMLDivElement>(null);
  const covered = quiet || off || !loaded;
  const open = phase !== "rest" && !covered;
  const close = useCallback((focus = false) => {
    setPhase("rest"); setDragging(false); setNote("");
    if (focus) ribbon.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => { close(); setReached(null); setBusy(false); working.current = false; }, [where]);
  useEffect(() => { if (covered) close(); }, [covered]);
  // The scrollbar, where it takes room, stays free. Read after each draw: a panel, a zoom or a turned page can bring or take it.
  useLayoutEffect(() => {
    const stage = p.stage.current, height = p.root.current?.clientHeight || NO_HEIGHT, right = stage ? Math.max(0, stage.offsetWidth - stage.clientWidth) : 0;
    setBox((b) => (b.height === height && b.right === right ? b : { height, right }));
  });

  const room = Math.max(120, box.height - TOP - FOOT), page = s.page;
  const ahead = kept && kept.stop >= page ? kept.stop : null;
  const ruler = useMemo<Ruler>(() => rulerOf(words, s.pages, page, room, pace, ahead ?? 0), [words, s.pages, page, room, pace, ahead]);
  const now = useRef({ ruler, room, chapters, phase, draft, doc, page });
  now.current = { ruler, room, chapters, phase, draft, doc, page };
  const canHang = loaded && known && s.pages >= MIN_PAGES && page < s.pages;

  // ---- other apps ----------------------------------------------------------------------------------------------------
  const event = kept?.event && kept.event.end > Date.now() ? kept.event : undefined;
  // Asked from the first time the ribbon is taken hold of, or for a sitting that has a time.
  const [asked, setAsked] = useState(false);
  useEffect(() => { if (open) setAsked(true); }, [open]);
  const here = useActionsHere((asked && !!home) || !!event, ASKED);
  const still = (at: string | null, id: string) => whereRef.current === at && at !== null && keptRef.current?.id === id;

  // When it is now, by Schedule: as the PDF opens and whenever the Reader comes back into sight.
  const looks = useRef(0);
  const look = useRef(() => {});
  look.current = () => {
    const k = keptRef.current, e = k?.event, at = whereRef.current;
    if (!k || !e || !home || e.end <= Date.now() || !here.has(PLANNED) || working.current) return;
    const mine = ++looks.current;
    void read(PLANNED, plannedInput(k)).then((out) => {
      const was = keptRef.current;
      if (mine !== looks.current || !was || !still(at, k.id) || was.event !== e || out === null || working.current) return;
      const next = readPlanned(out, k, e, Date.now());
      if (next === e) return;
      const { event: _, ...rest } = was;
      put(next ? { ...rest, event: next } : rest);
      // A new time shows on the ribbon. One that is gone is said, once.
      if (!next) deps.current.tell("The time you set aside to read this is no longer on your Schedule.");
    });
  };
  useEffect(() => { look.current(); }, [where, kept?.event?.id, here]);
  useEffect(() => mini.on("visibility", (visible) => { if (visible) look.current(); }), []);

  // ---- hanging it ----------------------------------------------------------------------------------------------------
  /** Whether the keyboard goes on to the first thing to press, once it is drawn. */
  const toCard = useRef(false);
  useLayoutEffect(() => {
    if (!toCard.current || phase === "rest" || phase === "pull") return;
    toCard.current = false;
    // While times are looked for there is nothing to press yet: the slip itself holds the keyboard.
    (self.current?.querySelector<HTMLElement>(".sit-card button") ?? self.current?.querySelector<HTMLElement>(".sit-card"))?.focus({ preventScroll: true });
  }, [phase, kept]);

  const pull = (to?: number | null) => {
    const n = now.current;
    setReached(null); setNote("");
    setDraft(to === undefined ? keptRef.current?.stop ?? firstStop(n.ruler, n.doc.words, n.doc.pace, n.chapters) : to);
    setPhase("pull");
  };
  const hang = (stop: number | null, byKey = false) => {
    const k = keptRef.current, n = now.current;
    setDragging(false);
    if (stop === null) {
      close(byKey);
      if (!k) return;
      put({ ...k, done: true });
      deps.current.say("The ribbon is off.");
      if (k.event && k.event.end > Date.now()) deps.current.tell("The ribbon is off. The time on your Schedule is still there.");
      return;
    }
    const from = k ? Math.min(k.from, n.page) : n.page;
    if (!k || k.stop !== stop) put(k ? { ...k, from, stop, title: cut(title, 200) } : { id: sittingId(), path: s.path, title: cut(title, 200), from, stop, at: Date.now(), far: n.page });
    setDraft(stop);
    toCard.current = byKey;
    setPhase("ask");
    deps.current.say(`${stopLine(n.doc, n.page, stop)}.`);
  };
  const press = () => {
    const to = beneath.current;
    beneath.current = null;
    if (to?.isConnected) { to.focus({ preventScroll: true }); to.click(); return; }
    if (phase === "pull") { hang(draft, true); return; }
    if (phase !== "rest") { close(); return; }
    if (ahead !== null) { setDraft(ahead); toCard.current = true; setPhase("ask"); } else pull(firstStop(ruler, words, pace, chapters));
  };

  // One finger, pen or mouse. It is followed on the window, so the ribbon may be anywhere under it.
  const held = useRef<(() => void) | null>(null);
  const swallow = useRef(false);
  /** What the page has under a finger that came down beside the silk: a note, a tag or a mark in its margin has the press. */
  const beneath = useRef<HTMLElement | null>(null);
  const under = (e: PointerEvent): HTMLElement | null => {
    const b = ribbon.current?.getBoundingClientRect();
    if (!b || e.clientX >= b.left) return null;
    const hit = document.elementsFromPoint?.(e.clientX, e.clientY).find((el) => p.stage.current?.contains(el));
    return hit?.closest<HTMLElement>("button, a[href]") ?? null;
  };
  const take = (e: PointerEvent, at: "ribbon" | "ruler") => {
    if (held.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    beneath.current = at === "ribbon" && phase === "rest" ? under(e) : null;
    if (beneath.current) return;
    const id = e.pointerId, from = e.clientY;
    let moving = at === "ruler";
    const top = () => (self.current?.getBoundingClientRect().top ?? 0) + TOP;
    // Held where it was taken: the ribbon's end follows the pointer from there.
    const end = Number.parseFloat(ribbon.current?.style.getPropertyValue("--sit-end") ?? "") || 0, grip = at === "ribbon" ? end + (top() - TOP) - from : 0;
    const follow = (y: number) => { const n = now.current; setDraft(stopAt(n.ruler, y + grip - top(), n.room, n.chapters)); };
    const start = (y: number) => { moving = true; setReached(null); setNote(""); setDragging(true); setPhase("pull"); follow(y); };
    const stop = () => { held.current = null; window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", lost); };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      // A release this window never heard of (outside Mini, over another frame): as it was.
      if (m.pointerType === "mouse" && m.buttons === 0) { lost(m); return; }
      if (!moving && Math.abs(m.clientY - from) < SLOP) return;
      if (moving) follow(m.clientY); else start(m.clientY);
    };
    const up = (u: PointerEvent) => {
      if (u.pointerId !== id) return;
      stop();
      if (!moving) return; // a press: its click says so
      swallow.current = true;
      setTimeout(() => { swallow.current = false; }, 0);
      const n = now.current;
      hang(stopAt(n.ruler, u.clientY + grip - top(), n.room, n.chapters));
    };
    const lost = (c: PointerEvent) => { if (c.pointerId === id) { stop(); if (moving) close(); } };
    held.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", lost);
    e.preventDefault(); // no text is selected on the way
    try { ribbon.current?.setPointerCapture(id); } catch { /* the window still hears it here */ }
    ribbon.current?.focus({ preventScroll: true });
    if (moving) start(e.clientY);
  };
  useEffect(() => () => held.current?.(), []);
  useEffect(() => { if (covered) held.current?.(); }, [covered]);

  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const enter = e.key === "Enter" || e.key === " ";
    if (!enter && !open) return;
    const to = enter ? undefined : stepStop(ruler, phase === "pull" ? draft : ahead, e.key, chapters);
    if (!enter && to === undefined) return;
    // The Reader's own keys (the arrows turn pages) do nothing here.
    e.preventDefault();
    e.stopPropagation();
    if (enter) { beneath.current = null; if (!e.repeat) press(); } else if (phase === "pull") setDraft(to ?? null); else pull(to ?? null);
  };
  // Escape leaves it as it was, and so does a press anywhere else.
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      held.current?.();
      const at = document.activeElement;
      close(!at || at === document.body || !!self.current?.contains(at));
    };
    const away = (e: PointerEvent) => { if (!(e.target instanceof Node && self.current?.contains(e.target))) close(); };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", away, true);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("pointerdown", away, true); };
  }, [open]);

  // ---- start now, or plan a time -------------------------------------------------------------------------------------
  const minutes = kept ? stopMinutes(doc, Math.max(page, kept.from), kept.stop) : null;
  const named = kept ? sittingTitle(title, label(kept.stop)) : "";
  const startNow = () => {
    const k = keptRef.current, workspace = workspaceNow();
    if (!k) return;
    if (page <= k.stop) put({ ...k, from: page, far: page });
    close();
    p.refocus();
    if (minutes === null || !home || !workspace || !here.has(FOCUS_START)) return;
    const tell = (text: string) => deps.current.tell(text);
    void mini.call(FOCUS_START, focusInput(title, label(k.stop), minutes, workspace), { onPending: () => tell(WAITS) })
      .catch((e: unknown) => tell(alreadyRunning(e) ? "A Focus block is already running, so no other was started. Your stop is set." : "Focus did not start a block. Your stop is set."));
  };

  /** One change on Schedule at a time. What it says is shown only while this sitting is still in front. */
  const change = async (run: (k: Kept, current: () => boolean) => Promise<string>, failed: string) => {
    const k = keptRef.current, at = whereRef.current;
    if (!k || working.current) return;
    working.current = true;
    looks.current++;
    const current = () => still(at, k.id);
    setBusy(true); setNote("");
    let said: string;
    try { said = await run(k, current); } catch { said = failed; }
    if (whereRef.current !== at) return; // another PDF: it has started afresh
    working.current = false;
    setBusy(false);
    if (current()) setNote(said);
  };
  const plan = (slot: Slot) => change(async (k, current) => {
    const workspace = home;
    const made = readAdded(await mini.call(ADD_EVENT, addInput(k, title, label(k.stop), slot), { onPending: () => { if (current()) setNote(WAITS); } }), slot);
    if (typeof made === "string") return made;
    // Left meanwhile: the time is still this sitting's, and shows when its PDF opens again.
    if (!current()) { if (workspace) await savePlanned(workspace, k.id, made); return ""; }
    // What is planned is the reading from here on.
    const at = Math.min(now.current.page, k.stop);
    put({ ...(keptRef.current ?? k), from: at, far: at, event: made });
    toCard.current = true;
    setPhase((x) => (x === "times" ? "ask" : x));
    deps.current.say(`${whenWords(made.start, Date.now())}, on your Schedule.`);
    return "";
  }, "That time was not added. Try again.");
  const undo = () => change(async (k, current) => {
    const e = k.event;
    if (!e) return "";
    const out = await mini.call<{ removed?: unknown; message?: unknown } | null>(UNDO_EVENT, { id: e.id, version: e.version });
    if (out?.removed !== true) return typeof out?.message === "string" ? cut(out.message, 200) : "Could not take that back. Open it in Schedule instead.";
    if (current()) { const { event: _, ...rest } = keptRef.current ?? k; toCard.current = true; put(rest); }
    return "Taken off your Schedule.";
  }, "Could not take that back. Open it in Schedule instead.");

  // ---- reading -------------------------------------------------------------------------------------------------------
  const wasOn = useRef({ generation: -1, page: 0, at: 0 });
  const [awake, setAwake] = useState(() => !document.hidden);
  useEffect(() => {
    const change = () => { if (document.hidden) flush(); setAwake(!document.hidden); };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, [flush]);
  useEffect(() => {
    const was = wasOn.current, at = Date.now();
    wasOn.current = { generation: s.generation, page, at: awake ? at : 0 };
    if (was.generation !== s.generation) return;
    // Only the very next page tells how long this one took, and only while the Reader was in sight all along.
    if (awake && was.at && page === was.page + 1 && words) {
      const next = withPage(learntRef.current, words[was.page - 1] ?? 0, at - was.at);
      if (next !== learntRef.current) { learntRef.current = next; setLearnt(next); savePace(next); }
    }
    const k = keptRef.current, far = k ? farOn(k.far, page) : 0;
    if (k && far !== k.far) put({ ...k, far }, false);
  }, [s.generation, page, awake]);

  const [seen, setSeen] = useState(false);
  const onSeen = useCallback((v: boolean) => setSeen(v), []);
  const arrive = () => {
    const k = keptRef.current, n = now.current;
    if (!k) return;
    put({ ...k, done: true });
    // Pages that were jumped over were not read, and are not said to be.
    const count = k.stop - k.from + 1, all = k.far >= k.stop - 1;
    const said = `${all ? `You read ${pagesWord(count)}` : "You are at your stop"}${k.stop >= n.doc.pages ? ", to the end" : ""}`;
    const next = nextStop(k.stop, n.doc.pages, n.doc.words, n.doc.pace, n.chapters, count);
    setReached({ words: said, page: k.stop, next });
    deps.current.say(`${said}.${next ? ` Next: ${next.label}.` : ""}`);
  };
  const atStop = !!kept && !off && phase === "rest" && (page === kept.stop || seen);
  const since = useRef(0);
  useEffect(() => { since.current = atStop ? Date.now() : 0; }, [atStop, kept?.id, kept?.stop]);
  const passed = !!kept && phase === "rest" && !off && page > kept.stop && kept.far > kept.stop;
  useEffect(() => {
    if (passed) { arrive(); return; }
    if (!atStop || !seen || !awake || !kept) return;
    const t = setTimeout(arrive, waitAtStop(words ? wordsIn(words, kept.stop, kept.stop) : null, pace, Date.now() - since.current));
    return () => clearTimeout(t);
  }, [passed, atStop, seen, awake, kept?.id, kept?.stop, words]);
  // It is a moment: reading on, or back, ends it.
  useEffect(() => { if (reached && Math.abs(page - reached.page) > 2) setReached(null); }, [page]);
  const goOn = () => {
    const next = reached?.next;
    if (!next) return;
    setReached(null);
    put({ id: sittingId(), path: s.path, title: cut(title, 200), from: next.from, stop: next.stop, at: Date.now(), far: Math.max(next.from - 1, Math.min(page, next.stop)) });
    p.say(`${stopLine(doc, next.from, next.stop)}.`);
    p.refocus();
  };

  // ---- what the App shows of it --------------------------------------------------------------------------------------
  const lineAt = off || !loaded ? 0 : kept?.stop ?? reached?.page ?? 0, tied = !kept && !!reached;
  const stop = useMemo<SittingApi["stop"]>(() => (lineAt ? { page: lineAt, line: <StopLine key="sit-stop" done={tied} onSeen={onSeen} /> } : null), [lineAt, tied]);
  const run = useRef(() => {});
  run.current = () => {
    if (ahead !== null) { setDraft(ahead); setPhase("ask"); } else pull(firstStop(ruler, words, pace, chapters));
    // The menu it was chosen from is gone by then.
    requestAnimationFrame(() => ribbon.current?.focus({ preventScroll: true }));
  };
  const rowLabel = covered ? "" : ahead !== null ? `Your stop, p. ${label(ahead)}…` : canHang ? "Read to here…" : "";
  const row = useMemo(() => (rowLabel ? { label: rowLabel, run: () => run.current() } : null), [rowLabel]);
  const slower = words ? WORDS_PER_MINUTE / pace : 1;
  useEffect(() => { onApi({ row, stop, slower }); }, [row, stop, slower, onApi]);
  useEffect(() => () => onApi(null), [onApi]);

  if (covered || (!kept && !canHang && !reached)) return null;

  // ---- drawing -------------------------------------------------------------------------------------------------------
  const share = kept && words ? wordsIn(words, Math.max(page, kept.from), kept.stop) / Math.max(1, wordsIn(words, kept.from, kept.stop)) : kept ? (kept.stop - Math.max(page, kept.from) + 1) / (kept.stop - kept.from + 1) : 0;
  const end = open ? TOP + placeOn(ruler, draft) * room : reached ? 0 : kept ? hungLength(share, box.height) : PEEK;
  const planned = event ? whenWords(event.start, Date.now()) : "";
  // Until the first page is turned, what the ribbon has to say is when.
  const waiting = !!event && !!kept && event.start > Date.now() && kept.far <= kept.from;
  const sewn = open || reached || !kept ? "" : waiting ? planned : known ? toGo(doc, Math.max(page, kept.from), kept.stop) : `p. ${label(kept.stop)}`;
  const atRest = kept ? [`Your stop: p. ${label(kept.stop)}`, known && page <= kept.stop ? toGo(doc, Math.max(page, kept.from), kept.stop) : "", planned].filter(Boolean).join(", ") : "Read to here: choose where to stop";
  const spoken = draft === null ? "No ribbon" : stopLine(doc, page, draft);
  const said = open && draft !== null ? stopMinutes(doc, page, draft) : null;
  const slider = open ? { role: "slider" as const, "aria-label": "Read to here", "aria-orientation": "vertical" as const, "aria-valuemin": ruler.from - 1, "aria-valuemax": ruler.last, "aria-valuenow": draft ?? ruler.from - 1, "aria-valuetext": spoken }
    : { role: "button" as const, "aria-label": atRest };

  return (
    <div ref={self} class="sit" data-phase={open ? phase : "rest"} data-held={dragging ? "" : undefined} data-hung={kept ? "" : undefined} data-mini-region="read-to-here" data-mini-region-label="Read to here"
      style={{ "--sit-right": `${box.right}px`, "--sit-end": `${end}px` }}>
      {open && <RulerView ruler={ruler} room={room} chapters={chapters} end={end - TOP} bare={phase !== "pull"} onTake={(e) => take(e, "ruler")} />}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: its role is a slider's while it is pulled and a button's at rest */}
      <div ref={ribbon} class="sit-ribbon" tabIndex={reached ? -1 : 0} {...slider} title={open ? undefined : atRest} style={{ "--sit-end": `${end}px` }}
        onPointerDown={(e) => take(e, "ribbon")} onKeyDown={onKey} onClick={() => { if (!swallow.current) press(); }}>
        <span class="sit-silk" aria-hidden="true"><span class="sit-sewn">{sewn}</span></span>
        <span class="sit-grip" aria-hidden="true" />
      </div>
      {open && (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset groups form fields; this is a line of words and what to do with it
        <div class="sit-card" role="group" tabIndex={-1} aria-label="Your stop" aria-busy={busy}>
          <p class="sit-amount" aria-hidden="true">{draft === null ? <b>No ribbon</b> : said === null ? <><b>{draft - page + 1}</b> {draft === page ? "page" : "pages"}</> : said < 0.5 ? <>Under <b>1</b> min</> : <><span>about</span> <Amount minutes={said} /></>}</p>
          <p class="sit-where" aria-hidden="true">{draft === null ? (kept ? "Let go here to take it off." : "Let go here to leave it.") : said === null ? stopWords(doc, page, draft).replace(/ · [^·]*$/, "") : stopWords(doc, page, draft)}</p>
          {phase === "pull" && !dragging && draft !== null && <Button size="sm" kind="primary" onClick={() => hang(draft, true)}>Stop here</Button>}
          {phase === "ask" && <>
            {event && <p class="sit-planned"><Icon name="cal" size={12} /><span>{planned}, on your Schedule</span>
              {event.version !== undefined && <Button size="sm" kind="ghost" disabled={busy} title="Take it off your Schedule" onClick={() => void undo()}>Undo</Button>}</p>}
            <div class="sit-do">
              <Button size="sm" kind="primary" onClick={startNow}>Start now</Button>
              {!event && minutes !== null && !!home && canPlan(here) && <Button size="sm" disabled={busy} onClick={() => { setNote(""); toCard.current = true; setPhase("times"); }}>Plan a time</Button>}
            </div>
            {minutes !== null && !!home && here.has(FOCUS_START) && <p class="sit-fine">Start now also starts a {focusMinutes(minutes)} min Focus block: {named}</p>}
          </>}
          {phase === "times" && minutes !== null && <Times key={planMinutes(minutes)} minutes={minutes} named={named} busy={busy} onPick={(t) => void plan(t)} />}
          {phase !== "pull" && <p class="sit-note" role="status">{busy && !note ? "Asking your Schedule…" : note}</p>}
        </div>
      )}
      {reached && !open && (
        // biome-ignore lint/a11y/useSemanticElements: as above
        <div class="sit-card sit-reached" role="group" aria-label="You reached your stop">
          <Bow />
          <p class="sit-where">{reached.words}</p>
          {reached.next && <Button size="sm" kind="ghost" onClick={goOn}>Next: {reached.next.label}</Button>}
          <button type="button" class="tool plain" aria-label="Close" title="Close" onClick={() => { setReached(null); p.refocus(); }}><Icon name="x" size={12} /></button>
        </div>
      )}
    </div>
  );
}

/** The one big number, with its unit small beside it. */
function Amount({ minutes }: { minutes: number }): JSX.Element {
  return <>{minutesWord(minutes).split(" ").map((w, i) => <Fragment key={i}>{i > 0 && " "}{/^\d/.test(w) ? <b>{w}</b> : w}</Fragment>)}</>;
}

/** The reading ahead as a ruler: a tick a page, longer round the ribbon's end, and the names of the chapters that begin, which lean out
 *  of its way. For the eyes and the pointer; the slider says the same in words. */
function RulerView({ ruler, room, chapters, end, bare, onTake }: { ruler: Ruler; room: number; chapters: Doc["chapters"]; end: number; bare: boolean; onTake(e: PointerEvent): void }) {
  const ticks = useMemo(() => ticksOf(ruler, room), [ruler, room]);
  const names = namesOf(ruler, room, chapters, end), WIDE = 30;
  const path = ticks.map((t) => `M${WIDE} ${t.y.toFixed(1)}h${(-5 - 9 * swell(t.y - end, 26)).toFixed(1)}`).join("");
  return (
    <div class="sit-ruler" aria-hidden="true" style={{ top: `${TOP}px`, height: `${room}px` }} onPointerDown={onTake}>
      {/* biome-ignore lint/a11y/noSvgWithoutTitle: hidden with the whole ruler; the slider says it in words */}
      <svg class="sit-ticks" width={WIDE} height={room} viewBox={`0 0 ${WIDE} ${room}`}>
        <path d={path} />
        {names.map((n) => <path key={n.y} class="sit-begins" d={`M${WIDE} ${n.y.toFixed(1)}h${(-12 - 6 * swell(n.y - end, 40)).toFixed(1)}`} />)}
      </svg>
      {!bare && names.map((n) => <span key={n.y} class="sit-name" style={{ top: `${n.y}px`, transform: `translate(${(-16 * swell(n.y - end, 60)).toFixed(1)}px, -50%)` }}>{n.title}</span>)}
    </div>
  );
}

/** The next open times on the person's Schedule. One press sets one aside. */
function Times({ minutes, named, busy, onPick }: { minutes: number; named: string; busy: boolean; onPick(slot: Slot): void }) {
  const [times, setTimes] = useState<Slot[] | null>();
  const [attempt, setAttempt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    setTimes(undefined);
    void read(OPEN_TIME, openInput(minutes)).then((out) => {
      if (!live) return;
      setTimes(out === null ? null : readTimes(out, Date.now()));
    });
    return () => { live = false; };
  }, [attempt]);
  // The button that was pressed went with its row, and the slip holds the keyboard: it goes on to the first time.
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (times !== undefined && document.hasFocus() && (!at || at === document.body || at.classList.contains("sit-card"))) list.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [times]);
  if (times === undefined) return <p class="sit-fine" role="status">Looking for open times on your Schedule…</p>;
  return (
    <div ref={list} class="sit-times">
      {times === null ? <><p class="sit-fine" role="status">Schedule did not answer.</p><Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></>
        : !times.length ? <p class="sit-fine" role="status">No time this long is open in the next four weeks.</p>
        : <>
          <div class="sit-do">{times.map((t) => <Button key={t.stamp} size="sm" disabled={busy} onClick={() => onPick(t)}>{whenWords(t.start, Date.now())}</Button>)}</div>
          <p class="sit-fine">{planMinutes(minutes)} min on your Schedule: {named}. Only you see it.</p>
        </>}
    </div>
  );
}
