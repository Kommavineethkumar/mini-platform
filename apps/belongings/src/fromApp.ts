// A thing that another app hands over (`create.belonging`, CONTRACT § 3.8), like something bought that was written down in Spending, put
// into the form for a new thing for the person to check. Pure. Any app may send it, so each field is checked and cut here, and nothing
// is kept before the person presses Add thing.
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { isDay } from "./days";
import { fromDecimal } from "./money";
import type { Start } from "./ThingForm";
import { NAME_MAX, NOTES_MAX } from "./thing";
import { sayMoney } from "./viewMoney";

export const SENT_INTENT = "create.belonging";
export interface SentThing { name?: string; bought?: string; notes?: string; amount?: number; /** Undefined when none was sent, or none that there is. */ currency?: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Without what cannot be seen and what turns the words around it, and never cut within a letter or an emoji of two parts. */
const clean = (v: unknown, max: number, oneLine = false): string => (typeof v === "string" ? v : "").slice(0, max * 4).replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n]|[\u202a-\u202e\u2066-\u2069]/gu, " ").replace(oneLine ? /\s+/g : / +/g, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "").trim();

/** What was sent, or null when Belongings was opened for something else or nothing in it can be used. Never throws. */
export function readSent(params: unknown, today: string): SentThing | null {
  if (!isObj(params) || params.intent !== SENT_INTENT || !isObj(params.data)) return null;
  const { title, date, note, amount, currency } = params.data;
  const name = clean(title, NAME_MAX, true), notes = clean(note, NOTES_MAX), code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  const cost = typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? amount : undefined, bought = isDay(date) && date <= today ? date : undefined;
  if (!name && !notes && !cost) return null;
  return { ...(name ? { name } : {}), ...(bought ? { bought } : {}), ...(notes ? { notes } : {}), ...(cost ? { amount: cost } : {}), ...(isCurrency(code) ? { currency: code } : {}) };
}

/** What the form begins with. All prices here are in one currency, so a price in another is said and left for the person to type. */
export function startOf({ amount, currency, ...rest }: SentThing, mine: string): Start {
  const start: Start = { ...rest, sent: true };
  if (amount === undefined) return start;
  if (!currency) return { ...start, noPrice: "The price came without its currency, so it is left out. Type it yourself." };
  const minor = fromDecimal(amount, currency);
  if (minor === null) return { ...start, noPrice: "The price that came with it could not be read, so it is left out. Type it yourself." };
  if (currency !== mine) return { ...start, noPrice: `It cost ${sayMoney(minor, currency)}. Prices here are in ${currencyOf(mine).name}, so the price is left out. Type it yourself.` };
  return { ...start, price: amount };
}
