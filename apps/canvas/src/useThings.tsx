// The cards of other apps' things on the open board (things.ts), Labs `labsThings`, off by default: when they are read, what is known
// of each (kept here in memory and nowhere else), the quiet buttons under one selected card (ThingWays.tsx), the commands and the picker
// that adds more (ThingPicker.tsx), and the other ways one comes in: a row of Mini's sidebar, a copied link to an item, an app's own
// hand-off (thingsIn.ts). What is inside the large ones is read by useInsides.ts. With the switch off no other app is asked anything;
// cards already on a board show their stored title and still open.
//
// They are read when the board opens, when there is a card not read yet, when the person comes back to this view and once a minute
// while it is in sight. Nothing is read while nobody can see it, or while there is no card. A record of an app the team made is read again
// as soon as Mini says that somebody changed it.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type Kv } from "@mini/sdk";
import type { CollabScope, Context } from "@mini/types";
import { PERSONAL_ACCOUNT_ID } from "@mini/types/workspace";
import type { PagesAnswer, RowsInto, TakenRow } from "@mini/types/pageDrop";
import type { ContextRow } from "./BoardContextMenu";
import { contextNow, LIST_MAX, LIST_TASKS, offered, onScreen, openTask, taskPlace } from "./boardTasks";
import type { CopiedShapes } from "./boardClipboard";
import { between } from "./fractional";
import { appProblem } from "./handoff";
import { commands, needsEditable, type CommandContext } from "./commands";
import { cardMeasureFor } from "./cards";
import { isLocked } from "./layerFlags";
import { isBox, type BoxShape, type Doc, type DocOp, type Rect, type Shape, type ShapeId } from "./model";
import type { Palette } from "./render";
import { sizeFor, type ThingsNow } from "./thingDraw";
import { largeEnough } from "./thingInside";
import { ThingPicker } from "./ThingPicker";
import { readThings } from "./thingReads";
import { addedWords, linkedThings, rowsWanted, rowThings, settleThings } from "./thingsIn";
import {
  cardGrid, isLive, keptOn, nextPlace, nextState, openThing, opensIn, placeTaken, SHARED_WHY, sharedPlace, startSize, THING_CARD, thingCards, thingIcon, thingKey, thingName, thingOf, thingWords, whereFrom,
  type CardGrid, type ItemThing, type Offered, type RecordThing, type Thing, type ThingPlace, type ThingState,
} from "./things";
import { ThingWays, type Way } from "./ThingWays";
import type { Pt } from "./transform";
import { canShowMore, useInsides } from "./useInsides";
import { recordNames } from "./recordMove";
import { standsAt, useTaskMoves, type TaskMovesNow } from "./useTaskMoves";
import { anyGoing } from "./workCards";
import { useWorkCards } from "./useWorkCards";

/** The Canvas app's own Labs switch (manifest setting `labsThings`): only an explicit `true` turns it on. */
export const thingsLab = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsThings === true;

/** Coming back to the board twice in this time reads once. */
const AGAIN_MS = 3000;
const CANVAS = "dev.mini.canvas";
/** How long the Board has to say what a task is called: the drop is waiting for an answer (CONTRACT § 5, "Pages dropped on a view"). */
const ASK_MS = 5000;
const NOT_ADDED = "That could not be added to this board.";
const EACH_MS = 60_000;
/** A teammate typing in a record writes it again and again: it is read once they rest this long. */
const HEARD_MS = 300;
/** The Agent's own cards, while any of its work is going. */
const WORK_MS = 4000;

