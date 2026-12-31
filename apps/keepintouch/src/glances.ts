// What other parts of Mini show: the "Coming up" widget and the launcher's "Find a person". Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData } from "@mini/types";
import { birthdayText, byHello, COMING_DAYS, comingAll, cut, rowOf, talkFacts, type Card, type Coming, type Detail, type Note, type PersonRow } from "./core";
import { inDays, weekdayText } from "./days";

const APP = "dev.mini.keepintouch";
const DATES_SHOWN = 6;
const HELLO_SHOWN = 2;
/** The launcher asks for the next ones when it gets to the end. */
export const PAGE_ROWS = 50;
/** Characters of someone's notes beside their row; the rest is on their page. */
const NOTES_SHOWN = 1500;

export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "Saturday 2 Jan · turns 40", or "Tomorrow · turns 40". */
const comingLine = (c: Coming, today: string): string => capital([c.days < 2 ? inDays(c.date, today) : weekdayText(c.date, today), c.years, c.hint].filter(Boolean).join(" · "));

/** One line for a shared screen or the menu bar: it never holds a name. */
function glanceText(coming: readonly Coming[], hello: number, today: string): string {
  const next = coming[0];
  if (next) return `${next.kind === "birthday" ? "Birthday" : "A date"} ${inDays(next.date, today)}`;
  return hello ? `Say hello to ${hello}` : "Nothing coming up";
}

export function comingWidget(cards: readonly Card[], today: string, total: number): WidgetData {
  const coming = comingAll(cards, today, COMING_DAYS), hello = cards.filter((c) => c.every).map((c) => rowOf(c, today)).filter((r) => r.hello).sort(byHello);
  const glance = { text: glanceText(coming, hello.length, today), icon: "cal" };
  if (!coming.length && !hello.length) {
    return { kind: "empty", title: "Keep in touch", empty: { text: total ? `No birthdays or dates in the next ${COMING_DAYS} days.` : "Nobody here yet. Open Keep in touch to add someone." }, glance };
  }
  const more = coming.length > DATES_SHOWN || hello.length > HELLO_SHOWN;
  const open = (id: string) => ({ app: APP, view: "main", params: { person: id } });
  return {
    kind: "list", title: "Keep in touch", value: coming.length + hello.length, subtitle: "coming up", glance,
    items: [
      ...coming.slice(0, DATES_SHOWN).map((c, i) => ({ id: `date-${i}-${c.id}`, title: c.kind === "birthday" ? c.title : `${c.title} · ${c.name}`, subtitle: comingLine(c, today), icon: "cal", private: true, open: open(c.id) })),
      ...hello.slice(0, HELLO_SHOWN).map((r) => ({
        id: `hello-${r.id}`, title: `Say hello to ${r.name}`, subtitle: capital(talkFacts(r).join(" · ")), icon: "chat", private: true, open: open(r.id),
        action: { id: "keepintouch.talked.v1", label: "Talked today", icon: "check", input: { id: r.id, date: today }, done: "Noted that you talked today", undo: { id: "keepintouch.talked.v1", input: { id: r.id, date: today, talked: false } } },
        // The answer says how to take it back, so Undo is offered for these too.
        more: [
          { id: "keepintouch.notnow.v1", label: "Not now, for a week", icon: "clock", input: { id: r.id, for: "week" }, done: "Back in a week" },
          { id: "keepintouch.notnow.v1", label: "Not now, for a month", icon: "clock", input: { id: r.id, for: "month" }, done: "Back in a month" },
        ],
      })),
    ],
    ...(more ? { footer: { text: "All people", open: { app: APP, view: "main" } } } : {}),
  };
}

/** Most numbers, and most addresses, of one person that the command bar offers to copy. */
const COPIES = 3;
function item({ row: r, notes, phones = [], emails = [] }: { row: PersonRow; notes: readonly Note[]; phones?: readonly Detail[]; emails?: readonly Detail[] }, today: string): LauncherItem {
  const copies = (title: string, list: readonly Detail[]): LauncherAction[] => list.slice(0, COPIES).map(({ value: text, label }, i) => ({ do: "copy", title: label ? `${title} (${label})` : i ? `${title} ${i + 1}` : title, icon: "copy", text }));
  const said = (list: readonly Detail[]) => (list.length > 1 || list[0]?.label ? list.slice(0, COPIES).map((d) => `${d.value}${d.label ? ` (${d.label})` : ""}`).join(", ") : list[0]?.value ?? "");
  const facts = [["Birthday", r.birthday ? birthdayText(r.birthday, today) : ""], ["Last talked", capital(r.lastText?.replace("last talked ", "") ?? "")], ["You want to talk", capital(r.rhythm ?? "")], ["How you know them", r.how ?? ""], ["Phone", said(phones)], ["Email", said(emails)]] as const;
  return {
    id: r.id, title: r.name, icon: "user", ...(talkFacts(r).length || r.how ? { subtitle: capital(talkFacts(r).join(" · ") || (r.how ?? "")) } : {}),
    ...(r.circles ? { tags: r.circles.slice(0, 3).map((text) => ({ text })) } : {}),
    detail: { ...(notes.length ? { text: cut(notes.map((n) => n.text).join("\n"), NOTES_SHOWN) } : {}), facts: facts.filter(([, v]) => v).map(([label, value]) => ({ label, value })) },
    actions: [
      { do: "open", title: "Open in Keep in touch", icon: "right", view: "main", params: { person: r.id } },
      ...copies("Copy phone number", phones), ...copies("Copy email", emails),
      ...(r.talkedToday ? [] : [{ do: "run", title: "Talked today", icon: "check", action: "keepintouch.talked.v1", input: { id: r.id }, after: "refresh" } satisfies LauncherAction]),
    ],
  };
}

export function findScreen(people: readonly Parameters<typeof item>[0][], today: string, next?: string): LauncherAnswer {
  return {
    screen: "list", placeholder: "Find a person", search: "app", items: people.map((p) => item(p, today)), ...(next ? { next } : {}),
    empty: { title: "Nobody found", text: "Try part of a name, a group, or a word from your notes." },
  };
}
