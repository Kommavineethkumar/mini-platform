// One command table for arranging panes (docs/design/collaborative-sdk-and-accessibility.md § 6.1). Pure: the pointer
// and keyboard paths both call it, and `run` returns the sentence to announce and where focus must go, so behaviour
// and announcement cannot drift apart. Everything it needs from the window comes through `ArrangeEnv`.
import {
  DEFAULT_DOCK, MIN_DOCK, MIN_PANE, applyWidths, clampDock, columnDetents, columnSlots, columns, detentPositions, dockOf, findItem, insertView, moveView, resizePair, setDockHeight,
  type DetentPoint, type ItemSlot, type Mode, type MoveTarget, type ShellLayout, type ViewItem,
} from "./layout";

export type ArrangeAction =
  | { kind: "attachBeside"; side: "left" | "right" }
  | { kind: "split"; axis: "row" | "column" }
  | { kind: "movePane"; dir: "left" | "right" | "up" | "down" }
  | { kind: "moveTo"; target: MoveTarget }
  | { kind: "detach" } // to its own runtime/window
  | { kind: "merge"; into: string } // runtime/window id
  | { kind: "resize"; grip: number | "dock"; step: "fine" | "snap"; dir: -1 | 1 }
  | { kind: "resizeTo"; grip: number | "dock"; snap: number }
  /** Escape on a grip: put back the sizes it had when it got focus (`ArrangeOps.sizes`). */
  | { kind: "restore"; grip: number | "dock"; sizes: number[] };

export interface SnapPoint { px: number; ratio: number; label: string }
export interface ArrangeOutcome { ok: boolean; announce: string; focus: { itemId: string; windowId?: string } | null }
export interface ArrangeOps {
  can(a: ArrangeAction, itemId: string): { ok: true } | { ok: false; reason: string };
  run(a: ArrangeAction, itemId: string): ArrangeOutcome;
  snapPoints(grip: number | "dock"): SnapPoint[];
  /** What `restore` takes: the visible column widths (px), or `[dock height]`. */
  sizes(grip: number | "dock"): number[];
  /** `aria-valuenow` / `aria-valuetext` of a grip. */
  value(grip: number | "dock"): { now: number; min: number; max: number; text: string };
}

export interface ArrangeEnv {
  layout(): ShellLayout;
  commit(next: ShellLayout, focus?: string): void;
  maxCols(): Mode;
  /** Pixel widths of the visible columns, left to right. */
  widths(): number[];
  /** Height of the panes area. */
  areaHeight(): number;
  title(item: ViewItem): string;
  slots(item: ViewItem): readonly string[];
  /** Open a second copy beside (a column → a new column). Returns the new item's id. */
  openBeside?(item: ViewItem, side: "left" | "right"): string | null;
  /** Tear the view off into its own window. False when it could not start. */
  detach?(item: ViewItem): boolean;
  /** Send the view to another window. */
  merge?(item: ViewItem, into: string): boolean;
  windowTitle?(windowId: string): string | undefined;
}

export const FINE_STEP = 24;
const LABELS: [number, string][] = [[0.25, "one quarter"], [1 / 3, "one third"], [0.5, "half"], [2 / 3, "two thirds"], [0.75, "three quarters"]];
const labelOf = (f: number) => LABELS.find(([v]) => Math.abs(v - f) < 1e-6)?.[1] ?? `${Math.round(f * 100)} percent`;
const pct = (n: number) => Math.max(0, Math.min(100, Math.round(n * 100)));
const panes = (n: number) => `${n} ${n === 1 ? "pane" : "panes"}`;

