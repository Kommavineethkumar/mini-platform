// What other parts of Mini show: the widget and the launcher's "Find a countdown". Data only: Mini draws it. Pure.
import type { LauncherAnswer, WidgetData, WidgetItem } from "@mini/types";
import type { WidgetChoice } from "@mini/types/widgetOptions";
import { fold, type Row, type Step } from "./core";
import { dateText } from "./days";
import { standingOf } from "./runs";
import { alongOf } from "./way";

export const APP = "dev.mini.countdowns";
const SHOWN = 3, ROWS_MAX = 100;
const amount = (r: Row): string => (r.unit ? `${r.count} ${r.unit}` : r.count);
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function nextWidget(rows: readonly Row[]): WidgetData {
  const coming = rows.filter((r) => r.group === "coming"), next = coming[0];
  // The glance is on a shared screen, so it never holds a name.
  if (!next) return { kind: "empty", title: "Countdowns", empty: { text: rows.length ? "Nothing is coming up." : "Nothing to count yet. Open Countdowns to add a day." }, glance: { text: "Nothing coming up", icon: "clock" } };
  // The time left stands in the title, because the small size shows nothing else of a row.
  return {
    kind: "list", title: "Countdowns", value: coming.length, subtitle: "coming up", glance: { text: `Next: ${amount(next)}`, icon: "clock" },
    items: coming.slice(0, SHOWN).map((r) => ({ id: r.id, title: `${amount(r)} · ${r.name}`, subtitle: r.when, icon: "cal", private: true, open: { app: APP, view: "main", params: { countdown: r.id } } })),
    // `value` counts them all, and Mini says how many a card has no room for.
    ...(coming.length > SHOWN ? { footer: { text: "All countdowns", open: { app: APP, view: "main" } } } : {}),
  };
}

const TICK = "countdowns.step.tick.v1", STEPS_SHOWN = 5;
const openSteps = (r: Row): Step[] => (r.group === "passed" ? [] : (r.steps ?? []).filter((s) => !s.done));
const tick = (r: Row, s: Step, done: boolean) => ({ id: TICK, input: { id: r.id, step: s.id, done } });

/** One countdown, always in view: the figure, and the steps still to do. `chosen`: the person set the card to it; else it is the next one. */
export function oneWidget(r: Row | undefined, chosen: boolean, today: string, now: number, any: boolean): WidgetData {
  const title = "One countdown";
  if (!r) return { kind: "empty", title, empty: { text: any ? "Nothing is coming up. Choose a countdown for this card." : "Nothing to count yet. Open Countdowns to add a day." }, glance: { text: "Nothing coming up", icon: "clock" } };
  const open = { app: APP, view: "main", params: { countdown: r.id } }, steps = openSteps(r), along = r.group === "coming" ? alongOf(r, today, now) : null, standing = r.group === "since" ? standingOf(r, today) : null;
  const unit = r.group === "coming" && r.unit ? `${r.unit} to go` : r.unit, base = { title, value: /^\d+$/.test(r.count) ? Number(r.count) : r.count, ...(unit ? { unit } : {}), glance: { text: r.group === "coming" ? `Next: ${amount(r)}`.slice(0, 24) : amount(r).slice(0, 24), icon: "clock" }, ...(chosen ? { chosen: { text: r.name } } : {}) };
  // The card has the name as its title once it was chosen, and else says it first.
  const said = [chosen ? "" : r.name, standing ? standing.line : r.when, along && !steps.length ? `${Math.round(along.part * 100)}% of the way` : ""].filter(Boolean).join(" · ");
  if (!steps.length) return { kind: "metric", ...base, caption: said, footer: { text: "Open", open } };
  const item = (s: Step): WidgetItem => ({ id: s.id, title: s.text, private: true, icon: "cal", ...(s.date ? { subtitle: s.date === today ? "Today" : dateText(s.date, today), ...(s.date < today ? { tint: "warn" as const } : {}) } : {}), open, action: { ...tick(r, s, true), label: "Mark done", icon: "check", done: "Marked done", undo: tick(r, s, false) } });
  return { kind: "list", ...base, subtitle: said, items: steps.slice(0, STEPS_SHOWN).map(item), footer: { text: steps.length > STEPS_SHOWN ? `${steps.length - STEPS_SHOWN} more steps` : "Open", open } };
}
const CHOICES = 100;
/** What the card can be set to, found by the words that were typed. */
export function choicesOf(rows: readonly Row[], find: string): { choices: WidgetChoice[]; more?: true } {
  const words = fold(find).split(/\s+/).filter(Boolean), hits = rows.filter((r) => words.every((w) => fold(r.name).includes(w)));
  return { choices: hits.slice(0, CHOICES).map((r) => ({ value: r.id, label: [...r.name].slice(0, 80).join(""), hint: amount(r) })), ...(hits.length > CHOICES ? { more: true as const } : {}) };
}

export function findScreen(rows: readonly Row[], query: string): LauncherAnswer {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hits = rows.filter((r) => { const f = fold(`${r.name} ${r.note ?? ""}`); return words.every((w) => f.includes(w)); });
  return {
    screen: "list", placeholder: "Find a countdown", search: "app",
    items: hits.slice(0, ROWS_MAX).map((r) => ({
      id: r.id, title: r.name, subtitle: `${amount(r)} · ${r.when}`, icon: "cal",
      detail: { ...(r.note ? { text: r.note } : {}), facts: [{ label: capital(r.group === "coming" ? "to go" : r.group === "since" ? "so far" : "passed"), value: amount(r) }, { label: "Day", value: r.when }] },
      actions: [{ do: "open", title: "Open in Countdowns", icon: "right", view: "main", params: { countdown: r.id } }, ...openSteps(r).slice(0, 1).map((s) => ({ do: "run" as const, title: `Done: ${[...s.text].slice(0, 50).join("")}`, icon: "check", action: TICK, input: tick(r, s, true).input, after: "refresh" as const })), { do: "copy", title: "Copy as text", icon: "copy", text: r.text }],
    })),
    empty: { title: "No countdown found", text: "Try part of its name, or a word from its note." },
  };
}