export interface ThingsHost {
  /** Whose board is open; none while there is none. */
  scope: CollabScope | undefined;
  /** Which of its boards, by its room; null for the place's own. */
  board?: string | null;
  doc: Doc;
  selection: readonly ShapeId[];
  readOnly: boolean;
  /** The board's furniture is off: presenting, an earlier version is up, or words are being typed. */
  hidden: boolean;
  layer: RefObject<HTMLDivElement>;
  place: () => void;
  /** What the draw loop reads (useDrawLoop.ts); set here before it paints. */
  now: { current: ThingsNow | null };
  invalidate: () => void;
  /** What the view shows of the board; null while it has no size. */
  view: () => Rect | null;
  /** The shapes that may be in this part of the board, with their boxes. */
  near: (r: Rect) => Iterable<{ shape: Shape | undefined; box: Rect | undefined }>;
  /** Moves the board, if it must, so that this part of it is in sight. */
  reveal: (r: Rect) => void;
  zoom: number;
  /** The board's colours and type now; null while it is not drawn. */
  palette: () => Palette | null;
  /** Writes these as one step of Undo. False when nothing was written. */
  commit: (ops: DocOp[]) => boolean;
  /** The keyboard back on the board. */
  focus: () => void;
  /** Puts these down with their middle at `at`, as one step of Undo. False when they could not be. */
  put: (made: CopiedShapes, at: Pt, words: string) => boolean;
  /** What one of the team's boards is called, by the key a link to it has; undefined when that is not known here. */
  boardName?: (key: string) => string | undefined;
  say: (text: string, ok: boolean) => void;
  /** The words of a shape, and of what a frame holds, for a card an arrow leads to. */
  wordsOf: (id: ShapeId) => string;
  kv: Kv | undefined;
}

export interface Things {
  has(id: ShapeId): boolean;
  /** What the card is called, with how its thing is now; null for a shape that is none. */
  name(id: ShapeId): string | null;
  /** Opens the thing in its app. False for a shape that is no such card, so the press does what it would. */
  open(id: ShapeId): boolean;
  /** "Open in Board" for the one selected card, for the menus. */
  row: ContextRow | null;
  /** What else can be done with that card, for the menus: "Move to…" and its columns, "Show more". */
  rows: readonly ContextRow[];
  /** Opens the picker; null when nothing can be added here. */
  add: (() => void) | null;
  /** Which rows of Mini's sidebar this board takes; null for none. */
  rowsInto: RowsInto | null;
  /** Puts these rows down with their middle at `at`, or in a free place in sight without one. Says why when it could not. */
  takeRows(rows: readonly TakenRow[], at: Pt | null): Promise<PagesAnswer>;
  /** Puts down what a pasted text links to, as cards. False for any other text, which is then pasted as before. */
  paste(text: string, at: Pt): boolean;
  /** A thing another app sent, as it goes on this board as a card; null when it does not. */
  sent(t: Thing): Thing | null;
  /** The buttons under the one selected card, and the picker while it is open. */
  node: ComponentChildren;
  picker: ComponentChildren;
  /** After a task was moved from its card, with Undo. */
  notice: TaskMovesNow["notice"];
}

const NONE: ReadonlyMap<string, ThingState> = new Map();
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
interface Known { at: string; states: ReadonlyMap<string, ThingState>; offered: Offered }

