// "Choose from People" beside a box where names are typed (docs/design/people.md, "Picked from another app"): the app asks, Mini's window
// opens its own list of the person's contacts, and the app gets the name of the one they press. It never gets the list, what was typed
// there, how many there are, or that nobody was picked. Shared by the shell and the kit. Pure.

/** The app asks: `{id, at?: {x, y}}`. `at` is where the list opens, in the app's own view. */
export const CONTACT_ASKED = "contact.pick";
/** The shell says whether the app may offer it: `{on}`. */
export const CONTACT_MAY = "contact.pick.may";
/** The shell hands over the one that was pressed: `{id, name}`. Nothing is said when the list is closed without one. */
export const CONTACT_PICKED = "contact.picked";

const ID = /^[\w-]{1,40}$/, AT_MAX = 100_000, NAME_MAX = 120;
export interface ContactAsk { id: string; at?: { x: number; y: number } }
export interface ContactPicked { id: string; name: string }

const place = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= AT_MAX;
/** What `contact.pick` asks for, or null. */
export function parseContactAsk(d: { id?: unknown; at?: unknown }): ContactAsk | null {
  if (typeof d.id !== "string" || !ID.test(d.id)) return null;
  if (d.at === undefined) return { id: d.id };
  const at = d.at as { x?: unknown; y?: unknown } | null;
  return at && place(at.x) && place(at.y) ? { id: d.id, at: { x: at.x, y: at.y } } : null;
}

/** A name as it is handed over: one line, without the marks that turn text around, and short. Empty when there is nothing to show. */
export const handedName = (v: unknown): string =>
  typeof v !== "string" ? "" : [...v.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim()].slice(0, NAME_MAX).join("").trim();

/** What the app hears, or null. */
export function parseContactPicked(v: unknown): ContactPicked | null {
  const { id, name } = (v ?? {}) as { id?: unknown; name?: unknown };
  const said = handedName(name);
  return typeof id === "string" && ID.test(id) && said ? { id, name: said } : null;
}
