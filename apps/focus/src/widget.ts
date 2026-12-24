// The Focus widget (CONTRACT § 3.7), pure: a ring with the time left and the timer's own buttons while a block is on; when none
// is, today's focused minutes and one press to start. What a block is about never gets here: only times and counts do.
// `markdown` stays beside every kind: Recipes and the Dashboard's briefing read these words.
import { extendProblem, MORE_MIN } from "./moreTime";

export interface FocusWidgetInput {
  status: "active" | "paused" | "idle";
  remainingSeconds: number;
  /** When the running block ends (ms): Mini counts the widget down to it by itself. */
  endsAt?: number;
  plannedMin: number;
  /** Minutes of the blocks finished today. */
  todayMinutes: number;
  presets: readonly { minutes: number }[];
  /** The workspace this was read in: a press made after a switch is refused instead of changing the other timer. */
  workspace?: string;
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
    const idle = {
      ...base, markdown: "Focus · Idle",
      actions: startLengths(w.presets).map((minutes, i) => ({
        id: "focus.session.start.v1", label: `Start ${minutes} min`, ...(i ? {} : { icon: "play" }), input: { minutes, ...here },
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