export function useThings(host: ThingsHost): Things {
  const live = useRef(host);
  live.current = host;
  const [on, setOn] = useState(() => { try { return thingsLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setOn(thingsLab(s))), []);

  const shared = sharedPlace(host.scope), ctx = contextNow(), board = taskPlace(host.scope);
  const here: ThingPlace | null = !host.scope ? null : shared ?? (ctx?.workspace ? { workspace: ctx.workspace, ...(ctx.project ? { project: ctx.project } : {}) } : null);
  const at = JSON.stringify([here, board ?? null]), isShared = shared !== null;
  const cards = useMemo(() => new Map([...host.doc].flatMap(([id, s]) => { const t = thingOf(s, isShared); return t ? [[id, t] as const] : []; })), [host.doc, isShared]);
  const want = useMemo(() => new Map([...cards.values()].filter(isLive).map((t) => [thingKey(t), t])), [cards]);

  const [known, setKnown] = useState<Known>({ at: "", states: NONE, offered: null });
  const read = on && known.at === at ? known.states : NONE, acts = known.at === at ? known.offered : null;
  const now = useRef({ on, at, here, board, want });
  now.current = { on, at, here, board, want };
  const lookAgain = useRef(() => {});
  const self = useMemo(() => {
    let alive = true, busy = false, again = false, read = 0, last: { at: string; asked: Set<string> } | null = null;
    /** When a task was last moved from here: an answer that was on its way by then is older than that. */
    const changed = new Map<string, number>();
    /** The records that somebody changed since they were read. */
    const stale = new Set<string>();
    /** Lays what was found over what is known. */
    const take = (at: string, found: ReadonlyMap<string, ThingState>, actions: Offered, since: number) => setKnown((was) => {
      const old = was.at === at ? was.states : NONE, next = new Map(old);
      for (const [k, s] of found) { const then = nextState(old.get(k), s); if ((changed.get(k) ?? 0) <= since && !same(old.get(k), then)) next.set(k, then); }
      const other = next.size !== old.size || [...next].some(([k, s]) => old.get(k) !== s);
      return other || was.at !== at || !same([...(was.offered ?? [])], [...(actions ?? [])]) ? { at, states: other ? next : old, offered: actions ?? (was.at === at ? was.offered : null) } : was;
    });
    /** Asks about this one alone, after it was moved. What cannot be read now leaves what is known. */
    const one = async (t: Thing): Promise<void> => {
      const { at, here, board } = now.current, since = Date.now();
      if (!here) return;
      const actions = await offered(), found = await readThings([t], { here, board, offered: actions, now: since });
      if (alive && now.current.at === at && found.get(thingKey(t))?.is === "known") take(at, found, actions, since);
    };
    const keep = (k: string, s: ThingState) => { changed.set(k, Date.now()); setKnown((was) => ({ ...was, states: new Map(was.states).set(k, s) })); };
    const load = async (why: "new" | "back" | "minute" | "work" | "changed"): Promise<void> => {
      const { on, at, here, board, want } = now.current;
      if (!alive || !on || !here || !want.size || !onScreen()) return;
      const asked = last?.at === at ? last.asked : new Set<string>(), fresh = [...want.keys()].filter((k) => !asked.has(k));
      const due = [...stale].filter((k) => want.has(k));
      if (why === "changed" && !due.length) return;
      if (!fresh.length && (why === "new" || (why === "back" && Date.now() - read < AGAIN_MS))) return;
      if (busy) { if (why === "new") again = true; return; }
      busy = true;
      // A card just put down is asked about by itself; everything else waits for its minute.
      const keys = why === "new" ? fresh : why === "changed" ? due : why === "work" ? [...want].flatMap(([k, t]) => (t.kind === "work" || t.kind === "setup" ? [k] : [])) : [...want.keys()];
      for (const k of keys) stale.delete(k);
      if (why === "back" || why === "minute" || !asked.size) read = Date.now();
      last = { at, asked: new Set([...asked, ...keys]) };
      const since = Date.now(), actions = await offered();
      const found = await readThings(keys.flatMap((k) => want.get(k) ?? []), { here, board, offered: actions, now: Date.now() });
      busy = false;
      if (!alive) return;
      if (now.current.at === at) take(at, found, actions, since);
      if (why !== "new") lookAgain.current();
      if (again) { again = false; void load("new"); } else if (stale.size) void load("changed");
    };
    /** Somebody changed records of this app, these or any of them; without an app, records of any. */
    const heard = ({ app, keys }: { app?: string; keys?: readonly string[] }) => { for (const [k, t] of now.current.want) if (t.kind === "record" && (!app || (t.app === app && (!keys || keys.includes(t.key))))) stale.add(k); };
    return { load, one, keep, heard, start: () => { alive = true; }, stop: () => { alive = false; }, forget: () => { last = null; } };
  }, []);
  useEffect(() => { self.start(); return self.stop; }, [self]);
  // Switched off, what was read is dropped; switched on again, it is asked afresh.
  useEffect(() => { if (!on) { self.forget(); setKnown((k) => (k.at ? { at: "", states: NONE, offered: null } : k)); } }, [self, on]);
  const keys = [...want.keys()].sort().join("\n");
  useEffect(() => { void self.load("new"); }, [self, on, at, keys]);
  useEffect(() => {
    if (!on) return;
    const back = () => { void self.load("back").then(() => self.load("changed")); };
    let first = true, off = () => {}, stop = () => {};
    try {
      off = (mini as Partial<typeof mini>).onActive?.((active) => { if (active && !first) back(); first = false; }) ?? off;
      stop = (mini as Partial<typeof mini>).activeInterval?.(() => { void self.load("minute"); }, EACH_MS, { resume: "never" }) ?? stop;
    } catch { /* not hosted yet */ }
    window.addEventListener("focus", back);
    return () => { off(); stop(); window.removeEventListener("focus", back); };
  }, [self, on]);

  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | undefined, stop: (() => void) | undefined;
    try { stop = (mini.shared as Partial<typeof mini.shared> | undefined)?.onRecords?.((c) => { self.heard(c); clearTimeout(timer); timer = setTimeout(() => { void self.load("changed"); }, HEARD_MS); }); } catch { /* not hosted yet */ }
    return () => { clearTimeout(timer); stop?.(); };
  }, [self, on]);

  const working = useMemo(() => anyGoing(read.values()), [read]);
  useEffect(() => {
    if (!on || !working) return;
    try { return (mini as Partial<typeof mini>).activeInterval?.(() => { void self.load("work"); }, WORK_MS, { resume: "always" }); } catch { return; /* not hosted yet */ }
  }, [self, on, working]);

  const moves = useTaskMoves({
    at, board, state: (k) => read.get(k), keep: self.keep, again: self.one, open: (t) => show(t), say: (text, ok) => live.current.say(text, ok), focus: () => live.current.focus(),
  });
  // A task, or a record's status, on its way stands where it is going.
  const states = useMemo(() => (!moves.going.size ? read : new Map([...read].map(([k, s]) => { const to = moves.going.get(k); return [k, to && s.is === "known" ? standsAt(s, to) : s] as const; }))), [read, moves.going]);
  const sight = on && cards.size ? host.view() : null;
  const { inside, get: getInside, again: lookInside } = useInsides({
    at: on && here ? at : "", cards: useMemo(() => [...cards].map(([id, thing]) => ({ shape: host.doc.get(id) as Shape, thing })), [cards]), states, offered: acts, read: () => (now.current.here ? { board: now.current.board } : null),
    view: sight ? `${Math.round(sight.x)},${Math.round(sight.y)},${Math.round(sight.w)},${Math.round(sight.h)},${host.zoom}` : "",
    seen: () => { const { view, near, zoom } = live.current, r = onScreen() ? view() : null; return r && { shapes: new Set([...near(r)].flatMap((s) => s.shape ?? [])), zoom }; },
  });
  lookAgain.current = lookInside;
  host.now.current = { shared: isShared, states, offered: acts, inside };
  // A board without such a card is not painted again for what is known of them.
  useLayoutEffect(() => { if (cards.size) live.current.invalidate(); }, [states, isShared, acts, inside]);

  const stateOf = (t: Thing): ThingState | undefined => states.get(thingKey(t));
  /** A card of another workspace or project, whose thing was not found here: the same id would open something else, or nothing. A shared item's app opens it in its own project. */
  const elsewhere = (t: Thing): boolean => !!here && !(t.kind === "item" && t.shared && whereFrom(t, here) === "project") && whereFrom(t, here) !== "here" && (whereFrom(t, here) === "workspace" || stateOf(t)?.is !== "known");
  /** Its app is off or not installed, so there is nothing to open it in. */
  const off = (t: Thing): boolean => { const s = stateOf(t); return s?.is === "unread" && s.off === true; };
  /** A team's shared item, by its key: its app gets that and nothing else (CONTRACT § 5, "Shared items"). */
  const openShared = (t: ItemThing | RecordThing, away: boolean) => {
    const at = contextNow() as Context | null;
    try { mini.shared.openItem({ app: t.app, key: t.kind === "record" ? t.key : t.id, ...(away && at && t.place ? { context: { account: at.account, ...(at.org ? { org: at.org } : {}), workspace: at.workspace, ...(t.place.project ? { project: t.place.project } : {}) } as Context } : {}) }); }
    catch { live.current.say(`${thingWords(t).appName} could not be opened.`, false); }
  };
  const startBy = useRef<(t: Extract<Thing, { kind: "setup" }>) => void>(() => {});
  const show = (t: Thing) => {
    const { say } = live.current, state = stateOf(t), { word, app, appName } = thingWords(t);
    // Mini goes to the workspace or project it is in and opens it there, or says that it can't.
    if (t.place && elsewhere(t)) {
      const context = { ...t.place } as Context;
      try { if (t.kind === "item" && t.shared) mini.shared.openItem({ app, key: t.id, context }); else mini.ui.openView({ ...openThing(t, acts), context }); } catch { say(`${appName} could not be opened.`, false); }
      return;
    }
    if (off(t)) { say(`${appName} is off or not installed, so this ${word.toLowerCase()} can't be opened.`, false); return; }
    // A setup has no page of its own: opening it is starting work by it.
    if (t.kind === "setup" && state?.is === "known") { startBy.current(t); return; }
    if (t.kind === "item" && t.shared) { openShared(t, !!here && whereFrom(t, here) === "project"); return; }
    // What is gone cannot be opened: its app is, where it may be in a bin or under another name.
    if (state?.is === "gone") { try { mini.ui.openView({ app, view: "main", params: {} }); } catch { say(`${appName} could not be opened.`, false); } return; }
    if (t.kind === "record") { openShared(t, false); return; }
    if (t.kind === "task") { const why = openTask(board, t.id); if (why) say(why, false); return; }
    const is = t.kind === "event" && state?.is === "known" && state.day ? { ...t, day: state.day } : t;
    const go = (known: Offered) => {
      const target = openThing(is, known);
      if (is.kind === "item" && typeof mini.request === "function") {
        void appProblem({ id: target.app, name: appName }, mini).then((why) => {
          if (why) { say(why, false); return; }
          try { mini.ui.openView(target); } catch { say(`${appName} could not be opened.`, false); }
        });
        return;
      }
      try { mini.ui.openView(target); } catch { say(`${opensIn(is, known) ?? "That file"} could not be opened.`, false); }
    };
    // Which app a file opens in depends on what is installed: asked on the press when it is not known yet.
    if (t.kind === "file" && !acts) void offered().then(go); else go(acts);
  };
  const open = (id: ShapeId): boolean => { const t = thingOf(live.current.doc.get(id), isShared); if (t) show(t); return !!t; };

  const only = host.selection.length === 1 ? host.selection[0] : undefined, picked = only === undefined ? undefined : cards.get(only);
  /** Cards beside this one, clear of what is there: to its right, in two columns. */
  const beside = (id: ShapeId, things: readonly Thing[], words: string): boolean => {
    const { near, put, reveal } = live.current, r = [...near({ x: -1e7, y: -1e7, w: 2e7, h: 2e7 })].find((s) => s.shape === live.current.doc.get(id))?.box, made = thingCards(things, 2), columns = Math.min(2, things.length);
    if (!r || !things.length) return false;
    const gap = THING_CARD.apart, w = columns * (THING_CARD.w + gap) - gap, h = Math.max(...[...made.doc.values()].map((s) => (isBox(s) ? s.y + s.h : 0)));
    const free = (x: number, y: number) => !placeTaken({ x, y, w, h }, near({ x: x - gap, y: y - gap, w: w + gap * 2, h: h + gap * 2 }));
    let x = r.x + r.w + gap;
    for (let i = 0; i < 200 && !free(x, r.y); i++) x += THING_CARD.w / 2;
    if (!put(made, { x: x + w / 2, y: r.y + h / 2 }, words)) return false;
    reveal({ x, y: r.y, w, h: h + gap });
    return true;
  };
  const agent = useWorkCards({
    doc: host.doc, picked: on && only !== undefined && picked && (picked.kind === "work" || picked.kind === "setup") && !elsewhere(picked) ? { id: only, thing: picked } : null, state: stateOf, again: () => { void self.load("work"); },
    readOnly: host.readOnly, open: (t) => show(t), beside, wordsOf: host.wordsOf, kv: host.kv, say: (text, ok) => live.current.say(text, ok), focus: () => live.current.focus(),
  });
  startBy.current = (t) => agent.start(t, only ?? null);
  const into = picked ? opensIn(picked, acts) : null;
  // Which app reads a table or a PDF here is not known until Mini was asked, and then the button does not name one.
  const label = !picked || off(picked) || (picked.kind === "setup" && stateOf(picked)?.is === "known") ? null : stateOf(picked)?.is === "gone" ? `Open ${thingWords(picked).appName}` : into ? `Open in ${into}` : "Open";
  const icon = picked ? thingIcon(picked) : "";

  // How much of it the card shows: a good size for what it holds, or the usual one again, each one step of Undo.
  const shape = only === undefined ? undefined : host.doc.get(only), sizing = useRef(false), grew = useRef(new Map<ShapeId, { from: Pt; to: Pt }>());
  const large = (t: Thing, s: Shape | undefined): boolean => isBox(s) && largeEnough(s) && (s.w > startSize(t).w || s.h > startSize(t).h);
  const canSize = !!picked && on && !host.readOnly && isBox(shape) && !isLocked(shape) && !elsewhere(picked) && canShowMore(picked, stateOf(picked), acts);
  const resize = async (id: ShapeId): Promise<void> => {
    const { doc, commit, palette, reveal, near, say } = live.current, was = doc.get(id), t = thingOf(was, isShared), state = t ? stateOf(t) : undefined;
    if (sizing.current || !t || !isBox(was) || state?.is !== "known") return;
    if (large(t, was)) {
      // One that grew across or up, and was not moved since, goes back to where it was.
      const g = grew.current.get(id), back = g && g.to.x === was.x && g.to.y === was.y ? g.from : null;
      if (commit([{ op: "update", id, patch: { ...startSize(t), ...back } }])) grew.current.delete(id);
      return;
    }
    sizing.current = true;
    try {
      const inside = await getInside(t, state), pal = palette(), s = live.current.doc.get(id);
      // The card changed or went while its app was asked: what was pressed was about another one.
      if (!pal || s !== was || live.current.readOnly) return;
      if (inside.is === "none") { say(`${inside.why ?? "There is nothing more to show"}.`, false); return; }
      const size = sizeFor(t, state, inside, pal, cardMeasureFor(pal.font)), { at, over } = growAt(was, size, near), r = { x: at.x, y: at.y, ...size };
      if (commit([{ op: "update", id, patch: { ...r, ...(over ? { parent: { id: was.parent.id, pos: frontOf(live.current.doc, was) } } : {}) } }])) {
        grew.current.set(id, { from: { x: was.x, y: was.y }, to: at });
        // With the buttons under it, and not against the edge of the view.
        const by = THING_CARD.apart / 2;
        if (was.parent.id === "root") reveal({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by + THING_CARD.apart });
      }
    } catch { say(`${thingWords(t).appName} can't be read now. Try again in a moment.`, false); }
    finally { sizing.current = false; }
  };
  const sizeLabel = !canSize || !picked ? null : large(picked, shape) ? "Show less" : "Show more";

  // Where its task stands, and the columns it could: whoever may change this board, the Board says who may move it. So with a record's status.
  const stood = picked ? stateOf(picked) : undefined, record = picked?.kind === "record", stands = (picked?.kind === "task" || record) && on && stood?.is === "known" && !elsewhere(picked) ? stood.moves : undefined;
  const columns: ContextRow[] = !stands || (picked?.kind !== "task" && picked?.kind !== "record") ? [] : stands.columns.map((c) => ({ label: c.name, before: record ? "Change to" : "Move to", now: c.id === stands.at, ...(c.there && c.id !== stands.at ? { sub: "on the Board" } : {}), run: () => { moves.move(picked, c); } }));
  const column = stands && (stands.columns.find((c) => c.id === stands.at)?.name ?? (record ? (stood?.is === "known" && stood.state) || "Set status" : undefined));

  // The picker. What is added goes left to right in rows, in places nothing is in yet (things.ts `nextPlace`).
  const [adding, setAdding] = useState(false);
  const canAdd = on && !host.readOnly && !host.hidden && !!here;
  const row = useRef<{ grid: CardGrid; n: number } | null>(null);
  const start = () => { row.current = null; setAdding(true); };
  useEffect(() => { if (!canAdd) setAdding(false); }, [canAdd]);
  const put = (given: Thing): boolean => {
    const t = keptOn(given, shared), { view, near, put, reveal } = live.current, seen = view(), { grid, n } = row.current ?? { grid: cardGrid(seen ?? { x: 0, y: 0, ...THING_CARD }), n: 0 };
    const place = nextPlace(grid, n, (r) => { const gap = THING_CARD.apart; return placeTaken(r, near({ x: r.x - gap, y: r.y - gap, w: r.w + gap * 2, h: r.h + gap * 2 })); }, startSize(t)), { at } = place;
    if (!put(thingCards([t]), { x: at.x + at.w / 2, y: at.y + at.h / 2 }, addedWords([t]))) return false;
    row.current = { grid, n: place.n + 1 };
    // With the button that will be under it.
    reveal({ ...at, h: at.h + THING_CARD.apart });
    return true;
  };

  // The other ways in (thingsIn.ts). The board that was open when it was let go is the one it goes on.
  const boardNow = useRef(at);
  boardNow.current = on && !host.readOnly && !host.hidden ? `${at}|${host.scope?.key ?? ""}|${host.board ?? ""}` : "";
  const settled = (things: readonly Thing[]) => settleThings(things, {
    shared: isShared, team: ctx?.account !== undefined && ctx.account !== PERSONAL_ACCOUNT_ID,
    names: recordNames,
    ask: () => mini.call<unknown>(LIST_TASKS, { limit: LIST_MAX }, { ...(board ? { context: { ...board } } : {}), timeoutMs: ASK_MS }),
  });
  const putAll = async (things: readonly Thing[], to: Pt | null): Promise<PagesAnswer> => {
    const was = boardNow.current, got = await settled(things);
    if (!was || boardNow.current !== was) return { ok: false, reason: "The board changed, so nothing was added. Try again." };
    if ("why" in got) return { ok: false, reason: got.why };
    const kept = got.things.map((t) => keptOn(t, shared)), [only, more] = kept, view = live.current.view();
    if (only && !more && !to) { row.current = null; return put(only) ? { ok: true } : { ok: false, reason: NOT_ADDED }; }
    const middle = to ?? (view ? { x: view.x + view.w / 2, y: view.y + view.h / 2 } : { x: 0, y: 0 });
    return live.current.put(thingCards(kept, kept.length > 4 ? 3 : 2), middle, addedWords(kept)) ? { ok: true } : { ok: false, reason: NOT_ADDED };
  };
  const takeRows = async (rows: readonly TakenRow[], to: Pt | null): Promise<PagesAnswer> => {
    if (!on || !here) return { ok: false, reason: "Turn on Cards from your other apps in Settings › Advanced › Labs, then add it again." };
    // A pinned board of another place: Canvas would open this place's own in its name.
    const away = rows.some((r) => r.app === CANVAS && !r.id.startsWith("canvas.") && r.id !== host.scope?.key);
    if (away) return { ok: false, reason: "That board is in another project, so it was not added. Open Canvas there to see it." };
    const things = rowThings(rows, here);
    return things.length ? putAll(things, to) : { ok: false, reason: "That can't go on a board as a card." };
  };
  const paste = (text: string, to: Pt): boolean => {
    const things = on && here ? linkedThings(text, { here, shared: isShared, ...(live.current.boardName ? { board: live.current.boardName } : {}) }) : null;
    if (things) void putAll(things, to).then((a) => { if (!a.ok) live.current.say(a.reason, false); });
    return !!things;
  };

  const go = useRef(columns);
  go.current = columns;
  const names = columns.filter((c) => !c.now).map((c) => c.label).join("\n");
  useEffect(() => {
    if (!names) return;
    const undo = names.split("\n").map((name) => commands.register({ id: `thing.move.${name}`, label: `${record ? "Change to" : "Move to"} ${name}`, keywords: ["task", "column", "board", "state", "status", "card"], enabled: (c: CommandContext) => !c.presenting && c.selection.length === 1, run: () => go.current.find((c) => c.label === name)?.run() }));
    return () => { for (const u of undo) u(); };
  }, [names, record]);
  const act = useRef({ open: () => {}, size: () => {}, start });
  act.current = { open: () => { if (only !== undefined) open(only); }, size: () => { if (only !== undefined) void resize(only); }, start };
  useEffect(() => {
    if (!label) return;
    return commands.register({ id: "thing.open", label, keywords: ["card", "task", "note", "event", "file", "go to"], enabled: (c: CommandContext) => !c.presenting && c.selection.length === 1, run: () => act.current.open() });
  }, [label]);
  useEffect(() => {
    if (!sizeLabel) return;
    return commands.register({ id: "thing.size", label: sizeLabel, keywords: ["card", "larger", "bigger", "smaller", "size", "contents", "expand"], enabled: (c: CommandContext) => needsEditable(c) && !c.presenting && c.selection.length === 1, run: () => act.current.size() });
  }, [sizeLabel]);
  useEffect(() => {
    if (!on) return;
    return commands.register({ id: "thing.add", label: "Add from your apps…", keywords: ["task", "note", "event", "file", "board", "notes", "schedule", "files", "record", "card", "insert"], enabled: (c: CommandContext) => !c.presenting && needsEditable(c), run: () => act.current.start() });
  }, [on]);

  /** What its buttons call it: a record's name now, since a project's board keeps it by its app alone. */
  const called = (t: Thing): string => { const s = stateOf(t); return (t.kind === "record" && s?.is === "known" && s.title) || t.title; };
  const ways: Way[] = only === undefined || !picked || (!label && !agent.ways.length) ? [] : [
    ...agent.ways,
    ...(column && picked ? [{ key: "state", label: column, name: record ? `${column}: change the status of ${called(picked)}` : `${column}: move ${picked.title} to another column`, menu: record ? "Change its status" : "Move to another column", rank: 1, choices: columns }] : []),
    ...(label ? [{ key: "open", label, name: `${label}: ${called(picked)}`, icon, rank: agent.ways.length ? 4 : 0, press: () => { open(only); } }] : []),
    ...(sizeLabel ? [{ key: "size", label: sizeLabel, name: `${sizeLabel} of ${picked.title}`, rank: agent.ways.length ? 6 : 2, press: () => { void resize(only); } }] : []),
  ];
  return {
    has: (id) => cards.has(id),
    name: (id) => { const t = cards.get(id); return t ? thingName(t, stateOf(t), 120) : null; },
    open,
    row: only !== undefined && label ? { label, icon, run: () => { open(only); } } : null,
    rows: [...agent.rows, ...(columns.length ? [{ label: record ? "Change status…" : "Move to…", icon: "columns", run: () => {}, choices: columns }] : []), ...(only !== undefined && sizeLabel ? [{ label: sizeLabel, icon: sizeLabel === "Show more" ? "plus" : "minus", run: () => { void resize(only); } }] : [])],
    notice: moves.notice,
    add: canAdd ? start : null,
    rowsInto: on && here ? rowsWanted(isShared) : null,
    takeRows, paste,
    sent: (t) => (on && here && !isShared ? { ...t, place: here } : null),
    node: only !== undefined && picked && ways.length && !host.hidden
      ? <ThingWays shape={only} ways={ways} room={isBox(shape) ? shape.w * host.zoom : 0} layer={host.layer} place={host.place} /> : null,
    picker: agent.node ?? (adding && canAdd && here ? <ThingPicker key={at} at={{ here, board }} shared={isShared} why={SHARED_WHY} add={put} onClose={() => setAdding(false)} /> : null),
  };
}

