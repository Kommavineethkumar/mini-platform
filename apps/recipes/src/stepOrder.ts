// Moving, copying and taking out a recipe's steps in the editor. A step may use the result of another by its place
// (`{{steps.0.output.text}}`), so whenever places change, every step and the agent's text are rewritten to keep pointing at
// the same step. A step that now runs before the one it needs, or whose step is gone, is told so (`pathProblem`, stepWords.ts).
//
// Pure: no DOM, nothing stored.
import { rewriteSteps } from "./stepWords";

/** A step as the editor holds it (`StepDraft`, ui/Editor.tsx), as far as this cares. */
export interface PlacedStep { input: string; each?: string; when?: { value: string; than?: number | string }; bot?: { extra: Record<string, unknown> } }

export type Change = { kind: "up" | "down" | "copy" | "remove"; at: number };

/** Where each step comes from after a change: old places in their new order. Undefined when there is nothing to do. */
export function orderAfter(count: number, { kind, at }: Change): number[] | undefined {
  if (at < 0 || at >= count) return undefined;
  const order = Array.from({ length: count }, (_, i) => i);
  if (kind === "remove") return order.filter((i) => i !== at);
  if (kind === "copy") return [...order.slice(0, at + 1), at, ...order.slice(at + 1)];
  const to = kind === "up" ? at - 1 : at + 1;
  if (to < 0 || to >= count) return undefined;
  order.splice(to, 0, ...order.splice(at, 1));
  return order;
}

/** The steps and the agent's text in a new order. A step taken twice is a copy: what used it goes on using the first. */
export function reorder<T extends PlacedStep>(steps: readonly T[], prompt: string, order: readonly number[]): { steps: T[]; prompt: string } {
  // A place that was never a step points nowhere before and after: it is left as written.
  const to = (old: number) => { const now = order.indexOf(old); return old >= steps.length ? old : now < 0 ? undefined : now; };
  const move = (text: string) => rewriteSteps(text, to);
  return {
    steps: order.flatMap((old) => {
      const s = steps[old];
      if (!s) return [];
      const input = move(s.input), extra = s.bot && JSON.stringify(s.bot.extra), moved = extra && move(extra);
      return [{ ...s, input, ...(s.each ? { each: move(s.each) } : {}), ...(s.when ? { when: { ...s.when, value: move(s.when.value), ...(typeof s.when.than === "string" ? { than: move(s.when.than) } : {}) } } : {}), ...(s.bot && moved !== extra ? { bot: { ...s.bot, extra: JSON.parse(moved ?? "{}") as Record<string, unknown> } } : {}) }];
    }),
    prompt: move(prompt),
  };
}
