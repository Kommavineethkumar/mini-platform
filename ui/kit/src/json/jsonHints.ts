// What a value in JSON most likely is, beyond its type: a moment, a link, a colour (no view). Anything unsure is left unsaid.
import type { JsonKind } from "./jsonTree";

const DAY = /^(\d{4})-(\d\d)-(\d\d)$/;
const MOMENT = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d{1,9})?)?\s?(Z|[+-]\d\d:?\d\d)?$/;
/** A number is only read as a time when its name says that it is one: an order number has ten digits too. */
const TIME_NAME = /(^|[_-])(at|on|time|timestamp|date|created|updated|modified|expires|expiry|since|until|exp|iat|nbf|ts|epoch)(_?ms|_?millis)?$/i, TIME_CAMEL = /(At|On|Time|Date|Ts|Timestamp|Expiry|Since|Until|Ms)$/;

const zoned = (d: Date, year = d.getFullYear()): Intl.DateTimeFormatOptions => ({ day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit" });

/** A date or a time as people read it, in the reader's own time zone; null for everything else. */
export function readableTime(kind: JsonKind, raw: string, key: string | null, locale?: string): string | null {
  if (kind === "string") {
    if (raw.length > 40) return null;
    const day = DAY.exec(raw);
    if (day) {
      const d = new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
      return d.getUTCMonth() === Number(day[2]) - 1 && d.getUTCDate() === Number(day[3]) ? d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null;
    }
    if (!MOMENT.test(raw)) return null;
    const d = new Date(raw.replace(" ", "T").replace(/\s/g, ""));
    return Number.isNaN(d.getTime()) ? null : d.toLocaleString(locale, zoned(d));
  }
  if (kind !== "number" || !key || !(TIME_NAME.test(key) || TIME_CAMEL.test(key)) || !/^\d{10}(\d{3})?(\.\d+)?$/.test(raw)) return null;
  const n = Number(raw), d = new Date(n < 1e11 ? n * 1000 : n);
  const year = d.getFullYear();
  return year >= 2001 && year <= 2100 ? d.toLocaleString(locale, zoned(d)) : null;
}

export const isLink = (text: string): boolean => /^https?:\/\/[^\s"<>]+$/i.test(text);
/** A colour that can be handed to CSS as it is: hex, rgb() or hsl() with nothing else in it. */
export const isColour = (text: string): boolean => text.length < 48 && (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text) || /^(?:rgb|hsl)a?\([\d\s.,%/deg-]+\)$/i.test(text));
