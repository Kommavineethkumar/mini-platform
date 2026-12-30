// What the team shares where Cookbook is not open: its dishes in "Find a dish", its dinner tonight and its shopping in the widgets, and
// all three for an agent. All of it from the copy on this device (@mini/sdk/teamCopy), so what is older than today says which day it was read.
// A worker can not write in the team's rooms, so each opens in Cookbook to be changed. Pure.
import type { DateItem } from "@mini/sdk/dates";
import type { LinkedItem } from "@mini/sdk/linked";
import type { LauncherSection, WidgetItem } from "@mini/types";
import { toBuyText } from "./answers";
import { addDays, dayAndMonth, dayInWords, WEEK } from "./days";
import { bringsText, cookingText, cooksText, type Dinner, type DinnersValue, eatsText, guestsOf, leftOvers, mine, readDinners } from "./dinners";
import { cutTo, findDishes, minutesText } from "./dish";
import { counted, listed } from "./sentences";
import { type Person, readShared, type SharedValue, sharedOut, youGet } from "./shared";
import { capital } from "./shopping";
import { type Copy, TEAM_WORDS } from "@mini/sdk/teamCopy";
import { readTeamDishes, teamRow, type TeamRow, type TeamValue } from "./teamDishes";
import { isOver, readTrips, tripText, type TripValue, tripWhen } from "./trips";

const APP = "dev.mini.cookbook";
/** What a link to something shared is called, here as in a teammate's link (App.tsx). */
const open = (key: string) => ({ app: APP, view: "main", params: { shared: key } });
/** How many of a dish's ingredients a line of the launcher names. */
const NAMED = 12;

export interface TeamCopies { dishes: Copy<TeamValue>; dinners: Copy<DinnersValue>; shopping: Copy<SharedValue>; trips: Copy<TripValue> | null }

const asOf = (day: string, today: string): string => (day === today ? "" : `as of ${dayAndMonth(day, today)}`);
const rowsOf = (dishes: Copy<TeamValue>, dinners: Copy<DinnersValue> | null, query: string, today: string): TeamRow[] => {
  const planned = readDinners(dinners?.entries ?? []);
  return findDishes(readTeamDishes(dishes.entries).map((d) => teamRow(d, planned, dishes.me, today)), query) as TeamRow[];
};

/** Under the person's own dishes in the launcher. */
export function teamSection(dishes: Copy<TeamValue>, dinners: Copy<DinnersValue> | null, query: string, today: string): LauncherSection {
  const old = asOf(dishes.day, today);
  return {
    title: cutTo(`Shared in ${dishes.name}${old && `, ${old}`}`, 60),
    items: rowsOf(dishes, dinners, query, today).map((r) => {
      const facts = [["Shared by", capital(r.from)], ["Serves", `${r.serves}`], ["Takes", r.minutes ? minutesText(r.minutes) : ""], ["Planned", capital(r.planned)]] as const;
      return {
        id: `team:${r.id}`, title: r.name, subtitle: [`From ${r.from}`, r.planned ? `Planned for ${r.planned}` : r.wishText || (r.minutes ? minutesText(r.minutes) : "")].filter(Boolean).join(" · "), icon: "users",
        detail: { text: [r.items.slice(0, NAMED).join(", ") + (r.items.length > NAMED ? ` and ${r.items.length - NAMED} more` : ""), r.wishText && `${r.wishText}.`].filter(Boolean).join("\n\n"), facts: facts.flatMap(([label, value]) => (value ? [{ label, value }] : [])) },
        actions: [{ do: "open" as const, title: "Open dish", icon: "book" as const, view: "main", params: { shared: `dish:${r.id}` } }],
      };
    }),
  };
}

/** For links from other apps: the dishes alone, under the key a teammate's link has (TeamDish.tsx). */
export const teamLinks = (c: Copy<TeamValue>, today: string): LinkedItem[] => rowsOf(c, null, "", today).map((r) => ({ key: `dish:${r.id}`, title: r.name, kind: "Dish", detail: `Shared in ${c.name}` }));

const upTo = (c: Copy<DinnersValue>, from: string, days: number): Dinner[] => readDinners(c.entries).filter((d) => d.date >= from && d.date < addDays(from, days)).sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at);

/** The team's dinner tonight, with who cooks it. */
export const teamTonight = (c: Copy<DinnersValue>, today: string): WidgetItem[] => upTo(c, today, 1).map((d) => ({
  id: `team:${d.id}`, title: d.name, subtitle: [cookingText(d, c.me) || "Nobody cooks yet", eatsText(d, c.me), bringsText(d, c.me), asOf(c.day, today)].filter(Boolean).join(" · "), icon: "users", open: open(d.dish ? `dinner:${d.id}` : "dinners"),
}));

/** How long a dinner stands in Schedule, from when it is ready. */
const AT_TABLE = 60;
/** For Schedule: the shared dinners this person cooks or said they are in for, at the time they are ready when somebody said it. */
export const teamDates = (c: Copy<DinnersValue>): DateItem[] => readDinners(c.entries).filter((d) => mine(d, c.me) || d.eats.yes.some((p) => p.id === c.me)).map((d) => {
  const brings = d.brings.find((b) => b.id === c.me);
  return {
    id: `team:${d.id}`, title: d.name, day: d.date, ...(d.ready ? { time: d.ready, minutes: AT_TABLE } : {}),
    detail: [`${cooksText(d.cooks, c.me) || "Nobody cooks yet"} in ${c.name}`, brings && `you bring ${brings.what}`].filter(Boolean).join(", ").slice(0, 120).trim(),
    open: { view: "main", params: open(d.dish ? `dinner:${d.id}` : "dinners").params },
  };
});

