// What other parts of Mini show: the widget and the launcher's "Find a countdown". Data only: Mini draws it. Pure.
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { fold, type Row } from "./core";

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

export function findScreen(rows: readonly Row[], query: string): LauncherAnswer {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hits = rows.filter((r) => { const f = fold(`${r.name} ${r.note ?? ""}`); return words.every((w) => f.includes(w)); });
  return {
    screen: "list", placeholder: "Find a countdown", search: "app",
    items: hits.slice(0, ROWS_MAX).map((r) => ({
      id: r.id, title: r.name, subtitle: `${amount(r)} · ${r.when}`, icon: "cal",
      detail: { ...(r.note ? { text: r.note } : {}), facts: [{ label: capital(r.group === "coming" ? "to go" : r.group === "since" ? "so far" : "passed"), value: amount(r) }, { label: "Day", value: r.when }] },
      actions: [{ do: "open", title: "Open in Countdowns", icon: "right", view: "main", params: { countdown: r.id } }, { do: "copy", title: "Copy as text", icon: "copy", text: r.text }],
    })),
    empty: { title: "No countdown found", text: "Try part of its name, or a word from its note." },
  };
}
