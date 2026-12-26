// What a person does with stacks on the open board (autoStack.ts): making one, changing what it keeps, taking it apart, and stepping an
// item along it. Each is one write, so one undo step, and the items glide to their places. The commands of the command menu are here too.
import { useEffect, useRef } from "preact/hooks";
import { canStack, isStack, itemsOf, looseOps, makeStack, plainOps, stackOps, stackWords, stepInStack, type StackDir } from "./autoStack";
import { commands, needsEditable, type CommandContext } from "./commands";
import type { DocOp, ShapeId } from "./model";
import type { Layout } from "./spatial";
import type { StackActs } from "./StackTools";

export interface StacksHost {
  layout(): Layout;
  selection(): readonly ShapeId[];
  /** Whether the board can be changed now: not read only, and nothing in hand. */
  ready(): boolean;
  nextId(): ShapeId;
  fits(n: number): boolean;
  commit(ops: DocOp[]): boolean;
  glide(ids: readonly ShapeId[]): void;
  /** Set while a write brings its own glide, so the one that every change to a stack gets is left out. */
  quiet: { current: boolean };
  arrive(id: ShapeId): void;
  select(ids: ShapeId[]): void;
  /** The change that is only drawn (useDrawLoop.ts). */
  tried: { current: DocOp[] | null };
  repaint(): void;
  say(text: string): void;
  tell(text: string): void;
  nameOf(id: ShapeId): string;
}

export interface Stacks extends StackActs {
  /** Makes the selection a stack; without a way to run, the way it stands. */
  make(dir?: StackDir): void;
  /** What the selection could become: "make", or "loose" for one stack. */
  can(): "make" | "loose" | null;
  /** Shift+A: false when the selection can't be a stack, so the key is left to others. */
  key(): boolean;
  /** An arrow key on items of a stack: true when it was the stack's. */
  step(ids: readonly ShapeId[], dx: number, dy: number): boolean;
}

export function useStacks(host: StacksHost): Stacks {
  const h = useRef(host);
  h.current = host;
  const moved = (ids: readonly ShapeId[], ops: DocOp[]): boolean => {
    const { quiet, glide, commit } = h.current;
    glide(ids);
    quiet.current = true;
    try { return commit(ops); } finally { quiet.current = false; }
  };
  const itemsIn = (ids: readonly ShapeId[]): ShapeId[] => { const { doc, tree } = h.current.layout(); return ids.flatMap((id) => itemsOf(doc, tree, id)); };
  const make = (dir?: StackDir) => {
    const { ready, layout, selection, nextId, fits, arrive, select, say, tell } = h.current, ids = selection();
    if (!ready()) return;
    const now = layout(), made = makeStack(now, ids, nextId(), dir);
    if (!made) { tell(ids.some((id) => isStack(now.doc.get(id))) ? "This is a stack already." : "Select two or more shapes, or a frame, to make a stack."); return; }
    const fresh = !now.doc.has(made.id);
    if (fresh && !fits(1)) return;
    if (!moved(fresh ? ids : itemsIn(ids), made.ops)) return;
    if (fresh) arrive(made.id);
    select([made.id]);
    const after = layout();
    say(`${stackWords(after.doc, after.tree, made.id)}.`);
  };
  const loose = (id: ShapeId) => {
    const { ready, layout, commit, select, say, nameOf } = h.current;
    if (!ready()) return;
    const { ops, kept } = looseOps(layout(), id), name = nameOf(id);
    if (!ops.length || !commit(ops)) return;
    select(kept);
    say(`${name} is loose items again, where they were. Undo makes it a stack.`);
  };
  const plain = (ids: readonly ShapeId[]) => {
    const { ready, layout, commit, say } = h.current, ops = plainOps(layout().doc, ids);
    if (ready() && ops.length && commit(ops)) say("A plain frame now. Its items stay where you put them.");
  };
  const set: StackActs["set"] = (ids, change) => {
    const { ready, layout, say } = h.current, { doc, tree } = layout(), ops = ready() ? stackOps(doc, tree, ids, change) : [];
    if (!ops.length || !moved(itemsIn(ids), ops)) return;
    const [id, more] = ids, now = layout();
    if (id !== undefined && more === undefined) say(change.pad !== undefined ? `Padding ${change.pad}.` : `${stackWords(now.doc, now.tree, id)}.`);
  };
  const step: Stacks["step"] = (ids, dx, dy) => {
    const { ready, layout, say, nameOf } = h.current, now = layout(), to = ready() ? stepInStack(now, ids, dx, dy) : null, [id] = ids;
    if (!to || id === undefined) return false;
    if (to.ops.length) { const home = now.tree.parents.get(id); moved(home && home !== "root" ? itemsIn([home]) : [], to.ops); }
    say(`${ids.length === 1 ? nameOf(id) : `${ids.length} items`}, place ${to.place} of ${to.of}.`);
    return true;
  };
  const attempt = (ops: DocOp[] | null) => { const { tried, repaint } = h.current; if (tried.current === ops) return; tried.current = ops; repaint(); };
  const can = () => { const { layout, selection } = h.current, now = layout(), ids = selection(), [one] = ids; return ids.length === 1 && isStack(now.doc.get(one as ShapeId)) ? "loose" : canStack(now, ids) ? "make" : null; };
  const key = () => { if (can() !== "make") return false; make(); return true; };
  const acts = useRef({ make, loose, plain, can });
  acts.current = { make, loose, plain, can };
  useEffect(() => {
    const ok = (ctx: CommandContext) => !ctx.presenting && needsEditable(ctx), words = ["stack", "auto layout", "arrange", "spacing", "flex"];
    const isOne = (ctx: CommandContext) => ok(ctx) && acts.current.can() === "loose";
    const made = (dir: StackDir, more: string[]) => commands.register({ id: `stack.${dir}`, label: `Stack in a ${dir}`, keywords: [...words, ...more], enabled: (ctx) => ok(ctx) && acts.current.can() === "make", run: () => acts.current.make(dir) });
    const undo = [
      commands.register({ id: "stack.make", label: "Make a stack", shortcut: "Shift+A", keywords: [...words, "row", "column", "grid"], enabled: (ctx) => ok(ctx) && acts.current.can() === "make", run: () => acts.current.make() }),
      made("row", ["horizontal", "side by side"]), made("column", ["vertical", "list"]), made("grid", ["tiles", "cards"]),
      commands.register({ id: "stack.loose", label: "Turn stack back into loose items", keywords: [...words, "ungroup", "unstack", "take apart"], enabled: isOne, run: () => { const [id] = h.current.selection(); if (id) acts.current.loose(id); } }),
      commands.register({ id: "stack.plain", label: "Keep stack as a plain frame", keywords: [...words, "stop arranging"], enabled: isOne, run: () => acts.current.plain(h.current.selection()) }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);
  return { make, loose, plain, set, step, attempt, can, key };
}
