// The cards of other apps' things on the open board (things.ts), Labs `labsThings`, off by default: when they are read, what is known
// of each (kept here in memory and nowhere else), the quiet button under one selected card, the commands and the picker that adds
// more (ThingPicker.tsx), and the other ways one comes in: a row of Mini's sidebar, a copied link to an item, an app's own hand-off
// (thingsIn.ts). With the switch off no other app is asked anything; cards already on a board show their stored title and still open.
//
// They are read when the board opens, when there is a card not read yet, when the person comes back to this view and once a minute
// while it is in sight. Nothing is read while nobody can see it, or while there is no card.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabScope, Context } from "@mini/types";
import { PERSONAL_ACCOUNT_ID } from "@mini/types/workspace";
import type { PagesAnswer, RowsInto, TakenRow } from "@mini/types/pageDrop";
import type { ContextRow } from "./BoardContextMenu";
import { contextNow, LIST_MAX, LIST_TASKS, offered, onScreen, openTask, taskPlace } from "./boardTasks";
import type { CopiedShapes } from "./boardClipboard";
import { commands, needsEditable, type CommandContext } from "./commands";
import type { Doc, Rect, Shape, ShapeId } from "./model";
import type { ThingsNow } from "./thingDraw";
import { ThingPicker } from "./ThingPicker";
import { readThings } from "./thingReads";
import { addedWords, linkedThings, rowsWanted, rowThings, settleThings } from "./thingsIn";
import {
  cardGrid, isLive, nextPlace, nextState, openThing, opensIn, placeTaken, SHARED_WHY, sharedPlace, THING_CARD, thingCards, thingIcon, thingKey, thingName, thingOf, thingWords, whereFrom,
  type CardGrid, type ItemThing, type Offered, type Thing, type ThingPlace, type ThingState,
} from "./things";
import type { Pt } from "./transform";
import "./madeMark.css";

/** The Canvas app's own Labs switch (manifest setting `labsThings`): only an explicit `true` turns it on. */
export const thingsLab = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsThings === true;

/** Coming back to the board twice in this time reads once. */
const AGAIN_MS = 3000;
const CANVAS = "dev.mini.canvas";
/** How long the Board has to say what a task is called: the drop is waiting for an answer (CONTRACT § 5, "Pages dropped on a view"). */
const ASK_MS = 5000;
const NOT_ADDED = "That could not be added to this board.";
const EACH_MS = 60_000;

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
  /** Puts these down with their middle at `at`, as one step of Undo. False when they could not be. */
  put: (made: CopiedShapes, at: Pt, words: string) => boolean;
  /** What one of the team's boards is called, by the key a link to it has; undefined when that is not known here. */
  boardName?: (key: string) => string | undefined;
  say: (text: string, ok: boolean) => void;
}

export interface Things {
  has(id: ShapeId): boolean;
  /** What the card is called, with how its thing is now; null for a shape that is none. */
  name(id: ShapeId): string | null;
  /** Opens the thing in its app. False for a shape that is no such card, so the press does what it would. */
  open(id: ShapeId): boolean;
  /** "Open in Board" for the one selected card, for the menus. */
  row: ContextRow | null;
  /** Opens the picker; null when nothing can be added here. */
  add: (() => void) | null;
  /** Which rows of Mini's sidebar this board takes; null for none. */
  rows: RowsInto | null;
  /** Puts these rows down with their middle at `at`, or in a free place in sight without one. Says why when it could not. */
  takeRows(rows: readonly TakenRow[], at: Pt | null): Promise<PagesAnswer>;
  /** Puts down what a pasted text links to, as cards. False for any other text, which is then pasted as before. */
  paste(text: string, at: Pt): boolean;
  /** A thing another app sent, as it goes on this board as a card; null when it does not. */
  sent(t: Thing): Thing | null;
  /** The button under the one selected card, and the picker while it is open. */
  node: ComponentChildren;
  picker: ComponentChildren;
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
  const states = on && known.at === at ? known.states : NONE, acts = known.at === at ? known.offered : null;
  const now = useRef({ on, at, here, board, want });
  now.current = { on, at, here, board, want };
  const self = useMemo(() => {
    let alive = true, busy = false, again = false, read = 0, last: { at: string; asked: Set<string> } | null = null;
    const load = async (why: "new" | "back" | "minute"): Promise<void> => {
      const { on, at, here, board, want } = now.current;
      if (!alive || !on || !here || !want.size || !onScreen()) return;
      const asked = last?.at === at ? last.asked : new Set<string>(), fresh = [...want.keys()].filter((k) => !asked.has(k));
      if (!fresh.length && (why === "new" || (why === "back" && Date.now() - read < AGAIN_MS))) return;
      if (busy) { if (why === "new") again = true; return; }
      busy = true;
      // A card just put down is asked about by itself; everything else waits for its minute.
      const keys = why === "new" ? fresh : [...want.keys()];
      if (why !== "new" || !asked.size) read = Date.now();
      last = { at, asked: new Set([...asked, ...keys]) };
      const actions = await offered();
      const found = await readThings(keys.flatMap((k) => want.get(k) ?? []), { here, board, offered: actions, now: Date.now() });
      busy = false;
      if (!alive) return;
      if (now.current.at === at) setKnown((was) => {
        const old = was.at === at ? was.states : NONE, next = new Map(old);
        for (const [k, s] of found) { const then = nextState(old.get(k), s); if (!same(old.get(k), then)) next.set(k, then); }
        const changed = next.size !== old.size || [...next].some(([k, s]) => old.get(k) !== s);
        return changed || was.at !== at || !same([...(was.offered ?? [])], [...(actions ?? [])]) ? { at, states: changed ? next : old, offered: actions ?? (was.at === at ? was.offered : null) } : was;
      });
      if (again) { again = false; void load("new"); }
    };
    return { load, start: () => { alive = true; }, stop: () => { alive = false; }, forget: () => { last = null; } };
  }, []);
  useEffect(() => { self.start(); return self.stop; }, [self]);
  // Switched off, what was read is dropped; switched on again, it is asked afresh.
  useEffect(() => { if (!on) { self.forget(); setKnown((k) => (k.at ? { at: "", states: NONE, offered: null } : k)); } }, [self, on]);
  const keys = [...want.keys()].sort().join("\n");
  useEffect(() => { void self.load("new"); }, [self, on, at, keys]);
  useEffect(() => {
    if (!on) return;
    const back = () => { void self.load("back"); };
    let first = true, off = () => {}, stop = () => {};
    try {
      off = (mini as Partial<typeof mini>).onActive?.((active) => { if (active && !first) back(); first = false; }) ?? off;
      stop = (mini as Partial<typeof mini>).activeInterval?.(() => { void self.load("minute"); }, EACH_MS, { resume: "never" }) ?? stop;
    } catch { /* not hosted yet */ }
    window.addEventListener("focus", back);
    return () => { off(); stop(); window.removeEventListener("focus", back); };
  }, [self, on]);

