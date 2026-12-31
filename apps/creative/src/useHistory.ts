// Undo together (Labs; history.ts): your own steps, everyone's changes and the shelf of removed cards, kept for one
// session room while the switch is on. Nothing here is stored but the shelf, which lives in the session's own room.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Card, Item, Person } from "./model";
import { bringBack } from "./mineGone";
import { isAnonCard } from "./namesOff";
import type { Room } from "./rooms";
import {
  CHANGES_MAX, cancels, cardOf, joins, joinStep, planUndo, sayStep, SHELF_PREFIX, shelfId, shelfList, shelfOf, shelfTrim, putBackOps, touchesOf,
  undoneText, type Op, type Shelf, type Step, type Touch,
} from "./history";
import { PICK_PREFIX, SIZING_ID } from "./sizeItems";

export interface Who { id: string; name: string; hue?: number; me: boolean }
const SOMEONE: Who = { id: "", name: "Someone", me: false };
/** One row of the list of changes: who did what, when. `step` is yours while it can still be taken back. */
export interface Change { key: number; who: Who; step: Step; at: number }

/** A round of sizing and the choices in it (sizes.ts) are not steps on the board: a private choice is nobody's to read in a list, and Undo has only the size it ended in. */
const noShelf = (t: Touch) => !t.id.startsWith(SHELF_PREFIX) && t.id !== SIZING_ID && !t.id.startsWith(PICK_PREFIX);

/** Whether a key press belongs to a field the person is typing in, which keeps its own Undo. */
export function typingIn(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

/** Ctrl+Z or ⌘Z takes back; with Shift, or Ctrl+Y, puts back again. */
export function undoKey(e: KeyboardEvent): "undo" | "redo" | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && e.ctrlKey && !e.metaKey && !e.shiftKey) return "redo";
  return null;
}

