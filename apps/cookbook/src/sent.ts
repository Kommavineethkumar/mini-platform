// What another app hands over with "Save as a dish" (`share.text` and `share.url`, docs/CONTRACT.md § 3.8): words selected on a page,
// or only a page's address and title. All of it is a stranger's text: the known fields are read, cut to size and put into the
// form, and nothing is kept until the person saves. Pure.
import { cutTo, type DishFields, LIMITS, oneLine, readLink } from "./dish";
import { readWhole } from "./paste";

/** `text`: the words that were read, for "Back to the text"; "" when only a page came. */
export interface Sent { fields: DishFields; text: string }

const TEXT_MAX = 60_000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

/** "Palak paneer | Good Kitchen" is Palak paneer. A title that is only the site's address is no name. */
export function nameFromTitle(title: string): string {
  const name = oneLine(title).split(/\s+[|–—·-]\s+/)[0] ?? "";
  return /^\S+\.\S+$/.test(name) ? "" : cutTo(name, LIMITS.name).trim();
}

/** What was handed over, or null when these view params are not a hand-off that can be used. */
export function readSent(params: unknown): Sent | null {
  if (!isObj(params) || !isObj(params.data)) return null;
  const { data } = params, link = readLink(text(data.url, LIMITS.source + 1)), source = link && link.length <= LIMITS.source ? link : null;
  const name = nameFromTitle(text(data.sourceTitle, 1000) || text(data.title, 1000));
  const page = (address: string): Sent => ({ fields: { ...(name ? { name } : {}), source: address }, text: "" });
  if (params.intent === "share.url") return source ? page(source) : null;
  if (params.intent !== "share.text") return null;
  // A quote from a note or a page keeps its marks: they are not part of the recipe.
  const words = text(data.text, TEXT_MAX).split("\n").map((l) => l.replace(/^\s*>\s?/, "")).join("\n").trim();
  if (!words) return null;
  const alone = /^https?:\/\/\S+$/i.test(words) ? readLink(words) : null;
  if (alone) return page(alone);
  const read = readWhole(words, name);
  return { fields: { ...read, name: read.name || name, ...(read.source || !source ? {} : { source }) }, text: words };
}
