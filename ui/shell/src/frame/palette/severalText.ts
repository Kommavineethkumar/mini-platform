// "Send to…" for several picked things: what is said of them ("3 notes and 1 page"), and the one text they make for an app that
// opens on what it is given. Pure. What each holds was read by sendContent.ts; groupSend.ts sends it.
import * as MINI from "@mini/types/appIds";
import { itemLink } from "@mini/types/itemLink";
import type { CrossHit } from "../../state/crossSearch";
import type { Sending } from "./sendContent";
import { nounOf } from "./groupActions";
import { markdownLink, named } from "./hitActions";

/** One of them as it was read. */
export interface Part { hit: CrossHit; got: Sending }
export interface Left { hit: CrossHit; why: string }

const NOTES = MINI.notes, AGENT = MINI.agent, BOARD = MINI.teamboard;
/** The host's limit for a text (sendContent.ts), with room for the headings of the last one. */
const TEXT_MAX = 1024 * 1024 - 4096;
/** Reasons listed in the chooser; the rest are counted. */
const LEFT_MAX = 3, NAMES_MAX = 4;
const bytes = (s: string) => new TextEncoder().encode(s).length;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const line = (s: string): string => s.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
const listOf = (all: readonly string[]): string => (all.length < 2 ? all[0] ?? "" : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);

/** "3 notes and 1 page": each kind by its number, in the order they were picked. */
export function countedEach(hits: readonly CrossHit[]): string {
  const n = new Map<string, number>();
  for (const h of hits) { const k = nounOf(h); n.set(k, (n.get(k) ?? 0) + 1); }
  return listOf([...n].map(([k, c]) => `${c} ${k}${c === 1 ? "" : "s"}`));
}
/** The first few by name, for the chooser. */
export function nameLines(hits: readonly CrossHit[]): string[] {
  const shown = hits.length <= NAMES_MAX + 1 ? hits : hits.slice(0, NAMES_MAX);
  return [...shown.map((h) => line(h.title) || "Untitled"), ...(shown.length < hits.length ? [`${hits.length - shown.length} more`] : [])];
}
const sentence = (s: string): string => (/[.?!…]$/.test(s) ? s : `${s}.`);
/** Those that stay, by name and with why. */
export function leftLines(out: readonly Left[]): string[] {
  const shown = out.length <= LEFT_MAX + 1 ? out : out.slice(0, LEFT_MAX);
  return [...shown.map((o) => `${named(o.hit.title)} is left out. ${sentence(line(o.why))}`), ...(shown.length < out.length ? [`${out.length - shown.length} more are left out.`] : [])];
}
/** Said for the app in hand, before anything is pressed. */
export const howWords = (h: { kind: "action" | "view"; appName: string }, n: number): string =>
  (n === 1 ? `${h.appName} gets it as it is.` : h.kind === "action" ? `${h.appName} gets the ${n} one by one.` : `${h.appName} gets one text, with a heading for each of the ${n}.`);

/** What leads back to it: a link Mini opens where there is one, the note's name for Notes, else the app or the place it is from. */
function wayBack(h: CrossHit, to: string, appName: (id: string) => string): string {
  const from = appName(h.appId), ref = h.ref ?? "", title = line(h.title);
  switch (h.kind) {
    case "chat": return /^[A-Za-z0-9_-]{1,64}$/.test(ref) ? markdownLink(`Open in ${from}`, `mini://open?app=${AGENT}&view=main&conversationId=${ref}`) : `From ${from}`;
    case "task": { const link = h.appId === BOARD ? itemLink({ app: BOARD, key: `task:${ref}` }) : null; return link ? markdownLink(`Open in ${from}`, link) : `From ${from}`; }
    // A name the row had to shorten finds no note.
    case "note": return to === NOTES && !/[[\]|]|…$/.test(title) ? `From ${from}: [[${title}]]` : `From ${from}`;
    case "file": case "recent": return `From \`${ref.replace(/`/g, "")}\``;
    default: return `From ${from}`;
  }
}
/** The words of one, without a first line that only says its name again. */
function bodyOf(p: Part): string {
  const text = str(p.got.data.text).trim(), first = text.split("\n", 1)[0] ?? "", name = line(str(p.got.data.title) || p.hit.title);
  return line(first.replace(/^#{1,6}\s+/, "")) === name ? text.slice(first.length).trim() : text;
}
function section(p: Part, to: string, appName: (id: string) => string): string {
  const head = `## ${line(str(p.got.data.title) || p.hit.title) || "Untitled"}`, url = str(p.got.data.url);
  if (url) return `${head}\n\n${url}`;
  const body = bodyOf(p);
  // A file that cannot go as text goes as where it is, which is its way back too.
  return [head, body, body === p.hit.ref ? "" : wayBack(p.hit, to, appName)].filter(Boolean).join("\n\n");
}

/** One text of them all, each under its own heading with the way back to it. `to`: the app that gets it. */
export const oneText = (parts: readonly Part[], to = "", appName: (id: string) => string = (id) => id): string => parts.map((p) => section(p, to, appName)).join("\n\n");

/** Those that fit in one text, in order; one that does not stays, and is named. */
export function fitting(parts: readonly Part[]): { parts: Part[]; out: Left[] } {
  const fit: Part[] = [], out: Left[] = [];
  let size = 0;
  for (const p of parts) {
    const own = bytes(section(p, NOTES, (id) => id)) + 200;
    if (size + own > TEXT_MAX) out.push({ hit: p.hit, why: "It is too long to go with the others. Send it by itself." });
    else { size += own; fit.push(p); }
  }
  return { parts: fit, out };
}

/** One of them for an app that takes them one by one: as it was read, or a page as text for an app that takes only text. */
export function asIntent(p: Part, intent: string): Record<string, unknown> | null {
  if (p.got.intent === intent) return { ...p.got.data };
  const url = str(p.got.data.url), title = str(p.got.data.title);
  return intent === "share.text" && url ? { ...(title ? { title } : {}), text: [title, url].filter(Boolean).join("\n") } : null;
}
