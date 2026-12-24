// A stand-in for the SDK with the four parts Together uses: invoke, the context, whether the view is on screen, and openView.
import { vi } from "vitest";
import { board, schedule } from "./togetherPeople";

type Fn = (v?: unknown) => void;
const active = new Set<Fn>(), context = new Set<Fn>();
export const state = { visible: true, answers: {} as Record<string, (input: Record<string, unknown>) => unknown> };
const TEAM = { account: "a1", org: "o1", workspace: "w1" };
export const invoke = vi.fn(async (action: string, input: Record<string, unknown>) => {
  const out = await state.answers[action]?.(input);
  if (out === undefined) throw Object.assign(new Error(`No installed app provides ${action} here.`), { code: "not_found" });
  return out && typeof out === "object" && "status" in out ? out : { status: "ok", output: out };
});
export const openView = vi.fn();
export const mini = {
  invoke, context: { ...TEAM } as Record<string, string>,
  get visible() { return state.visible; },
  onActive: (cb: Fn) => { active.add(cb); cb(state.visible); return () => { active.delete(cb); }; },
  on: (_: string, cb: Fn) => { context.add(cb); return () => { context.delete(cb); }; },
  ui: { openView, toastError: vi.fn() },
};
export const asked = (action: string) => invoke.mock.calls.filter(([a]) => a === action).map(([, input]) => input);
export const show = (on: boolean) => { state.visible = on; for (const cb of [...active]) cb(on); };
export const move = (workspace: string) => { mini.context = { ...TEAM, workspace }; for (const cb of [...context]) cb(mini.context); };
export const reset = () => {
  invoke.mockClear(); openView.mockReset(); active.clear(); context.clear(); state.visible = true; mini.context = { ...TEAM };
  state.answers = { "schedule.events.list.v1": () => schedule(), "notes.search.v1": () => ({ notes: [] }), "teamboard.tasks.list.v1": () => board() };
};
export const listeners = () => active.size + context.size;
