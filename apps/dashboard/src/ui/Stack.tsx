// Widget stacks, drawn: which tile of each stack the grid shows (core/stacks.ts has the rule), the strip under a stacked tile
// (one dot for each widget, arrows, and the pin), flipping by hand (the dots, the arrow keys, a sideways scroll or swipe), and the
// "Stack" part of Edit widget: share a spot, the order, what brings this one forward, take one out, unstack all.
import { signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { Button, Disclosure, IconButton, Select } from "@mini/kit";
import { PART_WORD, type Part } from "../core/dayparts";
import { ChangeLog, HOLD_MS, MAX_STACK, WHY_SHORT, WHY_WORDS, dataFacts, frontOf, stackOf, stackStanding, stripFor, type Facts, type Flip, type Why } from "../core/stacks";
import type { Instance } from "../core/types";
import type { Store, WState } from "../store";
import { atRest, waitingCount } from "./builtins";

/** The tiles flipped to by hand, by stack. Kept while Mini is open: a pin is what lasts. */
const flips = new Map<string, Flip>();
const flipN = signal(0);
const log = new ChangeLog();
/** What each stack had in front at the last look, and the last time one changed: how the new tile comes in. */
const shown = new Map<string, string>();
let lastMove: { stack: string; dir: "next" | "prev" | "auto"; at: number; focus?: boolean } | null = null;
const MOVE_MS = 600;
/** The tile of each stack the person last pressed or typed in, and when. */
const used = new Map<string, { id: string; at: number }>();
/** The person is doing something in the tile in front of a stack: it stays there for a short while (HOLD_MS). */
export function holdFront(inst: { id: string; stack?: string }, now = Date.now()): void { if (inst.stack) used.set(inst.stack, { id: inst.id, at: now }); }

/** What a tile has to show now, for the rule. */
export function factsFor(inst: Instance, st: WState, now: number): Facts {
  const changedAt = log.note(inst.id, st.data, now);
  if (st.data === undefined || st.data === null) {
    if (inst.ref.t === "action") return { standing: "content" };
    return { standing: st.status === "error" ? "error" : st.status === "loading" ? "loading" : "empty" };
  }
  if (inst.ref.t === "builtin") {
    const waiting = waitingCount(inst.ref.id, st.data) ?? 0;
    return { standing: atRest(inst, st) ? "empty" : "content", now: waiting > 0, changedAt };
  }
  const f = dataFacts(st.data, now);
  return { standing: f.empty ? "empty" : "content", now: f.now, changedAt };
}

export interface Front { id: string; why: Why; /** The tile that holds the spot. */ first: string; /** What the stack would show by itself. */ auto: string; /** Every tile in it is still loading, or has nothing to show. */ all: "loading" | "empty" | "mixed" }

/** The tile in front of every stack among `items` (the tiles on screen now), by stack id. Reads each stacked tile's state. */
export function stackFronts(store: Store, items: readonly Instance[]): Map<string, Front> {
  void flipN.value; void store.minute.value;
  const now = Date.now(), groups = new Map<string, Instance[]>(), out = new Map<string, Front>();
  for (const i of items) if (i.stack) groups.set(i.stack, [...(groups.get(i.stack) ?? []), i]);
  for (const [key, members] of groups) {
    if (members.length < 2) continue;
    const facts = new Map(members.map((m) => [m.id, factsFor(m, store.state(m.id).value, now)]));
    const factOf = (id: string): Facts => facts.get(id) ?? { standing: "loading" };
    let flip = flips.get(key);
    const auto = frontOf(members, factOf, now).auto;
    if (flip && flip.auto === "") { flip = { id: flip.id, auto }; flips.set(key, flip); } // flipped to before the stack was first drawn
    if (flip && flip.auto !== auto) { flips.delete(key); flip = undefined; }              // something changed: the stack chooses again
    const use = used.get(key), hold = use && now - use.at < HOLD_MS && use.id === shown.get(key) ? use.id : null;
    if (use && !hold) used.delete(key);
    const f = frontOf(members, factOf, now, flip, hold);
    if (use && hold && f.why === "held") wake(use.at + HOLD_MS - now);
    const was = shown.get(key);
    if (was && was !== f.id && !(lastMove && lastMove.stack === key && now - lastMove.at < MOVE_MS)) lastMove = { stack: key, dir: "auto", at: now };
    shown.set(key, f.id);
    out.set(key, { id: f.id, why: f.why, first: members[0].id, auto: f.auto, all: stackStanding(members, factOf) });
  }
  for (const key of [...shown.keys()]) if (!groups.has(key)) { shown.delete(key); flips.delete(key); used.delete(key); }
  return out;
}

/** Look again when a hold runs out, so the stack can choose once the person is done. One timer, the soonest. */
let waking: ReturnType<typeof setTimeout> | null = null;
function wake(ms: number): void {
  if (waking) return;
  waking = setTimeout(() => { waking = null; flipN.value++; }, Math.max(50, ms + 20));
}

/** The tiles the grid draws: of each stack only the one in front, at the stack's spot. */
export function drawnItems(items: readonly Instance[], fronts: ReadonlyMap<string, Front>): Instance[] {
  const out: Instance[] = [];
  for (const i of items) {
    const f = i.stack ? fronts.get(i.stack) : undefined;
    if (!f) out.push(i);
    else if (i.id === f.first) out.push(items.find((x) => x.id === f.id) ?? i);
  }
  return out;
}

/** The tiles that share this one's spot and are on screen now, or null. */
export function membersOf(store: Store, inst: Instance): Instance[] | null {
  if (!inst.stack) return null;
  const aside = store.aside.value, members = (stackOf(store.doc.value?.items ?? [], inst.id) ?? []).filter((m) => !aside.has(m.id));
  return members.length > 1 ? members : null;
}

/** Bring another tile of the stack forward by hand. `focus`: the keyboard was on a dot, so it goes to the new tile's dot. */
export function flipTo(store: Store, members: readonly Instance[], from: Instance, to: number, auto: string, focus = false): void {
  const n = members.length, next = members[((to % n) + n) % n], at = members.findIndex((m) => m.id === from.id);
  if (!next || next.id === from.id || !from.stack) return;
  flips.set(from.stack, { id: next.id, auto });
  used.delete(from.stack);
  lastMove = { stack: from.stack, dir: to > at ? "next" : "prev", at: Date.now(), focus };
  flipN.value++;
  store.announce.value = `${store.titleOf(next)} is in front, ${members.indexOf(next) + 1} of ${n}.`;
}
/** Show this tile in front of its stack until the stack has a reason to choose another (it was just added, or asked for). */
export function bringForward(inst: { id: string; stack?: string }, stack = inst.stack): void {
  if (!stack) return;
  flips.set(stack, { id: inst.id, auto: "" });
  flipN.value++;
}

/** How a tile that just came forward arrives: from the side it was flipped from, or softly when the stack chose it. */
export function arrival(stack: string | undefined): "next" | "prev" | "auto" | undefined {
  return stack && lastMove && lastMove.stack === stack && Date.now() - lastMove.at < MOVE_MS ? lastMove.dir : undefined;
}

/** A sideways scroll or a swipe over a stacked tile flips it; an up and down one is the page's. */
export function useStackGestures(flip: ((delta: 1 | -1) => void) | null) {
  const last = useRef(0), touch = useRef<{ x: number; y: number } | null>(null);
  if (!flip) return {};
  return {
    onWheel: (e: WheelEvent) => {
      if (Math.abs(e.deltaX) < 24 || Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.5 || (e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) return;
      e.preventDefault();
      if (Date.now() - last.current < 450) return;
      last.current = Date.now();
      flip(e.deltaX > 0 ? 1 : -1);
    },
    onTouchStart: (e: TouchEvent) => { const t = e.touches[0]; touch.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null; },
    onTouchEnd: (e: TouchEvent) => {
      const from = touch.current, t = e.changedTouches[0];
      touch.current = null;
      if (!from || !t) return;
      const dx = t.clientX - from.x, dy = t.clientY - from.y;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) flip(dx < 0 ? 1 : -1);
    },
  };
}

/** The strip under a stacked tile: one dot for each widget in the spot, arrows, and the pin. */
export function StackBar({ store, inst, members, why, auto }: { store: Store; inst: Instance; members: Instance[]; why: Why; auto: string }) {
  const room = stripFor(inst.size);
  const at = Math.max(0, members.findIndex((m) => m.id === inst.id)), n = members.length;
  const title = store.titleOf(inst), fixed = store.fixed.value;
  const dots = useRef<HTMLDivElement>(null);
  // The keyboard was on a dot of the tile that was in front: it goes on, on the dot of this one.
  useEffect(() => {
    if (lastMove?.focus && lastMove.stack === inst.stack) { lastMove.focus = false; dots.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true }); }
  }, []);
  const go = (to: number, focus = false) => flipTo(store, members, inst, to, auto, focus);
  const pin = () => {
    const on = !inst.stackPin;
    store.pinInStack(inst.id, on);
    store.did(on ? `${title} stays in front.` : "The stack chooses again.");
  };
  const key = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const to = e.key === "ArrowRight" || e.key === "ArrowDown" ? at + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
    if (to === null) { if (e.key.toLowerCase() === "p" && !fixed) { e.preventDefault(); e.stopPropagation(); pin(); } return; }
    e.preventDefault(); e.stopPropagation();
    go(to, true);
  };
  return (
    <div class="stk" data-size={inst.size} data-pinned={inst.stackPin ? "" : undefined} data-why={why} onPointerDown={(e) => e.stopPropagation()}>
      {room.reason && <span class="stk-why" aria-hidden="true">{WHY_SHORT[why]}</span>}
      {room.arrows && <IconButton icon="left" label="Previous widget in this spot" size={12} onClick={() => go(at - 1)} />}
      <div class="stk-dots" role="toolbar" ref={dots} aria-label={`${n} widgets share this spot. ${WHY_WORDS[why]}`} title={WHY_WORDS[why]} onKeyDown={key}>
        {members.map((m, i) => {
          const name = store.titleOf(m), st = store.state(m.id).value, failed = st.status === "error" && st.data === undefined;
          return <button type="button" class="stk-dot" key={m.id} data-state={failed ? "error" : undefined} aria-current={i === at ? "true" : undefined} tabIndex={i === at ? 0 : -1} aria-label={`${name}, ${i + 1} of ${n}${m.stackPin ? ", pinned" : ""}${failed ? ", could not load" : ""}`} title={failed ? `${name} could not load` : name} onClick={() => go(i, true)}><i /></button>;
        })}
      </div>
      {room.arrows && <IconButton icon="right" label="Next widget in this spot" size={12} onClick={() => go(at + 1)} />}
      {!fixed && room.pin && <IconButton icon="pin" label={inst.stackPin ? `Unpin ${title}` : `Pin ${title} in front`} title={inst.stackPin ? "Pinned in front. Press to let the stack choose." : "Pin in front"} pressed={!!inst.stackPin} active={!!inst.stackPin} size={12} onClick={pin} />}
    </div>
  );
}

