// What other parts of Mini show: the "Coming up" widget and the launcher's "Find a person". Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData } from "@mini/types";
import { birthdayText, byHello, COMING_DAYS, comingAll, cut, rowOf, talkFacts, type Card, type Coming, type Note, type PersonRow } from "./core";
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
  const more = Math.max(0, coming.length - DATES_SHOWN) + Math.max(0, hello.length - HELLO_SHOWN);
  const open = (id: string) => ({ app: APP, view: "main", params: { person: id } });
  return {
    kind: "list", title: "Keep in touch", unit: "coming up", subtitle: coming.length ? `${coming.length} ${coming.length === 1 ? "date" : "dates"} in the next ${COMING_DAYS} days` : `No dates in the next ${COMING_DAYS} days`, glance,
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
    ...(more ? { footer: { text: `${more} more`, open: { app: APP, view: "main" } } } : {}),
  };
}

function item({ row: r, notes, phone, email }: { row: PersonRow; notes: readonly Note[]; phone?: string; email?: string }, today: string): LauncherItem {
  const copy = (title: string, text?: string): LauncherAction[] => (text ? [{ do: "copy", title, icon: "copy", text }] : []);
  const facts = [["Birthday", r.birthday ? birthdayText(r.birthday, today) : ""], ["Last talked", capital(r.lastText?.replace("last talked ", "") ?? "")], ["You want to talk", capital(r.rhythm ?? "")], ["How you know them", r.how ?? ""], ["Phone", phone ?? ""], ["Email", email ?? ""]] as const;
  return {
    id: r.id, title: r.name, icon: "user", ...(talkFacts(r).length || r.how ? { subtitle: capital(talkFacts(r).join(" · ") || (r.how ?? "")) } : {}),
    ...(r.circles ? { tags: r.circles.slice(0, 3).map((text) => ({ text })) } : {}),
    detail: { ...(notes.length ? { text: cut(notes.map((n) => n.text).join("\n"), NOTES_SHOWN) } : {}), facts: facts.filter(([, v]) => v).map(([label, value]) => ({ label, value })) },
    actions: [
      { do: "open", title: "Open in Keep in touch", icon: "right", view: "main", params: { person: r.id } },
      ...copy("Copy phone number", phone), ...copy("Copy email", email),
      ...(r.talkedToday ? [] : [{ do: "run", title: "Talked today", icon: "check", action: "keepintouch.talked.v1", input: { id: r.id }, after: "refresh" } satisfies LauncherAction]),
    ],
  };
}

export function findScreen(people: readonly Parameters<typeof item>[0][], today: string, next?: string): LauncherAnswer {
  return {
    screen: "list", placeholder: "Find a person", search: "app", items: people.map((p) => item(p, today)), ...(next ? { next } : {}),
    empty: { title: "Nobody found", text: "Try part of a name, a circle, or a word from your notes." },
  };
}