/**
 * Where a card that grows to this size stands: with its corner where it was, or, when it would lie on something there, growing the other
 * way across or up. `over`: it lies on something wherever it grows, and then it is put in front. In a frame, or turned, it keeps its corner.
 */
export function growAt(was: BoxShape, size: { w: number; h: number }, near: ThingsHost["near"]): { at: Pt; over: boolean } {
  const { x, y } = was, free = (at: Pt): boolean => { const gap = THING_CARD.apart; return !placeTaken({ ...at, ...size }, [...near({ x: at.x - gap, y: at.y - gap, w: size.w + gap * 2, h: size.h + gap * 2 })].filter((s) => s.shape !== was)); };
  if (was.parent.id !== "root" || was.rot) return { at: { x, y }, over: true };
  const left = x + was.w - size.w, up = y + was.h - size.h;
  const at = [{ x, y }, { x: left, y }, { x, y: up }, { x: left, y: up }].find(free);
  return { at: at ?? { x, y }, over: !at };
}
/** The place in front of everything beside this shape. */
function frontOf(doc: Doc, was: BoxShape): string {
  let last: string | null = null;
  for (const s of doc.values()) if (s !== was && s.parent.id === was.parent.id && (last === null || s.parent.pos > last)) last = s.parent.pos;
  return last !== null && last >= was.parent.pos ? between(last, null) : was.parent.pos;
}