export function useHistory(opts: {
  room: Room<Item> | null; on: boolean; me: Person;
  /** The session's entries, as the room has them: the shelf is read from them. */
  entries: readonly { id: string; value: Item }[];
  /** True while a writing round keeps other people's cards back: their changes to cards are not listed. */
  quiet: boolean;
  /** Whether this person's board keeps a card back now (face down, at another breakout table, hidden by the host): its words are in no list then. */
  away?: (id: string, card: Card) => boolean;
  /** Whether nobody but its writer has read a card yet: one that its writer removes then is kept for nobody. */
  unread?: (id: string, card: Card) => boolean;
  laneTitle: (lane: string) => string;
  /** Said once in the status line, and shown in the panel. */
  onSay: (text: string) => void;
  /** Taken back with a key or from the list: the quick Undo notice of a delete is put away. */
  onUndone?: () => void;
}) {
  const { room, on } = opts;
  const live = useRef(opts);
  live.current = opts;
  const [steps, setSteps] = useState<Step[]>([]);
  const [redo, setRedo] = useState<Step[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  /** Steps of yours taken back: their rows say so. */
  const [undone, setUndone] = useState<ReadonlySet<Step>>(() => new Set());
  const stepsRef = useRef(steps); stepsRef.current = steps;
  const redoRef = useRef(redo); redoRef.current = redo;
  const prev = useRef(new Map<string, Item>());
  const lastBy = useRef(new Map<string, string>());
  /** Writes of Undo, Redo and the shelf on their way: their changes are not steps of their own. */
  const expect = useRef(new Map<string, Item | null>());
  const seq = useRef(0);
  const busy = useRef(false);

  const reset = useCallback(() => {
    setSteps([]); setRedo([]); setChanges([]); setSaid(null); setUndone(new Set());
    prev.current = new Map(); lastBy.current = new Map(); expect.current = new Map();
  }, []);

  useLayoutEffect(() => {
    reset();
    if (!room || !on) return;
    const snap = () => { prev.current = new Map(room.entries().map((e) => [e.id, e.value])); };
    snap();
    const offChange = room.subscribe("change", ({ entries, removed, origin, by }) => {
      const before = prev.current;
      const touches = touchesOf(before, entries.map((e) => ({ id: e.id, value: e.value })), removed).filter(noShelf);
      for (const e of entries) before.set(e.id, e.value);
      for (const id of removed) before.delete(id);
      if (touches.length === 0) return;
      const now = Date.now();
      // While a writing round keeps other people's cards back, what they do to cards is not listed either.
      const seen = live.current.quiet ? touches.filter((t) => cardOf(t) === null) : touches;
      if (origin !== "local") {
        const who: Who = by ? { id: by.id, name: by.name || "Someone", hue: by.hue, me: by.id === live.current.me.id } : SOMEONE;
        // Who changes a card with no name on it is most likely who wrote it: it says "Someone", in the list and after Undo.
        const masked = (t: Touch) => {
          const card = cardOf(t), v = t.after ?? t.before;
          const is = v?.t === "card" ? v : card === null ? undefined : before.get(card) ?? touches.find((u) => u.id === card)?.before;
          return !who.me && is?.t === "card" && isAnonCard(is);
        };
        for (const t of touches) lastBy.current.set(t.id, who.me ? "You" : masked(t) ? SOMEONE.name : who.name);
        const named = seen.filter((t) => !masked(t)), unnamed = seen.filter(masked);
        if (named.length > 0) listChange(who, { touches: named, at: now }, now);
        if (unnamed.length > 0) listChange(SOMEONE, { touches: unnamed, at: now }, now);
        return;
      }
      // Mine: Undo's and the shelf's own writes come back here and are not steps of their own.
      const exp = expect.current;
      const mine = touches.filter((t) => {
        if (!exp.has(t.id)) return true;
        const want = exp.get(t.id);
        exp.delete(t.id);
        return !(want === null ? t.after === undefined : t.after !== undefined);
      });
      // A card that is back (by its quick Undo, or put back by hand) no longer needs its copy on the shelf.
      tidyShelf(touches);
      if (mine.length === 0) return;
      const latest = stepsRef.current[stepsRef.current.length - 1];
      if (latest && cancels(latest, mine)) {
        // The room took back a write it refused: that step never happened.
        stepsRef.current = stepsRef.current.slice(0, -1);
        setSteps(stepsRef.current);
        setChanges((c) => c.filter((x) => x.step !== latest));
        return;
      }
      const merging = joins(latest, mine, now);
      let joined = joinStep(stepsRef.current, mine, now);
      const step = joined[joined.length - 1];
      if (!step) return;
      // Moved and moved straight back: nothing is left of the step.
      if (step.touches.length === 0) joined = joined.slice(0, -1);
      stepsRef.current = joined;
      setSteps(joined);
      setRedo([]);
      redoRef.current = [];
      const self: Who = { id: live.current.me.id, name: "You", me: true };
      setChanges((c) => {
        const rest = merging ? c.filter((x) => x.step !== latest) : c;
        return step.touches.length === 0 ? rest : [{ key: ++seq.current, who: self, step, at: now }, ...rest].slice(0, CHANGES_MAX);
      });
      shelve(mine, now);
    });
    const offReplaced = room.subscribe("replaced", () => { reset(); snap(); });
    return () => { offChange(); offReplaced(); };
  }, [room, on, reset]);

  function listChange(who: Who, step: Step, at: number) {
    setChanges((c) => {
      const top = c[0];
      if (top && !top.who.me && top.who.id === who.id && who.id !== "" && joins(top.step, step.touches, at)) {
        const merged = joinStep([top.step], step.touches, at)[0];
        if (merged) return [{ ...top, step: merged, at }, ...c.slice(1)];
      }
      return [{ key: ++seq.current, who, step, at }, ...c].slice(0, CHANGES_MAX);
    });
  }

  function write(ops: Op[]): Promise<void> {
    const r = live.current.room;
    if (!r || ops.length === 0) return Promise.resolve();
    for (const o of ops) if (!o.id.startsWith(SHELF_PREFIX)) expect.current.set(o.id, o.op === "set" ? o.value : null);
    return r.batch(ops.map((o) => (o.op === "set" ? { op: "set" as const, id: o.id, value: o.value } : { op: "del" as const, id: o.id })))
      .catch((e: unknown) => { for (const o of ops) expect.current.delete(o.id); throw e; });
  }

  /** A card I removed goes on the shelf, for anyone to put back. */
  function shelve(touches: readonly Touch[], at: number) {
    const r = live.current.room;
    if (!r || r.readOnly) return;
    // A card with no name on it is not kept: the shelf would say who removed it, and that is most likely who wrote it. Nor is one that
    // nobody has read yet. Whoever removed it still has their own Undo.
    const adding = shelfOf(touches, live.current.me, at).filter(({ card, items: [first] }) => first?.value.t === "card" && !isAnonCard(first.value) && !live.current.unread?.(card, first.value));
    if (adding.length === 0) return;
    const entries = r.entries().map((e) => ({ id: e.id, value: e.value }));
    const here = (id: string) => r.get(id) !== undefined;
    const ops: Op[] = [...adding.map((s) => ({ op: "set" as const, id: shelfId(s.card), value: s as Item })), ...shelfTrim(entries, adding, here)];
    void write(ops).catch(() => { /* The card is gone either way; only its copy is missing. */ });
  }
  function tidyShelf(touches: readonly Touch[]) {
    const r = live.current.room;
    if (!r || r.readOnly) return;
    const back = touches.filter((t) => t.before === undefined && t.after?.t === "card" && r.get(shelfId(t.id)) !== undefined);
    if (back.length > 0) void write(back.map((t) => ({ op: "del" as const, id: shelfId(t.id) }))).catch(() => {});
  }

  const textOf = (id: string): string | undefined => {
    const v = live.current.room?.get(id)?.value ?? prev.current.get(id);
    return v?.t === "card" ? v.text : undefined;
  };

  const say = useCallback((text: string) => { setSaid(text); live.current.onSay(text); }, []);

  /** Takes `step` back (Undo), or puts a taken-back step in again (Redo). */
  const apply = useCallback(async (step: Step, redoing: boolean): Promise<boolean> => {
    const r = live.current.room;
    if (!r || r.readOnly || busy.current) return false;
    const plan = planUndo(step, (id) => r.get(id)?.value, Date.now());
    // A step put in again is said as it was first made ("added"), not as the taking back that waited to be redone.
    const words = sayStep(redoing && plan.inverse.touches.length > 0 ? plan.inverse : step, live.current.laneTitle, textOf);
    const who = plan.kept.map((k) => lastBy.current.get(k.id)).find((n) => n !== undefined && n !== "You");
    const from = redoing ? setRedo : setSteps;
    from((s) => s.filter((x) => x !== step));
    if (plan.ops.length === 0) { say(undoneText(words, redoing, plan.kept, plan, who)); return false; }
    busy.current = true;
    try {
      await write(plan.ops);
      if (plan.inverse.touches.length > 0) (redoing ? setSteps : setRedo)((s) => [...s, plan.inverse]);
      if (!redoing) setUndone((u) => new Set(u).add(step));
      if (redoing) setChanges((c) => [{ key: ++seq.current, who: { id: live.current.me.id, name: "You", me: true }, step: plan.inverse, at: Date.now() }, ...c].slice(0, CHANGES_MAX));
      say(undoneText(words, redoing, plan.kept, plan, who));
      live.current.onUndone?.();
      return true;
    } catch {
      from((s) => [...s, step]);
      say(redoing ? "That could not be done again. Try once more." : "That could not be taken back. Try once more.");
      return false;
    } finally { busy.current = false; }
  }, [say]);

  const undo = useCallback(() => { const s = stepsRef.current[stepsRef.current.length - 1]; return s ? apply(s, false) : Promise.resolve(false); }, [apply]);
  const redoLast = useCallback(() => { const s = redoRef.current[redoRef.current.length - 1]; return s ? apply(s, true) : Promise.resolve(false); }, [apply]);
  const undoStep = useCallback((s: Step) => (stepsRef.current.includes(s) ? apply(s, false) : Promise.resolve(false)), [apply]);

  const putBack = useCallback(async (shelf: Shelf): Promise<boolean> => {
    const r = live.current.room;
    if (!r || r.readOnly) return false;
    const ops = putBackOps(shelf, (id) => r.get(id)?.value);
    try {
      // The card coming back is an ordinary step of mine, so Undo can take it away again.
      await bringBack(r, ops.flatMap((o) => (o.op === "set" ? [{ id: o.id, value: o.value }] : [])), ops.flatMap((o) => (o.op === "del" ? [{ op: "del" as const, id: o.id }] : [])));
      const card = shelf.items[0]?.value;
      say(`Put back “${card?.t === "card" ? card.text.replace(/\s+/g, " ").slice(0, 48) : "the card"}” in ${card?.t === "card" ? live.current.laneTitle(card.lane) : "its lane"}.`);
      return true;
    } catch {
      say("The card could not be put back. Try once more.");
      return false;
    }
  }, [say]);

  // Ctrl+Z / ⌘Z outside a field: your own last step. A field keeps its own Undo for its words.
  useEffect(() => {
    if (!on || !room) return;
    const key = (e: KeyboardEvent) => {
      const what = undoKey(e);
      if (!what || e.defaultPrevented || typingIn(e.target) || room.readOnly) return;
      if (document.querySelector(".mini-dialog, [role=dialog][aria-modal=true]")?.contains(e.target as Node)) return;
      e.preventDefault();
      if (what === "undo") {
        if (stepsRef.current.length === 0) say("Nothing of yours to take back yet.");
        else void undo();
      } else if (redoRef.current.length === 0) say("Nothing to put back again.");
      else void redoLast();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [on, room, undo, redoLast, say]);

  const all = opts.entries, away = opts.away;
  const shelf = useMemo(() => {
    if (!room || !on) return [];
    const here = new Set(all.map((e) => e.id));
    return shelfList(all, (id) => here.has(id)).filter(({ card, items: [first] }) => first?.value.t !== "card" || !away?.(card, first.value));
  }, [all, room, on, away]);
  // What others did to a card that this person's board keeps back is listed once the board shows it.
  const shownChanges = useMemo(() => {
    if (!away || !changes.some((c) => !c.who.me)) return changes;
    const cards = new Map(all.flatMap((e) => (e.value.t === "card" ? [[e.id, e.value] as const] : [])));
    return changes.flatMap((c) => {
      if (c.who.me) return [c];
      const touches = c.step.touches.filter((t) => {
        const id = cardOf(t), v = t.after ?? t.before, card = id === null ? undefined : cards.get(id) ?? (v?.t === "card" ? v : undefined);
        return id === null || card === undefined || !away(id, card);
      });
      return touches.length === 0 ? [] : touches.length === c.step.touches.length ? [c] : [{ ...c, step: { ...c.step, touches } }];
    });
  }, [changes, all, away]);

  return {
    on: on && room !== null,
    canUndo: steps.length > 0 && !!room && !room.readOnly,
    canRedo: redo.length > 0 && !!room && !room.readOnly,
    steps, changes: shownChanges, shelf, said, undone,
    undo, redo: redoLast, undoStep, putBack, textOf,
  };
}
