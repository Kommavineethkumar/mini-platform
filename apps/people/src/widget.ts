// "Your people" (docs/CONTRACT.md § 3.7): the people the person starred with what time it is for them now, the ones it is a good
// time to call first, then who was added this week. The day and the clock come in as arguments; no SDK, no DOM. Every row is
// private, and no phone number, email or anything written about someone is in it. Birthdays and when to talk again are Keep in
// touch's (docs/design/people.md, "How it lives beside Keep in touch").
import type { WidgetAction, WidgetData, WidgetItem } from "@mini/types";
import { compareNames } from "./core/keys";
import { nameOf } from "./core/named";
import { type There, timeThere, timeWords } from "./core/zones";
import { type Contact, PEOPLE_APP } from "./types";

/** Rows in all, and how many of them may be people added lately. */
export const WIDGET_ROWS = 8;
const LATELY = 2;
const WEEK_MS = 7 * 86_400_000;

/** The hours that suit people on their own clock, the same as in "A time that suits everyone" (core/zones.ts). */
const goodTime = (t: There): boolean => t.minute >= 9 * 60 && t.minute < 18 * 60;

/** "14:20 there, a good time to call", "23:10 there, it is night". */
export function callWords(t: There): string {
  const time = t.ahead ? `${timeWords(t, false)} there` : "Same time as you";
  return `${time}, ${goodTime(t) ? "a good time to call" : t.night ? "it is night" : t.minute < 12 * 60 ? "it is early" : "it is evening"}`;
}

const star = (id: string, on: boolean): WidgetAction => ({
  id: "people.star.v1", label: on ? "Star" : "Take the star off", icon: "star", input: { id, starred: on }, done: on ? "Starred" : "Star taken off",
  undo: { id: "people.star.v1", input: { id, starred: !on } },
});

const row = (p: Contact, subtitle: string): WidgetItem => ({
  id: p.id, title: nameOf(p), ...(subtitle ? { subtitle } : {}), private: true, open: { app: PEOPLE_APP, view: "main", params: { person: p.id } },
});

/**
 * `people`: all of them, or of many the ones worth reading (glance.ts); `count`: how many there are.
 * `mine`: the person's own card, which is not someone to call. `here`: the time zone of this device.
 */
export function yourPeople(people: readonly Contact[], count: number, mine: string | null, here: string, now: number): WidgetData {
  const others = people.filter((p) => p.id !== mine), many = count - (people.length - others.length);
  const base = {
    title: "Your people", updatedAt: now, private: true,
    add: { id: "people.add.v1", label: "Add a person", field: "name", placeholder: "Their name", done: "Added to People" },
  } satisfies Partial<WidgetData>;
  if (!others.length) return { ...base, kind: "empty", empty: { text: "Nobody in People yet. Type a name to add the first one." } };

  const starred = others.filter((p) => p.starred).map((p) => ({ p, there: p.zone ? timeThere(p.zone, here, now) : null }));
  const rank = ({ there }: { there: There | null }): number => (!there ? 2 : goodTime(there) ? 0 : there.night ? 3 : 1);
  starred.sort((a, b) => rank(a) - rank(b) || compareNames(nameOf(a.p), nameOf(b.p)));
  const newest = others.filter((p) => !p.starred).sort((a, b) => b.createdAt - a.createdAt);
  // Without a star on anyone the newest are shown whatever their age: starring one is the next step.
  const lately = starred.length ? newest.filter((p) => now - p.createdAt < WEEK_MS).slice(0, LATELY) : newest.slice(0, 3);
  const added = (p: Contact): string => (new Date(p.createdAt).toDateString() === new Date(now).toDateString() ? "Added today" : now - p.createdAt < WEEK_MS ? "Added this week" : "");
  const items = [
    ...starred.slice(0, WIDGET_ROWS - lately.length).map(({ p, there }) => ({
      ...row(p, there ? callWords(there) : [p.role, p.company].filter(Boolean).join(", ")), icon: "star", ...(there && goodTime(there) ? { tint: "ok" as const } : {}), more: [star(p.id, false)],
    })),
    ...lately.map((p) => ({ ...row(p, added(p)), icon: "user", action: star(p.id, true) })),
  ];
  const good = starred.filter(({ there }) => there && goodTime(there)).length;
  if (good) return { ...base, kind: "list", value: good, unit: "good to call", items, glance: { text: `${good} good to call now`, icon: "user" } };
  if (starred.length) return {
    ...base, kind: "list", value: starred.length, unit: "starred", items, glance: { text: `${starred.length} starred`, icon: "user" },
    ...(starred.some(({ there }) => there) ? {} : { footer: { text: "Say where someone is on their card to see their time" } }),
  };
  return {
    ...base, kind: "list", value: many, unit: many === 1 ? "person" : "people", items,
    glance: { text: `${many} ${many === 1 ? "person" : "people"}`, icon: "user" }, footer: { text: "Star the ones you call to see their time here" },
  };
}
