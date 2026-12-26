// What a quick-add row says once it has run: what was made, with a way to open it, or to take a reminder back. Used by the
// palette in the window and by the main window for a row picked in the floating one, so both say the same.
import { api, explain } from "../../api/client";
import { madeParams } from "../../state/madeThing";
import { timerName } from "../../state/reminderTimersModel";
import { openUrl } from "../../state/openUrl";
import { openView, toast, type ToastItem } from "../../state/store";
import { focusFrontView } from "../focusReturn";
import { undoOf } from "./barUndo";

/** What the floating palette sends along with the action, in one small message. */
export interface QuickMade { made: string; kind: string; appId: string; /** Said at once, for something that takes a while to answer. */ starts?: string; /** The page an answer came from. */ url?: string }
export function readQuickMade(raw: unknown): QuickMade | null {
  const r = raw as Partial<QuickMade> | null | undefined;
  return r && typeof r === "object" && typeof r.made === "string" && r.made && typeof r.kind === "string" && typeof r.appId === "string" ? { made: r.made.slice(0, 400), kind: r.kind, appId: r.appId, ...(typeof r.starts === "string" && r.starts ? { starts: r.starts.slice(0, 400) } : {}), ...(typeof r.url === "string" && /^https?:\/\//i.test(r.url) && r.url.length <= 2000 ? { url: r.url } : {}) } : null;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const REMINDER_REMOVE = "platform.reminder.remove.v1", CLOCK_REMOVE = "platform.clock.remove.v1";
/** The World clock's row (palette/clockOffer.ts). */
export const CITY_MADE = "city";

/** `line`: the same for the launcher's list of changes, where the name comes first and the time is left out. */
type Notice = { text: string; line?: string; more: Pick<ToastItem, "action" | "icon" | "private" | "undo" | "ttl"> & { /** Of an Undo: `false` when it could not be done (state/launcherUndo.ts). */ onAction?: () => unknown } };
/** Say that something was begun, when its answer takes a while. */
export const sayStarts = (q: QuickMade | null | undefined): void => { if (q?.starts) toast(q.starts, { icon: "clock", private: true }); };

const WATCH_REMOVE = "browser.watch.remove.v1";
/** A page put away or watched. The page's own words are never in it: they stay with the watch. */
function linkNotice(q: QuickMade, output: unknown): Notice {
  const out = (output && typeof output === "object" ? output : {}) as { created?: unknown; alreadyTrue?: unknown; watch?: { id?: unknown; problemSays?: unknown } | null; check?: { result?: unknown } | null };
  const watch = q.kind === "watch", id = str(out.watch?.id);
  // Already watched for the same words: nothing is new, so there is nothing to take back.
  if (watch && out.created === false) return { text: "You already watch this page for that.", more: { icon: "eye", private: true } };
  const back = !watch ? undoOf(output) : id ? { action: WATCH_REMOVE, input: { id } } : null;
  const text = !watch ? q.made : out.alreadyTrue === true ? "That is so on the page already, right now." : out.check?.result === "failed" ? `${q.made} The first look did not work: ${str(out.watch?.problemSays) || "the page could not be read."} Mini tries again.` : q.made;
  return { text, line: q.made, more: { icon: watch ? "eye" : "clock", private: true, ...(back ? { action: "Undo", undo: true, onAction: () => api.invoke({ action: back.action, input: back.input }).then(
    (r) => {
      const said = r.status === "ok" ? (r.output as { undone?: unknown; removed?: unknown; message?: unknown } | null) : null, done = said?.undone === true || said?.removed === true;
      toast(str(said?.message) || (done ? "Mini stopped watching this page." : "Mini could not take that back."), { icon: done ? "check" : "warn" });
      return done;
    },
    (e) => { toast(explain(e), { icon: "warn" }); return false; },
  ) } : {}) } };
}

const GET_ACTION = "browser.page.answer.v1";
/** Long enough to be read and written down: what the page said is kept nowhere else. */
const ANSWER_MS = 60_000;
/** Why there is no answer, in the words the Browser uses (apps/browser/src/pageAnswer/core/answer.ts). */
const NOT_SAID = "The page doesn’t seem to say.", NOT_SAID_LONG = "Mini didn’t find this in the parts it read. The page is very long.";
const NOT_SURE = "Mini can’t tell which part of the page answers this.", STILL_LOADING = "The page was still loading when Mini read it. Look again in a moment.";
const AS_VISITOR = "Mini read the page without signing in, so it may see less than you do.";
/**
 * The one thing that was asked of a page: the page's own words, in quotes so they are never read as Mini's, or that it does not say.
 * When Mini cannot find it by itself the notice offers the AI service, and its press is the yes to send the page's text there.
 */
function answerSaid(q: QuickMade, output: unknown, allowed: boolean): Notice {
  const out = (output && typeof output === "object" ? output : {}) as { needs?: unknown; answer?: { says?: unknown; parts?: unknown; partly?: unknown; late?: unknown } | null; visitor?: unknown };
  const url = q.url ?? "";
  if (out.needs === "model") return allowed || !url ? { text: "Mini needs an AI service to find this. Add one in Settings › Agent › Models, then try again.", more: { icon: "info", private: true } }
    : { text: `Mini can’t find “${cut(q.made, 60)}” by itself. Your AI service can read the page’s text and look for it.`, more: { icon: "info", private: true, ttl: ANSWER_MS, action: "Use my AI service", onAction: () => {
      sayStarts(q);
      return api.invoke({ action: GET_ACTION, input: { url, ask: q.made, allowModel: true } }).then(
        (r) => { if (r.status !== "ok") { toast("Mini could not read the page.", { icon: "warn" }); return; } const n = answerSaid(q, r.output, true); toast(n.text, { ...n.more, onAction: () => void n.more.onAction?.() }); },
        (e) => { toast(explain(e), { icon: "warn" }); },
      );
    } } };
  const parts = (Array.isArray(out.answer?.parts) ? out.answer.parts : []).flatMap((p: { text?: unknown } | null) => (str(p?.text) ? [str(p?.text).replace(/[“”]/g, '"')] : []));
  const text = out.answer?.says === "found" && parts.length ? `${cut(q.made, 60)}: “${cut(parts.join(", "), 240)}”` : [out.answer?.says === "none" ? (out.answer.partly === true ? NOT_SAID_LONG : NOT_SAID) : out.answer?.late === true ? STILL_LOADING : NOT_SURE, ...(out.visitor === true && !out.answer?.partly && !out.answer?.late ? [AS_VISITOR] : [])].join(" ");
  return { text, more: { icon: "search", private: true, ttl: ANSWER_MS, ...(url ? { action: "Open the page", onAction: () => { openUrl(url); } } : {}) } };
}
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** The notice for the action's answer: its text, and `toast`'s own options for it. */
export function madeNotice(q: QuickMade, output: unknown): Notice {
  const out = (output && typeof output === "object" ? output : {}) as { created?: unknown; message?: unknown; id?: unknown; text?: unknown; cities?: unknown };
  // What was done with a link (linkChoices.ts).
  if (q.kind === "link" || q.kind === "watch") return linkNotice(q, output);
  if (q.kind === "answer") return answerSaid(q, output, false);
  // Schedule answers in words when it added nothing: that time has passed, or it is there already.
  if (out.created === false) return { text: str(out.message) || "Nothing was added.", more: { icon: "info", private: true } };
  if (q.kind === "reminder" && str(out.text) && str(out.id)) {
    const id = str(out.id);
    return { text: q.made, line: / timer is up$/.test(str(out.text)) ? `Started “${timerName(str(out.text))}”` : `Set the reminder “${timerName(str(out.text))}”`, more: { icon: "bell", private: true, action: "Undo", undo: true, onAction: () => api.invoke({ action: REMINDER_REMOVE, input: { id } }).then(
      (r) => { if (r.status === "ok") { toast("Took the reminder off.", { icon: "check" }); return true; } toast("Mini could not take the reminder off.", { icon: "warn" }); return false; },
      (e) => { toast(explain(e), { icon: "warn" }); return false; },
    ) } };
  }
  // The city that was added is the last of the list the World clock answers with.
  const city = q.kind === CITY_MADE && Array.isArray(out.cities) ? (out.cities as { zone?: unknown; label?: unknown }[]).at(-1) : undefined;
  if (city && str(city.zone)) {
    const input = { zone: str(city.zone), label: str(city.label) };
    return { text: q.made, more: { icon: "globe", private: true, action: "Undo", undo: true, onAction: () => api.invoke({ action: CLOCK_REMOVE, input }).then(
      (r) => { if (r.status === "ok") { toast(`${input.label} is off the World clock.`, { icon: "check" }); return true; } toast("Mini could not take the city off.", { icon: "warn" }); return false; },
      (e) => { toast(explain(e), { icon: "warn" }); return false; },
    ) } };
  }
  // What else Schedule has to say: a reminder there needs its setting on, and an event may still be waiting to be saved.
  const said = str(out.message).replace(/^Added\.\s*/, "").split(/(?<=\.)\s+/).filter((s) => s && (q.kind === "reminder" || !/^Turn on\b/.test(s))).join(" ");
  const params = madeParams(q.appId, output);
  return { text: said && out.created ? `${q.made} ${said}` : q.made, line: q.made.replace(/^(Added “.+” to your calendar) for .*$/, "$1"), more: { icon: "check", private: true, action: "Open", onAction: () => { openView({ appId: q.appId, ...(params ? { params } : {}) }); focusFrontView(); } } };
}
