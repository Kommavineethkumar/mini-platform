// "Show my focus timer" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): the block that
// is on, with pause and finish, or the lengths to start one with. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer } from "@mini/types";
import { extendProblem, MORE_MIN } from "./moreTime";

export interface FocusNow { status: "active" | "paused" | "idle"; title: string; minutesLeft: number; plannedMinutes: number; todayCount: number }

/** One line without control characters, at most `max` long: what a row may hold. */
const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);
const OPEN: LauncherAction = { do: "open", title: "Open Focus", icon: "clock", view: "main" };
const PRESETS_MAX = 50;
/** Seconds between two looks at the clock while the screen is open: it says minutes. */
const CLOCK_EVERY = 30;

export function focusScreen(now: FocusNow, presets: readonly { title: string; minutes: number }[]): LauncherAnswer {
  if (now.status === "idle") {
    return {
      screen: "list", placeholder: "Pick a length",
      items: presets.slice(0, PRESETS_MAX).map((p, i) => ({
        id: `p${i}`, title: `${p.minutes} minutes`, subtitle: oneLine(p.title, 200) || "Focus block", icon: "clock", keywords: ["start", "focus"],
        actions: [{ do: "run", title: "Start focus block", icon: "play", action: "focus.session.start.v1", input: { title: oneLine(p.title, 200), minutes: p.minutes }, after: "refresh" }, OPEN],
      })),
      empty: { title: "No lengths saved", text: "Add one in Focus." },
    };
  }
  const paused = now.status === "paused";
  return {
    screen: "detail", ...(paused ? {} : { refreshEvery: CLOCK_EVERY }), heading: paused ? `Paused, ${now.minutesLeft} min left` : `${now.minutesLeft} min left`,
    facts: [...(oneLine(now.title, 200) ? [{ label: "Working on", value: oneLine(now.title, 200) }] : []), { label: "Length", value: `${now.plannedMinutes} min` }, { label: "Finished today", value: String(now.todayCount) }],
    actions: [
      paused
        ? { do: "run", title: "Resume focus block", icon: "play", action: "focus.session.resume.v1", after: "refresh" }
        : { do: "run", title: "Pause focus block", icon: "pause", action: "focus.session.pause.v1", after: "refresh" },
      ...(extendProblem(MORE_MIN, now.plannedMinutes, now.minutesLeft * 60_000) ? [] : [{ do: "run", title: `Add ${MORE_MIN} minutes`, icon: "plus", action: "focus.session.extend.v1", input: { minutes: MORE_MIN }, after: "refresh" } satisfies LauncherAction]),
      { do: "run", title: "Finish now", icon: "check", key: "Mod+Shift+F", action: "focus.session.complete.v1", after: "refresh" },
      OPEN,
      { do: "run", title: "Stop without keeping it", icon: "stop", tone: "danger", action: "focus.session.cancel.v1", after: "refresh" },
    ],
  };
}