export function createArrangeOps(env: ArrangeEnv): ArrangeOps {
  const visible = (l: ShellLayout) => columns(l).slice(0, Math.min(l.mode, env.maxCols()));
  const name = (i: ViewItem | undefined) => (i ? env.title(i) : "pane");
  const no = (reason: string) => ({ ok: false as const, reason });
  const yes = { ok: true as const };

  function snapPoints(grip: number | "dock"): SnapPoint[] {
    const l = env.layout();
    let pts: DetentPoint[], lo: number, hi: number, total: number;
    if (grip === "dock") {
      total = env.areaHeight();
      if (!dockOf(l) || !(total > 0)) return [];
      lo = MIN_DOCK; hi = clampDock(total, total);
      pts = detentPositions(total, MIN_DOCK).filter((p) => p.px >= lo && p.px <= hi);
    } else {
      const w = env.widths();
      if (grip < 0 || grip >= w.length - 1) return [];
      total = w[grip]! + w[grip + 1]!;
      lo = MIN_PANE; hi = total - MIN_PANE;
      if (hi < lo) return [];
      pts = columnDetents(w, grip);
    }
    const all: SnapPoint[] = [{ px: lo, ratio: lo / total, label: "minimum" }, ...pts.map((p) => ({ px: p.px, ratio: p.f, label: labelOf(p.f) })), { px: hi, ratio: hi / total, label: "maximum" }];
    const out: SnapPoint[] = [];
    for (const p of all.sort((a, b) => a.px - b.px)) {
      const last = out[out.length - 1];
      if (last && Math.abs(last.px - p.px) < 1) { if (last.label === "minimum" || last.label === "maximum") continue; out[out.length - 1] = p.label === "maximum" ? { ...last } : p; continue; }
      out.push({ ...p, px: Math.round(p.px * 10) / 10 });
    }
    return out;
  }

  const sizes = (grip: number | "dock") => (grip === "dock" ? [dockOf(env.layout())?.size ?? DEFAULT_DOCK] : env.widths());

  function value(grip: number | "dock") {
    const l = env.layout();
    if (grip === "dock") {
      const d = dockOf(l), total = env.areaHeight() || 1, h = d?.size ?? DEFAULT_DOCK;
      return { now: pct(h / total), min: pct(MIN_DOCK / total), max: pct(clampDock(total, total) / total), text: `${name(d)} ${pct(h / total)} percent of the height` };
    }
    const w = env.widths(), cols = columnSlots(l, Math.min(l.mode, env.maxCols()) as Mode);
    const a = w[grip] ?? 0, b = w[grip + 1] ?? 0, total = a + b || 1;
    const now = pct(a / total);
    return { now, min: pct(Math.min(MIN_PANE, total) / total), max: pct(Math.max(0, total - MIN_PANE) / total), text: `${name(cols[grip] ?? undefined)} ${now} percent, ${name(cols[grip + 1] ?? undefined)} ${100 - now} percent` };
  }

  /** Put the grip at `px` (column `grip`'s width, or the dock's height). */
  function place(grip: number | "dock", px: number): ShellLayout {
    const l = env.layout();
    if (grip === "dock") return setDockHeight(l, clampDock(px, env.areaHeight()));
    const w = env.widths();
    const next = resizePair(w, grip, px - w[grip]!);
    const all = columns(l);
    return applyWidths(l, all.map((_, k) => next[k] ?? next[next.length - 1] ?? MIN_PANE));
  }
  const current = (grip: number | "dock") => (grip === "dock" ? dockOf(env.layout())?.size ?? DEFAULT_DOCK : env.widths()[grip] ?? 0);
  /** The dock grows upward: "forward" (ArrowUp, +1) is taller. */
  const nextSnap = (grip: number | "dock", dir: -1 | 1) => {
    const cur = current(grip), pts = snapPoints(grip);
    return dir > 0 ? pts.find((p) => p.px > cur + 1) : [...pts].reverse().find((p) => p.px < cur - 1);
  };

  const holds = (i: ViewItem, s: ItemSlot) => env.slots(i).includes(s);
  const slotWord = (s: ItemSlot) => (s === "pane" ? "pane" : s === "dock" ? "dock" : "sidebar panel");
  /** A refusal when the view a move onto `target` would push out of the way cannot be shown where `item` is now. */
  function stuck(verb: string, l: ShellLayout, item: ViewItem, target: MoveTarget) {
    const occupant = target.slot === "pane" ? columnSlots(l, l.mode)[Math.max(0, Math.min(target.index, l.mode - 1))] : l.items.find((i) => i.slot === target.slot);
    return occupant && item.slot !== target.slot && !holds(occupant, item.slot) ? no(`Cannot ${verb}: ${name(occupant)} cannot be shown in the ${slotWord(item.slot)}.`) : undefined;
  }

  function can(a: ArrangeAction, itemId: string): { ok: true } | { ok: false; reason: string } {
    const l = env.layout(), item = findItem(l, itemId), cols = columns(l);
    const max = Math.min(3, env.maxCols()) as Mode;
    const gripOk = (g: number | "dock") => (g === "dock" ? (dockOf(l) ? yes : no("Cannot resize: nothing is docked.")) : g >= 0 && g < env.widths().length - 1 ? yes : no("Cannot resize: there is only one pane."));
    if (a.kind === "resize" || a.kind === "resizeTo" || a.kind === "restore") {
      const g = gripOk(a.grip);
      if (!g.ok) return g;
      if (a.kind === "resize" && a.step === "snap" && !nextSnap(a.grip, a.dir)) return no(`Cannot resize: already at the ${a.dir > 0 ? "maximum" : "minimum"}.`);
      return yes;
    }
    if (!item) return no("That view is not open any more.");
    const slots = env.slots(item);
    switch (a.kind) {
      case "attachBeside":
        if (!slots.includes("pane")) return no(`Cannot attach: ${name(item)} cannot be shown in a pane.`);
        if (cols.length >= max) return no(`Cannot attach: this window already has ${panes(cols.length)}.`);
        if (item.slot === "pane" && !env.openBeside) return no("Cannot attach: this window cannot open another copy.");
        return yes;
      case "split":
        if (a.axis === "column") return can({ kind: "attachBeside", side: "right" }, itemId);
        if (item.slot === "dock") return no(`Cannot split: ${name(item)} is already stacked.`);
        if (!slots.includes("dock")) return no(`Cannot split: ${name(item)} cannot be docked.`);
        if (item.slot === "pane" && cols.length < 2) return no("Cannot split: only one pane is open.");
        return stuck("split", l, item, { slot: "dock" }) ?? yes;
      case "movePane": {
        if (a.dir === "down") return can({ kind: "split", axis: "row" }, itemId);
        if (a.dir === "up") {
          if (item.slot !== "dock") return no(`Cannot move up: ${name(item)} is not docked.`);
          if (!slots.includes("pane")) return no(`Cannot move up: ${name(item)} cannot be shown in a pane.`);
          // With every column taken, moving up swaps with the last one.
          return (cols.length >= max ? stuck("move up", l, item, { slot: "pane", index: cols.length - 1 }) : undefined) ?? yes;
        }
        if (item.slot !== "pane") return no(`Cannot move ${a.dir}: ${name(item)} is not in a column.`);
        const n = Math.min(l.mode, max) as Mode;
        const i = columnSlots(l, n).indexOf(item);
        return (a.dir === "left" ? i > 0 : i >= 0 && i < n - 1) ? yes : no(`Cannot move ${a.dir}: ${name(item)} is already at the ${a.dir} edge.`);
      }
      case "moveTo":
        if (!slots.includes(a.target.slot)) return no(`Cannot move: ${name(item)} cannot be shown there.`);
        return stuck("move", l, item, a.target) ?? (moveView(l, itemId, a.target, holds) === l ? no(`Cannot move: ${name(item)} is already there.`) : yes);
      case "detach": return env.detach ? yes : no("Cannot detach: this window cannot open new windows.");
      case "merge": return !env.merge ? no("Cannot merge: there is no other window.") : a.into ? yes : no("Cannot merge: choose a window.");
    }
  }

  function run(a: ArrangeAction, itemId: string): ArrangeOutcome {
    const check = can(a, itemId);
    const l = env.layout(), item = findItem(l, itemId);
    const stay = item ? { itemId: item.id } : null;
    if (!check.ok) return { ok: false, announce: check.reason, focus: stay };
    const done = (next: ShellLayout, announce: string, focusId = itemId): ArrangeOutcome => { env.commit(next, findItem(next, focusId) ? focusId : undefined); return { ok: true, announce, focus: findItem(next, focusId) ? { itemId: focusId } : null }; };
    const where = (next: ShellLayout, id: string) => {
      const n = Math.min(next.mode, Math.min(3, env.maxCols())) as Mode;
      const slots = columnSlots(next, n), cols = columns(next), s = slots.findIndex((c) => c?.id === id);
      const prev = s > 0 ? slots.slice(0, s).reverse().find(Boolean) : null;
      const after = s >= 0 ? slots.slice(s + 1).find(Boolean) : null;
      const other = prev ? `to the right of ${name(prev)}` : after ? `to the left of ${name(after)}` : n > 1 && s >= 0 ? `into column ${s + 1}` : "into the only pane";
      return `${other}. ${panes(cols.length)}.`;
    };

    switch (a.kind) {
      case "resize": case "resizeTo": case "restore": {
        const focus = a.grip === "dock" ? dockOf(l) : visible(l)[a.grip];
        const f = focus ? { itemId: focus.id } : null;
        if (a.kind === "restore") {
          const next = a.grip === "dock" ? setDockHeight(l, clampDock(a.sizes[0] ?? DEFAULT_DOCK, env.areaHeight())) : applyWidths(l, columns(l).map((_, k) => a.sizes[k] ?? a.sizes[a.sizes.length - 1] ?? MIN_PANE));
          env.commit(next);
          return { ok: true, announce: `Size restored. ${value(a.grip).text}.`, focus: f };
        }
        let snap: SnapPoint | undefined;
        if (a.kind === "resizeTo") { const pts = snapPoints(a.grip); snap = pts.reduce<SnapPoint | undefined>((b, p) => (!b || Math.abs(p.px - a.snap) < Math.abs(b.px - a.snap) ? p : b), undefined); }
        else if (a.step === "snap") snap = nextSnap(a.grip, a.dir);
        const step = a.kind === "resize" ? a.dir * FINE_STEP : 0;
        env.commit(place(a.grip, snap ? snap.px : current(a.grip) + step));
        const text = value(a.grip).text;
        return { ok: true, announce: snap ? `Snapped to ${snap.label}. ${text}.` : `${text}.`, focus: f };
      }
      case "attachBeside": {
        const it = item!;
        if (it.slot === "pane") {
          const id = env.openBeside!(it, a.side);
          if (!id) return { ok: false, announce: `Cannot attach: ${name(it)} could not be opened again.`, focus: stay };
          const now = env.layout();
          return { ok: true, announce: `${name(it)} opened ${where(now, id)}`, focus: findItem(now, id) ? { itemId: id } : stay };
        }
        const next = insertView(l, itemId, a.side === "left" ? 0 : columns(l).length, env.maxCols(), holds);
        return done(next, `${name(it)} moved ${where(next, itemId)}`);
      }
      case "split":
        if (a.axis === "column") return run({ kind: "attachBeside", side: "right" }, itemId);
      // falls through: a row split is "stack it in the dock"
      case "movePane": {
        const it = item!;
        const dir = a.kind === "split" ? "down" : a.dir;
        if (dir === "down") {
          const next = moveView(l, itemId, { slot: "dock" }, holds);
          return done(next, `${name(it)} stacked below ${name(columns(next)[0])}.`);
        }
        if (dir === "up") {
          const next = insertView(l, itemId, columns(l).length, env.maxCols(), holds);
          return done(next, `${name(it)} moved ${where(next, itemId)}`);
        }
        const n = Math.min(l.mode, Math.min(3, env.maxCols())) as Mode;
        const i = columnSlots(l, n).indexOf(it);
        const next = moveView(l, itemId, { slot: "pane", index: dir === "left" ? i - 1 : i + 1 });
        return done(next, `${name(it)} moved ${where(next, itemId)}`);
      }
      case "moveTo": {
        const next = moveView(l, itemId, a.target, holds);
        const it = item!;
        return done(next, a.target.slot === "dock" ? `${name(it)} stacked below ${name(columns(next)[0])}.` : a.target.slot === "sidebar-panel" ? `${name(it)} moved to the sidebar panel.` : `${name(it)} moved ${where(next, itemId)}`);
      }
      case "detach": {
        const it = item!;
        if (!env.detach!(it)) return { ok: false, announce: `Cannot detach: ${name(it)} could not be moved to a new window.`, focus: stay };
        return { ok: true, announce: `${name(it)} detached to a new window. Focus is in ${name(it)}.`, focus: { itemId, windowId: "new" } };
      }
      case "merge": {
        const it = item!;
        if (!env.merge!(it, a.into)) return { ok: false, announce: `Cannot merge: ${name(it)} could not be moved.`, focus: stay };
        return { ok: true, announce: `${name(it)} merged into ${env.windowTitle?.(a.into) ?? "the other window"}.`, focus: { itemId, windowId: a.into } };
      }
    }
  }

  return { can, run, snapPoints, sizes, value };
}