/** Every widget in the spot has nothing to show: one calm line for the whole stack, and one thing to do. */
export function StackEmpty({ store, members }: { store: Store; members: Instance[] }) {
  return (
    <div class="failed stk-empty" role="status">
      <div class="e-tx">Nothing to show in this spot now.</div>
      <button type="button" class="btn sm" onClick={() => { for (const m of members) store.refresh(m.id); }}>Check again</button>
    </div>
  );
}

// ---------------------------------------------------------------- Edit widget › Stack
const STACK_KEY = "dash.ew.stack";
const stackOpen = () => { try { return localStorage.getItem(STACK_KEY) === "1"; } catch { return false; } };
const keepStack = (open: boolean) => { try { localStorage.setItem(STACK_KEY, open ? "1" : "0"); } catch { /* storage off: it starts folded */ } };
const WHEN: { value: Part | "auto"; label: string }[] = [
  { value: "auto", label: "When it matters" }, { value: "morning", label: `In the ${PART_WORD.morning.toLowerCase()}` }, { value: "day", label: `In the ${PART_WORD.day.toLowerCase()}` }, { value: "evening", label: `In the ${PART_WORD.evening.toLowerCase()}` },
];
const isGreeting = (i: Instance) => i.ref.t === "builtin" && i.ref.id === "greeting";
/** Whether a tile can share a spot at all: the greeting is the top of the page, not a widget among others. */
export const canStack = (store: Store, inst: Instance): boolean => !store.fixed.value && !isGreeting(inst) && (store.doc.value?.items.length ?? 0) > 1;

