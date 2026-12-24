// The cards of other apps' things on the open board (things.ts), Labs `labsThings`, off by default: when they are read, what is known
// of each (kept here in memory and nowhere else), the quiet button under one selected card, the commands and the picker that adds
// more (ThingPicker.tsx). With the switch off no other app is asked anything; cards already on a board show their stored title and
// still open.
//
// They are read when the board opens, when there is a card not read yet, when the person comes back to this view and once a minute
// while it is in sight. Nothing is read while nobody can see it, or while there is no card.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import type { ContextRow } from "./BoardContextMenu";
import { contextNow, offered, onScreen, openTask, taskPlace } from "./boardTasks";
import type { CopiedShapes } from "./boardClipboard";
import { commands, needsEditable, type CommandContext } from "./commands";
import type { Doc, Rect, Shape, ShapeId } from "./model";
import type { ThingsNow } from "./thingDraw";
import { ThingPicker } from "./ThingPicker";
import { readThings } from "./thingReads";
import {
  cardGrid, nextPlace, nextState, openThing, opensIn, placeTaken, SHARED_WHY, sharedPlace, THING_CARD, thingCards, thingIcon, thingKey, thingName, thingOf, THINGS, whereFrom,
  type CardGrid, type Offered, type Thing, type ThingPlace, type ThingState,
} from "./things";
import type { Pt } from "./transform";
import "./madeMark.css";

/** The Canvas app's own Labs switch (manifest setting `labsThings`): only an explicit `true` turns it on. */
export const thingsLab = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsThings === true;

/** Coming back to the board twice in this time reads once. */
const AGAIN_MS = 3000;
const EACH_MS = 60_000;

export interface ThingsHost {
  /** Whose board is open; none while there is none. */
  scope: CollabScope | undefined;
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
  const want = useMemo(() => new Map([...cards.values()].map((t) => [thingKey(t), t])), [cards]);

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
  /** A card of another workspace or project, whose thing was not found here: the same id would open something else, or nothing. */
  const elsewhere = (t: Thing): boolean => !!here && whereFrom(t, here) !== "here" && (whereFrom(t, here) === "workspace" || stateOf(t)?.is !== "known");
  /** Its app is off or not installed, so there is nothing to open it in. */
  const off = (t: Thing): boolean => { const s = stateOf(t); return s?.is === "unread" && s.off === true; };
  const show = (t: Thing) => {
    const { say } = live.current, state = stateOf(t);
    if (elsewhere(t)) { say(`This ${THINGS[t.kind].word.toLowerCase()} is from another ${here && whereFrom(t, here) === "project" ? "project" : "workspace"}. Open that one in Mini, then open it there.`, false); return; }
    if (off(t)) { say(`${THINGS[t.kind].appName} is off or not installed, so this ${THINGS[t.kind].word.toLowerCase()} can't be opened.`, false); return; }
    // What is gone cannot be opened: its app is, where it may be in a bin or under another name.
    if (state?.is === "gone") { try { mini.ui.openView({ app: THINGS[t.kind].app, view: "main", params: {} }); } catch { say(`${THINGS[t.kind].appName} could not be opened.`, false); } return; }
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
  const label = !picked || off(picked) ? null : stateOf(picked)?.is === "gone" ? `Open ${THINGS[picked.kind].appName}` : into ? `Open in ${into}` : "Open";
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
    if (!put(thingCards([t]), { x: at.x + at.w / 2, y: at.y + at.h / 2 }, `${THINGS[t.kind].word} added to the board.`)) return false;
    row.current = { grid, n: place.n + 1 };
    // With the button that will be under it.
    reveal({ ...at, h: at.h + THING_CARD.apart });
    return true;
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
