// Library › Apps: what an app is for, in the few words a person would use to look for one (home, money, work, building). A manifest's
// `category` calls nearly every app "productivity", so Mini's own apps are placed here by hand; any other app goes by its category and
// by the words of its own description. Pure: nothing is stored or sent.
import { isEnginePack, kindOf, type RichEntry } from "./logic";

export type Purpose = "life" | "money" | "work" | "build" | "mini";
export type PurposeFilter = "all" | Purpose;

export const PURPOSES: readonly { value: Purpose; label: string }[] = [
  { value: "life", label: "Home and life" },
  { value: "money", label: "Money" },
  { value: "work", label: "Work" },
  { value: "build", label: "Building" },
  { value: "mini", label: "Agent and Mini" },
];

/** Mini's own apps by the last part of their id. One app can be for two things: a bill is about money and about the home. */
const OWN: Readonly<Record<string, readonly Purpose[]>> = {
  belongings: ["life"], chores: ["life"], cookbook: ["life"], flashcards: ["life"], habits: ["life"], keepintouch: ["life"], trips: ["life"], watchread: ["life"], countdowns: ["life"], vehicles: ["life", "money"], qrcodes: ["life", "work"], texttools: ["work", "life"], workouts: ["life"],
  bills: ["money", "life"], sharedcosts: ["money", "life"], spending: ["money", "life"], invoices: ["money", "work"],
  articles: ["life"], people: ["life", "work"],
  browser: ["work", "life"], canvas: ["work"], capital: ["work"], checkin: ["work"], creative: ["work"], files: ["work"], focus: ["work", "life"], notes: ["work", "life"],
  portal: ["work"], reader: ["work", "life"], schedule: ["work"], tables: ["work"], teamboard: ["work"], vault: ["work", "life"],
  builder: ["build"], editor: ["build"], moldable: ["build"], terminal: ["build"],
  agent: ["mini"], dashboard: ["mini"], island: ["mini"], platform: ["mini"], recipes: ["mini"], remote: ["mini"], sysmon: ["mini"], voice: ["mini"],
};
const OWN_ID = /^dev\.mini\.([a-z0-9-]+)$/;

const MONEY = /\b(money|budgets?|bills?|expenses?|spending|invoices?|payments?|savings?|costs?|bank)\b/i;
const LIFE = /\b(home|household|famil(?:y|ies)|recipes?|cook(?:ing)?|dishes|meals?|shopping|chores?|habits?|health|fitness|sleep|trips?|travel|hobb(?:y|ies)|garden|pets?|birthdays?|music|games?)\b/i;

type Placed = Pick<RichEntry, "packageId" | "category" | "description" | "summary" | "kind">;

/** What an entry is for. Empty for a pack or an extension, which are found by kind, and for an app that says too little to tell. */
export function purposesOf(e: Placed): readonly Purpose[] {
  const own = OWN[OWN_ID.exec(e.packageId)?.[1] ?? ""];
  if (own) return own;
  if (kindOf(e) === "pack" || kindOf(e) === "extension" || isEnginePack(e)) return [];
  if (e.category === "developer") return ["build"];
  if (e.category === "agent" || e.category === "admin") return ["mini"];
  const said = `${e.summary ?? ""} ${e.description ?? ""}`;
  const out: Purpose[] = [];
  if (MONEY.test(said)) out.push("money");
  if (LIFE.test(said)) out.push("life");
  if (out.length) return out;
  return e.category && e.category !== "other" ? ["work"] : [];
}

/** What an entry is for, in the words of the chips; an entry with no place there keeps its manifest's category. */
export const purposeWords = (e: Placed): string =>
  PURPOSES.filter((p) => purposesOf(e).includes(p.value)).map((p) => p.label).join(", ") || (e.category ? e.category[0].toUpperCase() + e.category.slice(1) : "Other");

/** A short catalogue is read faster than it is divided. */
export const PURPOSES_FROM = 12;

/** The chips to offer, with how many apps each holds: none for a short catalogue, or when everything is for the same thing. */
export function purposeChips(entries: readonly Placed[]): { value: Purpose; label: string; count: number }[] {
  if (entries.length < PURPOSES_FROM) return [];
  const chips = PURPOSES.map((p) => ({ ...p, count: entries.filter((e) => purposesOf(e).includes(p.value)).length })).filter((c) => c.count > 0);
  return chips.length > 1 ? chips : [];
}

export const matchesPurpose = (e: Placed, f: PurposeFilter): boolean => f === "all" || purposesOf(e).includes(f);
