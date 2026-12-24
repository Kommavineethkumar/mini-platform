// What a quick-add row says once it has run: what was made, with a way to open it, or to take a reminder back. Used by the
// palette in the window and by the main window for a row picked in the floating one, so both say the same.
import { api, explain } from "../../api/client";
import { madeParams } from "../../state/madeThing";
import { openView, toast, type ToastItem } from "../../state/store";
import { focusFrontView } from "../focusReturn";
import { undoOf } from "./barUndo";

/** What the floating palette sends along with the action, in one small message. */
export interface QuickMade { made: string; kind: string; appId: string }
export function readQuickMade(raw: unknown): QuickMade | null {
  const r = raw as Partial<QuickMade> | null | undefined;
  return r && typeof r === "object" && typeof r.made === "string" && r.made && typeof r.kind === "string" && typeof r.appId === "string" ? { made: r.made.slice(0, 400), kind: r.kind, appId: r.appId } : null;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const REMINDER_REMOVE = "platform.reminder.remove.v1", CLOCK_REMOVE = "platform.clock.remove.v1";
/** The World clock's row (palette/clockOffer.ts). */
export const CITY_MADE = "city";

/** The notice for the action's answer: its text, and `toast`'s own options for it. */
export function madeNotice(q: QuickMade, output: unknown): { text: string; more: Pick<ToastItem, "action" | "onAction" | "icon" | "private" | "undo"> } {
  const out = (output && typeof output === "object" ? output : {}) as { created?: unknown; message?: unknown; id?: unknown; text?: unknown; cities?: unknown };
  // A link that was put away (linkChoices.ts): its app names what takes it back.
  if (q.kind === "link") {
    const back = undoOf(output);
    return { text: q.made, more: { icon: "clock", private: true, ...(back ? { action: "Undo", undo: true, onAction: () => {
      void api.invoke({ action: back.action, input: back.input }).then(
        (r) => { const said = r.status === "ok" ? (r.output as { undone?: unknown; message?: unknown } | null) : null; toast(str(said?.message) || "Mini could not take that back.", { icon: said?.undone === true ? "check" : "warn" }); },
        (e) => toast(explain(e), { icon: "warn" }),
      );
    } } : {}) } };
  }
  // Schedule answers in words when it added nothing: that time has passed, or it is there already.
  if (out.created === false) return { text: str(out.message) || "Nothing was added.", more: { icon: "info", private: true } };
  if (q.kind === "reminder" && str(out.text) && str(out.id)) {
    const id = str(out.id);
    return { text: q.made, more: { icon: "bell", private: true, action: "Undo", undo: true, onAction: () => {
      void api.invoke({ action: REMINDER_REMOVE, input: { id } }).then(
        (r) => { if (r.status === "ok") toast("Took the reminder off.", { icon: "check" }); else toast("Mini could not take the reminder off.", { icon: "warn" }); },
        (e) => toast(explain(e), { icon: "warn" }),
      );
    } } };
  }
  // The city that was added is the last of the list the World clock answers with.
  const city = q.kind === CITY_MADE && Array.isArray(out.cities) ? (out.cities as { zone?: unknown; label?: unknown }[]).at(-1) : undefined;
  if (city && str(city.zone)) {
    const input = { zone: str(city.zone), label: str(city.label) };
    return { text: q.made, more: { icon: "globe", private: true, action: "Undo", undo: true, onAction: () => {
      void api.invoke({ action: CLOCK_REMOVE, input }).then(
        (r) => { if (r.status === "ok") toast(`${input.label} is off the World clock.`, { icon: "check" }); else toast("Mini could not take the city off.", { icon: "warn" }); },
        (e) => toast(explain(e), { icon: "warn" }),
      );
    } } };
  }
  // What else Schedule has to say: a reminder there needs its setting on, and an event may still be waiting to be saved.
  const said = str(out.message).replace(/^Added\.\s*/, "").split(/(?<=\.)\s+/).filter((s) => s && (q.kind === "reminder" || !/^Turn on\b/.test(s))).join(" ");
  const params = madeParams(q.appId, output);
  return { text: said && out.created ? `${q.made} ${said}` : q.made, more: { icon: "check", private: true, action: "Open", onAction: () => { openView({ appId: q.appId, ...(params ? { params } : {}) }); focusFrontView(); } } };
}
