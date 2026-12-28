// The words of "From the team's apps" on a project's Home (sections/AppPins.tsx). What is shown is worked out in Mini's window, with the
// person's own access (`mini.appPins`, docs/design/made-app-pins.md).
import type { AppPin, PinApp, PinOffer, PinRow } from "@mini/sdk";

const DAY_MS = 86_400_000;
const daysTo = (day: string, today: string): number => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
const clock = (when: string): string => { const at = new Date(when); return Number.isNaN(at.getTime()) ? "" : at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); };

/** "Tomorrow 2:30 PM", "Friday", "Jan 12", "3 days late". An app's date is not always a day something is due, so it never says "due". */
export function whenWords({ when, late }: Pick<PinRow, "when" | "late">, today: string): string {
  if (!when) return "";
  const day = when.slice(0, 10), days = daysTo(day, today), time = when.length > 10 ? clock(when) : "";
  if (Number.isNaN(days)) return "";
  if (late && days < 0) return `${-days} ${days === -1 ? "day" : "days"} late`;
  if (late) return "Late today";
  const at = new Date(`${day}T00:00:00`);
  const says = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days > 1 && days < 7 ? at.toLocaleDateString(undefined, { weekday: "long" })
    : at.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
  return time && days >= 0 && days < 7 ? `${says} ${time}` : says;
}

export const numberWords = (n: number): string => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** What stands beside the name of a list or its stages: how many in all, and how many of them are late. */
export const totalWords = (p: Pick<AppPin, "value" | "late" | "show">): string =>
  p.show === "by" || !p.value ? "" : [numberWords(p.value), p.late ? `${numberWords(p.late)} late` : ""].filter(Boolean).join(", ");

/** A list with nothing in it. */
export const nothingWords = (p: Pick<AppPin, "show" | "many">): string => (p.show === "open" ? `No open ${p.many}.` : p.show === "next" ? "Nothing coming up." : `No ${p.many} yet.`);

/** Why a card has nothing to show. */
export const stateWords = (p: Pick<AppPin, "state" | "appName">): string =>
  p.state === "failed" ? "It could not be read just now." : p.state === "gone" ? `${p.appName} does not keep this any more.` : "";

/** An app's offers as they are chosen from: lists, then numbers. */
export function offersOf(app: PinApp): { title: string; offers: PinOffer[] }[] {
  const lists = app.offers.filter((o) => ["open", "next", "new", "by"].includes(o.show)), numbers = app.offers.filter((o) => !lists.includes(o));
  return [{ title: "Lists", offers: lists }, { title: "Numbers", offers: numbers }].filter((g) => g.offers.length);
}
export const offerKey = (o: PinOffer): string => JSON.stringify([o.table, o.show, o.field ?? "", o.choice ?? ""]);
