// The buttons, ticks and box of a widget under an answer (ui/LiveCard.tsx). A press is the person's: it runs without the agent's task,
// so it is never a step of a run, and Mini's own rules and approvals decide about it as for a press on the Dashboard. Only an action
// that the widget's own app declares runs.
import type { ActionInfo } from "../core/types";
import { errMessage } from "../core/session";
import { toast, toastError } from "./common";
import type { Controller } from "./controller";

interface Back { id: string; input?: unknown }
/** The parts of a widget's button (`WidgetAction`, docs/CONTRACT.md § 3.7) that a press needs. */
export interface LivePress extends Back { done?: string; undo?: Back }
const WAITING = "Waiting for your approval in Requests.";

/** What takes the press back: what the action answered (`undo: {action, input}`), held to the same app and never something sent out of Mini, else the button's own, as in the shell (state/widgetButton.ts). `undo: null`: nothing changed. */
export function undoFor(output: unknown, press: LivePress, app: string, actions: readonly Pick<ActionInfo, "id" | "appId" | "sideEffect">[]): Back | undefined {
  const said = output && typeof output === "object" ? (output as { undo?: unknown }).undo : undefined;
  if (said === null) return undefined;
  const u = said as { action?: unknown; input?: unknown } | undefined;
  const id = u && typeof u === "object" && typeof u.action === "string" ? u.action : undefined;
  const own = (back: Back) => actions.find((a) => a.id === back.id && a.appId === app);
  const answered = id ? own({ id }) : undefined;
  if (id && answered && answered.sideEffect !== "external") return { id, input: u?.input };
  return press.undo && own(press.undo) ? press.undo : undefined;
}

/** Run it and say how it ended, with Undo when there is a way back. Answers whether it ran. */
export async function pressLive(c: Pick<Controller, "mini" | "state" | "set">, app: string, a: LivePress, again: () => void): Promise<boolean> {
  const actions = c.state.actions;
  if (!actions.some((x) => x.id === a.id && x.appId === app)) { toastError(c, "That button is not one of the app's own, so Mini did not run it."); return false; }
  try {
    const r = await c.mini.invoke(a.id, a.input ?? {});
    if (r.status === "denied") { toastError(c, r.error.message); return false; }
    if (r.status === "pending") { toast(c, WAITING); return true; }
    again();
    if (!a.done) return true;
    const back = undoFor(r.output, a, app, actions);
    if (!back) { toast(c, a.done); return true; }
    c.set({ undoNote: { id: Date.now(), text: a.done, undo: async () => {
      const u = await c.mini.invoke(back.id, back.input ?? {});
      if (u.status === "denied") throw new Error(u.error.message);
      again();
      return u.status === "pending" ? WAITING : undefined;
    } } });
    return true;
  } catch (e) { toastError(c, errMessage(e)); return false; }
}