  host.now.current = { shared: isShared, states, offered: acts };
  // A board without such a card is not painted again for what is known of them.
  useLayoutEffect(() => { if (cards.size) live.current.invalidate(); }, [states, isShared, acts]);

  const stateOf = (t: Thing): ThingState | undefined => states.get(thingKey(t));
  /** A card of another workspace or project, whose thing was not found here: the same id would open something else, or nothing. A shared item's app opens it in its own project. */
  const elsewhere = (t: Thing): boolean => !!here && !(t.kind === "item" && t.shared && whereFrom(t, here) === "project") && whereFrom(t, here) !== "here" && (whereFrom(t, here) === "workspace" || stateOf(t)?.is !== "known");
  /** Its app is off or not installed, so there is nothing to open it in. */
  const off = (t: Thing): boolean => { const s = stateOf(t); return s?.is === "unread" && s.off === true; };
  /** A team's shared item, by its key: its app gets that and nothing else (CONTRACT § 5, "Shared items"). */
  const openShared = (t: ItemThing, away: boolean) => {
    const at = contextNow() as Context | null;
    try { mini.shared.openItem({ app: t.app, key: t.id, ...(away && at && t.place ? { context: { account: at.account, ...(at.org ? { org: at.org } : {}), workspace: at.workspace, ...(t.place.project ? { project: t.place.project } : {}) } as Context } : {}) }); }
    catch { live.current.say(`${thingWords(t).appName} could not be opened.`, false); }
  };
  const show = (t: Thing) => {
    const { say } = live.current, state = stateOf(t), { word, app, appName } = thingWords(t);
    if (elsewhere(t)) { say(`This ${word.toLowerCase()} is from another ${here && whereFrom(t, here) === "project" ? "project" : "workspace"}. Open that one in Mini, then open it there.`, false); return; }
    if (off(t)) { say(`${appName} is off or not installed, so this ${word.toLowerCase()} can't be opened.`, false); return; }
    if (t.kind === "item" && t.shared) { openShared(t, !!here && whereFrom(t, here) === "project"); return; }
    // What is gone cannot be opened: its app is, where it may be in a bin or under another name.
    if (state?.is === "gone") { try { mini.ui.openView({ app, view: "main", params: {} }); } catch { say(`${appName} could not be opened.`, false); } return; }
    if (t.kind === "task") { const why = openTask(board, t.id); if (why) say(why, false); return; }
    const is = t.kind === "event" && state?.is === "known" && state.day ? { ...t, day: state.day } : t;
    const go = (known: Offered) => { try { mini.ui.openView(openThing(is, known)); } catch { say(`${opensIn(is, known) ?? "That file"} could not be opened.`, false); } };
    // Which app a file opens in depends on what is installed: asked on the press when it is not known yet.
    if (t.kind === "file" && !acts) void offered().then(go); else go(acts);
  };
  const open = (id: ShapeId): boolean => { const t = thingOf(live.current.doc.get(id), isShared); if (t) show(t); return !!t; };