/** The widgets `inst` can move onto the spot of: on screen, not the greeting, not in its own stack, and with room. */
export function stackChoices(store: Store, inst: Instance): Instance[] {
  const items = store.doc.value?.items ?? [], aside = store.aside.value;
  return items.filter((i) => i.id !== inst.id && !isGreeting(i) && !(inst.stack && i.stack === inst.stack) && !aside.has(i.id) && (stackOf(items, i.id)?.length ?? 1) < MAX_STACK);
}

export function StackField({ store, inst, title }: { store: Store; inst: Instance; title: string }) {
  const items = store.doc.value?.items ?? [];
  const members = stackOf(items, inst.id);
  if (!canStack(store, inst)) return null;
  const others = items.filter((i) => i.id !== inst.id && !isGreeting(i) && (!members || i.stack !== inst.stack) && !store.aside.value.has(i.id));
  const room = (i: Instance) => (stackOf(items, i.id)?.length ?? 1) < MAX_STACK;
  const named = (list: Instance[]) => [{ value: "", label: "Choose a widget" }, ...list.map((i) => { const n = stackOf(items, i.id)?.length; return { value: i.id, label: n ? `${store.titleOf(i)} (with ${n - 1} more)` : store.titleOf(i) }; })];
  const join = (onto: string) => {
    const other = items.find((i) => i.id === onto);
    if (!other || !store.stackWith(inst.id, onto)) return;
    bringForward(inst, store.doc.value?.items.find((i) => i.id === inst.id)?.stack);
    store.did(`${title} shares a spot with ${store.titleOf(other)}.`);
  };
  const add = (id: string) => {
    const other = items.find((i) => i.id === id);
    if (other && store.stackWith(id, inst.id)) store.did(`${store.titleOf(other)} is in this spot too.`);
  };
  return (
    <Disclosure title="Stack" sub={members ? `${members.length} widgets share this spot` : undefined} defaultOpen={!!members || stackOpen()} onToggle={keepStack}>
      {!members ? (
        <>
          <Select<string> label="Share a spot with" value="" options={named(others.filter(room))} onChange={(v) => { if (v) join(v); }} />
          <p class="stk-hint muted">Widgets in one spot take turns. The one that matters now comes forward.</p>
        </>
      ) : (
        <>
          <ol class="stk-list" aria-label="Widgets in this spot, in order">
            {members.map((m, i) => {
              const name = store.titleOf(m);
              return (
                <li key={m.id} class="stk-row" aria-current={m.id === inst.id ? "true" : undefined}>
                  <span class="stk-name">{name}{m.stackPin && <span class="muted"> · pinned</span>}</span>
                  <IconButton icon="up" label={`Move ${name} earlier`} size={13} disabled={i === 0} onClick={() => { store.moveInStack(m.id, -1); store.did(`${name}, ${i} of ${members.length} in the stack.`); }} />
                  <IconButton icon="down" label={`Move ${name} later`} size={13} disabled={i === members.length - 1} onClick={() => { store.moveInStack(m.id, 1); store.did(`${name}, ${i + 2} of ${members.length} in the stack.`); }} />
                  <IconButton icon="x" label={`Take ${name} out of the stack`} title="Take out of the stack" size={13} onClick={() => { store.unstack(m.id); store.did(`${name} has its own spot.`); }} />
                </li>
              );
            })}
          </ol>
          <label class="ew-check">
            <input type="checkbox" checked={!!inst.stackPin} onChange={(e) => { const on = (e.currentTarget as HTMLInputElement).checked; store.pinInStack(inst.id, on); if (on) bringForward(inst); store.did(on ? `${title} stays in front.` : "The stack chooses again."); }} />
            <span>Keep {title} in front</span>
          </label>
          {!inst.stackPin && <Select<Part | "auto"> label={`Bring ${title} forward`} value={inst.stackWhen ?? "auto"} options={WHEN}
            onChange={(v) => { store.stackWhen(inst.id, v === "auto" ? null : v); store.did(v === "auto" ? `${title} comes forward when it matters.` : `${title} comes forward ${(WHEN.find((w) => w.value === v)?.label ?? "").toLowerCase()}.`); }} />}
          {members.length < MAX_STACK && others.length > 0 && <Select<string> label="Add a widget to this spot" value="" options={named(others.filter((i) => !i.stack))} onChange={(v) => { if (v) add(v); }} />}
          <div class="ew-row"><Button size="sm" kind="ghost" onClick={() => { store.unstackAll(inst.id); store.did("Each widget has its own spot."); }}>Unstack all</Button></div>
        </>
      )}
    </Disclosure>
  );
}