/** "Asha goes shopping today at 6:00 PM", for whoever goes next. */
const nextTrip = (c: Copy<TripValue> | null, today: string, now: string): string => {
  const next = c && readTrips(c.entries, today).find((t) => !isOver(t, today, now));
  return next ? tripText(next, c.me, today, now) : "";
};

/** "3 to buy in Studio, as of 22 December", a line under the person's own list, with who goes to buy it. */
export function teamToBuy(c: Copy<SharedValue>, trips: Copy<TripValue> | null, today: string, now: string) {
  const { left, groups } = sharedOut(readShared(c.entries), c.me, today), yours = groups.flatMap((g) => g.items).filter((i) => i.mine).length, goes = nextTrip(trips, today, now);
  return left || goes ? { text: [[left ? `${left} to buy in ${c.name}` : `Nothing to buy in ${c.name}`, youGet(yours, left).replace(/^Y/, "y"), asOf(c.day, today)].filter(Boolean).join(", "), goes].filter(Boolean).join(". "), open: open("shopping") } : undefined;
}

export interface TeamDinner { date: string; when: string; name: string; servings?: number; minutes?: number; cooks: string[]; readyAbout?: string; eatAlong: string[]; guests?: number; notThisTime: string[]; brings: { name: string; what: string }[] }
export interface TeamDishAnswer { name: string; sharedBy: string; serves: number; minutes?: number; ingredients: string[]; wouldLikeIt: string[]; planned?: string; /** The day it was planned for before, when it is not coming. */ lastPlanned?: string }
export interface TeamThing { name: string; amount?: string; for: string[]; /** Who said they get it. */ whoGets?: string }
export interface TeamAnswer { summary: string; place?: string; readOn?: string; dinners: TeamDinner[]; dishes: TeamDishAnswer[]; toBuy: TeamThing[]; leftOver?: { name: string; date: string; when: string; portions: number }[]; goesShopping?: { who: string; when: string }[]; untrusted?: typeof TEAM_WORDS }

export function teamAnswer(c: TeamCopies | "none" | null, today: string, now: string): TeamAnswer {
  const none = { dinners: [], dishes: [], toBuy: [] };
  if (c === "none") return { summary: "There is no team in a personal workspace, so nothing is shared here.", ...none };
  if (!c) return { summary: "What the team shares was not opened on this computer lately. Open Cookbook here once, then ask again.", ...none };
  const { me, name: place } = c.dinners, name = (p: Person): string => (p.id === me ? "You" : p.name), readOn = [c.dishes.day, c.dinners.day, c.shopping.day].sort()[0] ?? today;
  const week = upTo(c.dinners, today, WEEK), tonight = week.filter((d) => d.date === today);
  const dinners = week.map((d): TeamDinner => ({
    date: d.date, when: dayInWords(d.date, today), name: d.name, ...(d.serves ? { servings: d.serves } : {}), ...(d.minutes ? { minutes: d.minutes } : {}),
    cooks: d.cooks.map(name), ...(d.ready ? { readyAbout: d.ready } : {}), eatAlong: d.eats.yes.map(name), ...(guestsOf(d) ? { guests: guestsOf(d) } : {}), notThisTime: d.eats.no.map(name), brings: d.brings.map((b) => ({ name: name(b), what: b.what })),
  }));
  const dishes = rowsOf(c.dishes, c.dinners, "", today).map((r): TeamDishAnswer => ({
    name: r.name, sharedBy: capital(r.from), serves: r.serves, ...(r.minutes ? { minutes: r.minutes } : {}), ingredients: r.items, wouldLikeIt: r.wishes.map(name), ...(r.planned ? { planned: r.planned } : {}), ...(r.lately ? { lastPlanned: r.lately.replace(/^Last planned /, "") } : {}),
  }));
  const toBuy = sharedOut(readShared(c.shopping.entries), me, today).groups.flatMap((g) => g.items).filter((i) => !i.ticked).map((i): TeamThing => ({ name: i.name, ...(i.amount ? { amount: i.amount } : {}), for: i.for, ...(i.gets ? { whoGets: i.gets.replace(/ gets? it$/, "") } : {}) }));
  const trips = c.trips ? readTrips(c.trips.entries, today).filter((t) => !isOver(t, today, now)) : [], goes = nextTrip(c.trips, today, now);
  const left = leftOvers(readDinners(c.dinners.entries), me, today);
  const said = [
    tonight.length ? `Tonight in ${place}: ${listed(tonight.map((d) => `${d.name} (${(cookingText(d, me) || "nobody cooks yet").replace(/^You\b/, "you")})`))}.` : `Nothing is planned for tonight in ${place}.`,
    `${counted(week.length, "dinner")} in the next 7 days, ${counted(dishes.length, "shared dish", "shared dishes")}, ${toBuyText(toBuy.length).replace(/^N/, "n")}.`,
    ...left.map((l) => `${l.text}.`),
    goes && `${goes}.`,
    readOn === today ? "" : `This is how it was read here on ${dayAndMonth(readOn, "")}.`,
  ];
  return { summary: said.filter(Boolean).join(" "), place, readOn, dinners, dishes, toBuy, ...(left.length ? { leftOver: left.map((l) => ({ name: l.name, date: l.date, when: dayInWords(l.date, today), portions: l.free })) } : {}), ...(trips.length ? { goesShopping: trips.map((t) => ({ who: name(t.who), when: tripWhen(t, today) })) } : {}), untrusted: TEAM_WORDS };
}