  const only = host.selection.length === 1 ? host.selection[0] : undefined, picked = only === undefined ? undefined : cards.get(only);
  const into = picked ? opensIn(picked, acts) : null;
  // Which app reads a table or a PDF here is not known until Mini was asked, and then the button does not name one.
  const label = !picked || off(picked) ? null : stateOf(picked)?.is === "gone" ? `Open ${thingWords(picked).appName}` : into ? `Open in ${into}` : "Open";
  const icon = picked ? thingIcon(picked) : "";

  // The picker. What is added goes left to right in rows, in places nothing is in yet (things.ts `nextPlace`).
  const [adding, setAdding] = useState(false);
  const canAdd = on && !host.readOnly && !host.hidden && !!here;
  const row = useRef<{ grid: CardGrid; n: number } | null>(null);
  const start = () => { row.current = null; setAdding(true); };
  useEffect(() => { if (!canAdd) setAdding(false); }, [canAdd]);
  const put = (t: Thing): boolean => {
    const { view, near, put, reveal } = live.current, seen = view(), { grid, n } = row.current ?? { grid: cardGrid(seen ?? { x: 0, y: 0, ...THING_CARD }), n: 0 };
    const place = nextPlace(grid, n, (r) => { const gap = THING_CARD.apart; return placeTaken(r, near({ x: r.x - gap, y: r.y - gap, w: r.w + gap * 2, h: r.h + gap * 2 })); }), { at } = place;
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
    ask: () => mini.call<unknown>(LIST_TASKS, { limit: LIST_MAX }, { ...(board ? { context: { ...board } } : {}), timeoutMs: ASK_MS }),
  });
  const putAll = async (things: readonly Thing[], to: Pt | null): Promise<PagesAnswer> => {
    const was = boardNow.current, got = await settled(things);
    if (!was || boardNow.current !== was) return { ok: false, reason: "The board changed, so nothing was added. Try again." };
    if ("why" in got) return { ok: false, reason: got.why };
    const [only, more] = got.things, view = live.current.view();
    if (only && !more && !to) { row.current = null; return put(only) ? { ok: true } : { ok: false, reason: NOT_ADDED }; }
    const middle = to ?? (view ? { x: view.x + view.w / 2, y: view.y + view.h / 2 } : { x: 0, y: 0 });
    return live.current.put(thingCards(got.things, got.things.length > 4 ? 3 : 2), middle, addedWords(got.things)) ? { ok: true } : { ok: false, reason: NOT_ADDED };
  };
  const takeRows = async (rows: readonly TakenRow[], to: Pt | null): Promise<PagesAnswer> => {
    if (!on || !here) return { ok: false, reason: "Turn on Cards from your other apps in Settings › Labs, then add it again." };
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

  const act = useRef({ open: () => {}, start });
  act.current = { open: () => { if (only !== undefined) open(only); }, start };
  useEffect(() => {
    if (!label) return;
    return commands.register({ id: "thing.open", label, keywords: ["card", "task", "note", "event", "file", "go to"], enabled: (c: CommandContext) => !c.presenting && c.selection.length === 1, run: () => act.current.open() });
  }, [label]);
  useEffect(() => {
    if (!on) return;
    return commands.register({ id: "thing.add", label: "Add from your apps…", keywords: ["task", "note", "event", "file", "board", "notes", "schedule", "files", "card", "insert"], enabled: (c: CommandContext) => !c.presenting && needsEditable(c), run: () => act.current.start() });
  }, [on]);

  return {
    has: (id) => cards.has(id),
    name: (id) => { const t = cards.get(id); return t ? thingName(t, stateOf(t), 120) : null; },
    open,
    row: only !== undefined && label ? { label, icon, run: () => { open(only); } } : null,
    add: canAdd ? start : null,
    rows: on && here ? rowsWanted(isShared) : null,
    takeRows, paste,
    sent: (t) => (on && here && !isShared ? { ...t, place: here } : null),
    node: only !== undefined && picked && label && !host.hidden && !elsewhere(picked)
      ? <ThingWay shape={only} label={label} name={`${label}: ${picked.title}`} icon={icon} layer={host.layer} place={host.place} open={() => { open(only); }} /> : null,
    picker: adding && canAdd && here ? <ThingPicker key={at} at={{ here, board }} shared={isShared} why={SHARED_WHY} add={put} onClose={() => setAdding(false)} /> : null,
  };
}

/** The one button under a selected card, as "Open where this came from" is under any other shape (useShapeSources.tsx). */
function ThingWay({ shape, label, name, icon, layer, place, open }: { shape: ShapeId; label: string; name: string; icon: string; open: () => void } & Pick<ThingsHost, "layer" | "place">) {
  useLayoutEffect(() => { place(); }, [shape]);
  return (
    <div ref={layer} class="fb-pins made-pins source-way">
      <div key={shape} class="pin-at" data-shape={shape}>
        <button type="button" class="made-mark" title={name} aria-label={name} onClick={open}><Icon name={icon} size={12} /><span>{label}</span></button>
      </div>
    </div>
  );
}
