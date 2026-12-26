// What a bill was before each of its last changes, so that several changes to one bill can be taken back one after another, newest
// first, and a take-back can itself be taken back. A bill put back has the number it had then, so the change before it fits again.
export const STEPS_MAX = 8;

/** `after`: the number of the change. `bill`: how it was before, null when the change added it. `gone`: the change deleted it.
 *  `undone`: it was taken back, and `now` is what it had left, null when that was nothing. */
export interface Step { after: number; bill: unknown; gone?: true; undone?: true; now?: unknown }
/** `top`: the highest number any change had, so that none is given twice. */
export interface Was { v: 1; on: string; top: number; steps: Step[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function readWas(v: unknown): Omit<Was, "v" | "on"> {
  if (!isObj(v)) return { top: 0, steps: [] };
  // Written before a taken back change was kept: the last change, and with it perhaps those before it.
  if (typeof v.after === "number") return { top: v.after, steps: [{ after: v.after, bill: v.bill ?? null }, ...(Array.isArray(v.earlier) ? v.earlier : []).flatMap((e) => (isObj(e) && typeof e.change === "number" ? [{ after: e.change, bill: e.bill ?? null }] : []))] };
  const steps = (Array.isArray(v.steps) ? v.steps : []).filter((s): s is Step & Record<string, unknown> => isObj(s) && typeof s.after === "number");
  return { top: Math.max(typeof v.top === "number" ? v.top : 0, ...steps.map((s) => s.after)), steps };
}
/** One more change, made to the bill as it stands: what was taken back before it can not be put back any more. */
export const withStep = (was: Omit<Was, "v" | "on">, step: Step, on: string): Was => ({ v: 1, on, top: Math.max(was.top, step.after), steps: [step, ...was.steps.filter((s) => !s.undone)].slice(0, STEPS_MAX) });
/** The change to take back, or with `again` the one taken back to make again. A word for why not. */
export function stepFor(was: Omit<Was, "v" | "on">, change: number | undefined, again: boolean, now: { rev: number } | null): Step | "none" | "changed" {
  // Without its number, only a change just made is meant, never the one before a change that was taken back.
  const s = change !== undefined ? was.steps.find((x) => x.after === change) : again ? was.steps.find((x) => x.undone) : was.steps[0];
  if (!s) return change !== undefined && was.steps.length ? "changed" : "none";
  if (!!s.undone !== again) return "none";
  const before = isObj(s.bill) && typeof s.bill.rev === "number" ? s.bill.rev : null;
  const fits = again ? (now ? now.rev === before : s.bill === null) : now ? now.rev === s.after && !s.gone : s.gone || s === was.steps[0];
  return fits ? s : "changed";
}
/** The same steps with this one turned round: `now` is what stood until this moment. */
export const turned = (was: Omit<Was, "v" | "on">, step: Step, now: unknown, on: string): Was => ({
  v: 1, on, top: was.top,
  steps: was.steps.map((s) => { if (s !== step) return s; const { undone, now: _left, ...rest } = s; return undone ? rest : { ...rest, undone: true, now }; }),
});
