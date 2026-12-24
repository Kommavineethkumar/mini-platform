// The Focus widget (CONTRACT § 3.7), pure: a ring with the time left and the timer's own buttons while a block is on; when none
// is, today's focused minutes and one press to start. What a running block is about never gets here: only times and counts do. What
// the person chose to start from it ("Choose what it shows…") does, in `chosen` and in the button's own input, which are left out
// wherever the widget is not shown in full.
// `markdown` stays beside every kind: Recipes and the Dashboard's briefing read these words.
import type { WidgetChoice, WidgetDays } from "@mini/types";
import { extendProblem, MORE_MIN } from "./moreTime";

export interface FocusWidgetInput {
  status: "active" | "paused" | "idle";
  remainingSeconds: number;
  /** When the running block ends (ms): Mini counts the widget down to it by itself. */
  endsAt?: number;
  plannedMin: number;
  /** Minutes of the blocks finished today. */
  todayMinutes: number;
  /** The last 7 days, shown while no block is on: then the time left is the one thing to see. */
  days?: WidgetDays;
  presets: readonly { minutes: number }[];
  /** The workspace this was read in: a press made after a switch is refused instead of changing the other timer. */
  workspace?: string;
  /** What the person set this one to start: one length, and what the block is for. */
  start?: StartChoice;
}
export interface StartChoice { minutes?: number; about?: string }
const ABOUT_MAX = 200;

/** The choices as the placement keeps them: a length written as text, and words. Anything else counts as nothing chosen. */
export function startChoice(input: { length?: unknown; about?: unknown } | undefined, min: number, max: number): StartChoice {
  const minutes = typeof input?.length === "string" && /^\d{1,3}$/.test(input.length) ? Number(input.length) : 0;
  const about = typeof input?.about === "string" && input.about.length <= ABOUT_MAX ? input.about.trim() : "";
  return { ...(minutes >= min && minutes <= max ? { minutes } : {}), ...(about ? { about } : {}) };
}

/** The lengths to choose from, shortest first: each of the person's own once, by the name they gave it. */
export function lengthChoices(presets: readonly { title: string; minutes: number }[], chosen?: number): WidgetChoice[] {
  const all = new Map([...(chosen ? [[chosen, ""] as const] : []), ...presets.map((p) => [p.minutes, p.title.trim()] as const)]);
  return [...all].sort((a, b) => a[0] - b[0]).map(([n, title]) => ({ value: String(n), label: minutesText(n), ...(title ? { hint: title } : {}) }));
}

/** What a block may be for: what the last ones were, each once, newest first, and the one chosen now. */
export function aboutChoices(titles: readonly string[], chosen?: string): WidgetChoice[] {
  const all = [...(chosen ? [chosen] : []), ...titles.map((t) => t.trim()).filter((t) => t && t.length <= ABOUT_MAX)];
  return [...new Set(all)].slice(0, 50).map((t) => ({ value: t, label: t }));
}

/** Most "Start" buttons shown when nothing is running. */
const STARTS = 2;
const USUAL_MIN = 25;

/** 45 → "45 min", 60 → "1 h", 80 → "1 h 20 min". */
export function minutesText(min: number): string {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}

/** The lengths to offer, each once: the usual 25 minutes first when it is a preset, then the shortest that are longer, then the rest. */
export function startLengths(presets: readonly { minutes: number }[]): number[] {
  const all = [...new Set(presets.map((p) => p.minutes))].sort((a, b) => a - b);
  const first = all.includes(USUAL_MIN) ? USUAL_MIN : all[0] ?? USUAL_MIN;
  return [first, ...all.filter((n) => n > first), ...all.filter((n) => n < first)].slice(0, STARTS);
}

export function focusWidget(w: FocusWidgetInput) {
  const base = { title: "Focus", private: true };
  const here = w.workspace ? { expectedWorkspace: w.workspace } : {};
  if (w.status === "idle") {
    // Set to one length or one thing to focus on: one button, for just that.
    const { minutes: one, about } = w.start ?? {}, lengths = startLengths(w.presets);
    const idle = {
      ...base, markdown: "Focus · Idle", ...(w.days ? { days: w.days } : {}), ...(one || about ? { chosen: { text: [about, one ? minutesText(one) : ""].filter(Boolean).join(", ") } } : {}),
      actions: (one ? [one] : about ? lengths.slice(0, 1) : lengths).map((minutes, i) => ({
        id: "focus.session.start.v1", label: `Start ${minutes} min`, ...(i ? {} : { icon: "play" }), input: { minutes, ...(about ? { title: about } : {}), ...here },
        done: `Focus started, ${minutes} min`, undo: { id: "focus.session.cancel.v1", input: here },
      })),
    };
    const today = minutesText(w.todayMinutes);
    if (w.todayMinutes > 0) {
      const value = w.todayMinutes < 60 ? { value: w.todayMinutes, unit: "min" } : { value: today };
      return { ...idle, kind: "metric" as const, ...value, caption: "focused today", glance: { text: `${today} today`, icon: "clock" } };
    }
    return { ...idle, kind: "empty" as const, empty: { text: "No focus block is running." }, glance: { text: "Not started", icon: "clock" } };
  }
  const paused = w.status === "paused";
  const left = Math.ceil(w.remainingSeconds / 60);
  const text = paused ? `Paused, ${left} min left` : `${left} min left`;
  const finish = { id: "focus.session.complete.v1", label: "Finish", input: here, done: "Focus block finished" };
  const more = {
    id: "focus.session.extend.v1", label: `Add ${MORE_MIN} min`, input: { minutes: MORE_MIN, ...here },
    done: `${MORE_MIN} minutes added`, undo: { id: "focus.session.extend.v1", input: { minutes: -MORE_MIN, ...here } },
  };
  return {
    ...base, kind: "progress" as const, markdown: `Focus · ${left}m left`, subtitle: text, ...(!paused && w.endsAt ? { endsAt: w.endsAt } : {}),
    progress: { value: Math.max(0, w.plannedMin - left), max: w.plannedMin, label: text },
    actions: [
      paused ? { id: "focus.session.resume.v1", label: "Resume", icon: "play", input: here } : { id: "focus.session.pause.v1", label: "Pause", icon: "pause", input: here },
      ...(extendProblem(MORE_MIN, w.plannedMin, w.remainingSeconds * 1000) ? [] : [more]),
      finish,
    ],
    glance: { text, icon: "clock" },
  };
}
