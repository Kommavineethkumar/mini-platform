// "Show your work": a web page, something in Mini or a picture, put with a line of one's own check-in. Pure: useShownWork.ts keeps
// them and ShownWorkParts.tsx draws them.
//
// The check-in itself stays as it was written, so an older Mini shows its words. In a project the things live in its shared room
// "shown" (this app's own), which only whoever can read the project can open. An entry counts only when the Portal recorded it from the
// person who wrote the check-in. On one's own they are kept on this device.
//
// Nothing is looked up: a card has the name its writer gave it, and where it leads. The name of something in Mini shows only for things
// of this very project, which everyone who reads this can open; for any other it says only which app it is in.
import { itemLink, itemLinkWords, parseItemLink, type ItemLink } from "@mini/types/itemLink";
import { appNameFromId } from "@mini/types/appNames";
import { isSmallPicture, type SmallPicture } from "@mini/sdk/picture";
import { isAutomatic, parseCheckin } from "./checkinBody";
import { bare, type Context, type Update } from "./core";
import { ONLY_ME, wordsIn, writerOf } from "./highlights";
import { hash } from "./replies";

export const ROOM = "shown";
/** With one check-in: how many things, and how many of them pictures. */
export const MOST = 8, MOST_PICTURES = 4;
export const TITLE_MAX = 120;
const HREF_MAX = 2_000, ID_MAX = 200, NAME_MAX = 80, WORDS_MAX = 400, LINE_MAX = 600;

/** What is shown. `title`: what its writer calls it; empty only for something in Mini that this project cannot name. */
export type Thing = { kind: "link"; href: string; title: string } | { kind: "item"; link: string; title: string } | { kind: "picture"; picture: SmallPicture; title: string };
/** `on`, `said`: the check-in and when it was posted. `words`, `line`: the line, empty for the whole check-in. */
export type ShownValue = Thing & { on: string; said: number; words: string; line: string; name: string };
export interface ShownEntry { id: string; value: ShownValue; seq: number; by: string; at: number; pending?: true }

const whatOf = (t: Thing): string => t.kind === "link" ? t.href : t.kind === "item" ? t.link : t.picture.src;
export const shownId = (v: Thing & { on: string; words: string }, by: string): string => `w:${v.on}:${hash(`${v.words}\n${whatOf(v)}`)}~${by}`;
/** Never ends in half a character, and has no line of its own to start. */
export const titleOf = (s: string): string => s.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, TITLE_MAX).replace(/[\uD800-\uDBFF]$/, "").trim();

/** A web page's address as it is kept, or null for anything else. One with a name or password in it is refused: everyone would have it. */
export function webAddress(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || t.length > HREF_MAX) return null;
  if (!/^https?:\/\//i.test(t) && !/^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?:[/:?#]|$)/u.test(t)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && u.hostname && u.href.length <= HREF_MAX ? u.href : null;
  } catch { return null; }
}
export const siteOf = (href: string): string => { try { return new URL(href).host.replace(/^www\./, ""); } catch { return ""; } };
/** What an address is called until somebody names it: the last part of its path in words, or the site. */
function calledFrom(href: string): string {
  const last = new URL(href).pathname.split("/").filter(Boolean).at(-1) ?? "";
  let words = last;
  try { words = decodeURIComponent(last); } catch { /* as it is written */ }
  words = titleOf(words.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[-_+]+/g, " "));
  // A run of letters and numbers is an id, which names nothing.
  return words.length > 2 && !/\d{5,}|^[0-9a-f]{12,}$/i.test(words) ? words.charAt(0).toLocaleUpperCase() + words.slice(1) : siteOf(href);
}
/** What a pasted text leads to. `name`: what it was called where it was copied from. */
export function thingFrom(text: string, name = ""): Thing | null {
  const item = parseItemLink(text.trim()), kept = item && itemLink(item);
  if (kept) return { kind: "item", link: kept, title: titleOf(name) };
  const href = webAddress(text), called = titleOf(name);
  return href ? { kind: "link", href, title: called && webAddress(called) === null ? called : calledFrom(href) } : null;
}

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function shownProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null, by = id.slice(id.lastIndexOf("~") + 1);
  if (!v || typeof v !== "object" || !by || !text(v.on, ID_MAX) || !text(v.name, NAME_MAX, 0) || !Number.isSafeInteger(v.said)) return "not about a check-in";
  if (!text(v.words, WORDS_MAX, 0) || !text(v.line, LINE_MAX, 0) || (v.words.trim() === "") !== (v.line.trim() === "")) return "not about a line";
  if (!text(v.title, TITLE_MAX, v.kind === "item" ? 0 : 1) || titleOf(v.title) !== v.title) return "it needs a name";
  const fine = v.kind === "link" ? typeof v.href === "string" && webAddress(v.href) === v.href
    : v.kind === "item" ? typeof v.link === "string" && !!parseItemLink(v.link) : v.kind === "picture" && isSmallPicture(v.picture);
  return fine && id === shownId(v as unknown as ShownValue, by) ? null : "nothing that can be shown";
}

export interface LineOf { words: string; line: string }
/** The lines something can be put with, each once. None of a post that Mini put together. */
export function linesOf(u: Pick<Update, "body" | "title">): LineOf[] {
  const p = isAutomatic(u as Update) ? null : parseCheckin(u.body), seen = new Set<string>();
  return p ? [...p.done, ...p.next, ...p.blockers].map(e => ({ words: wordsIn(e.text), line: e.text.slice(0, LINE_MAX).replace(/[\uD800-\uDBFF]$/, "") })).filter(l => !!l.words && !seen.has(l.words) && !!seen.add(l.words)) : [];
}

/** One thing as it shows. `line`: empty when the line it was put with is not in the check-in any more. */
export interface Shown { id: string; thing: Thing; line: string; words: string; at: number; waiting: boolean }
const orderOf = (a: ShownEntry, b: ShownEntry): number => a.at - b.at || a.seq - b.seq;
const asShown = (e: ShownEntry, line: string): Shown => ({ id: e.id, thing: e.value, line, words: line ? e.value.words : "", at: e.at, waiting: !!e.pending });
/** The same for something that is with no check-in yet. */
export const cardOf = (id: string, thing: Thing, line: string): Shown => ({ id, thing, line, words: line ? wordsIn(line) : "", at: 0, waiting: false });
/** What its writer shows with a check-in: in the order of its lines, then what is for all of it. */
export function shownWith(entries: readonly ShownEntry[], u: Update): Shown[] {
  const by = writerOf(u).id, lines = linesOf(u), place = (e: ShownEntry) => { const i = lines.findIndex(l => l.words === e.value.words); return i < 0 ? lines.length : i; };
  return entries.filter(e => e.value.on === u.id && e.by === by).sort((a, b) => place(a) - place(b) || orderOf(a, b)).slice(0, MOST).map(e => asShown(e, lines[place(e)]?.line ?? ""));
}
/** What the writer of one line shows with it, wherever that line is told of again. */
export const shownFor = (entries: readonly ShownEntry[], l: { on: string; words: string; who: string }): Shown[] =>
  l.words ? entries.filter(e => e.value.on === l.on && e.by === l.who && e.value.words === l.words).sort(orderOf).slice(0, MOST).map(e => asShown(e, e.value.line)) : [];

/** Whether everyone who reads this can open the item: it is one of this very project, or the reader is on their own. */
export function isHere(link: ItemLink, ctx: Context, shared: boolean): boolean {
  return !shared || (link.workspace === bare(ctx.workspace) && !!link.project && link.project === bare(ctx.project ?? ""));
}
/** The two lines of a card. */
export function cardWords(t: Thing, ctx: Context, shared: boolean): { title: string; sub: string; label: string } {
  if (t.kind === "picture") return { title: t.title, sub: "Picture", label: `Look at the picture “${t.title}”` };
  if (t.kind === "link") { const sub = siteOf(t.href); return { title: t.title, sub: t.title === sub ? "Web page" : sub, label: `Open “${t.title}” on ${sub}` }; }
  const link = parseItemLink(t.link), app = appNameFromId(link?.app ?? ""), here = !!link && isHere(link, ctx, shared), title = here ? t.title : "";
  const words = itemLinkWords(title, app, link?.key);
  return { title: title || words.words, sub: here ? app : "Not in this project", label: words.label };
}
/** What a summary says of it; empty for what it cannot name. */
export function namedAs(t: Thing, ctx: Context, shared: boolean): string {
  const w = cardWords(t, ctx, shared);
  if (t.kind === "picture") return `Picture: ${t.title}`;
  if (t.kind === "link") return `${t.title} (${t.href})`;
  return t.title && w.title === t.title ? `${t.title} in ${w.sub}` : "";
}

/**
 * My own things whose check-in was taken back: it is not in the list, though the list goes back further than it. Never anyone else's.
 * The day's grace is for a check-in that came since the list was read.
 */
export function leftBehind(entries: readonly ShownEntry[], me: string, feed: readonly Update[], now: number): string[] {
  const ids = new Set(feed.map(u => u.id)), oldest = Math.min(...feed.map(u => u.createdAt));
  return entries.filter(e => e.by === me && !e.pending && !ids.has(e.value.on) && e.value.said > oldest && now - e.at > 86_400_000).map(e => e.id);
}

/** Why one more does not fit with this check-in, or null. */
export function noRoom(shown: readonly Shown[], t: Thing): string | null {
  if (shown.length >= MOST) return `A check-in can show ${MOST} things. Take one off first.`;
  return t.kind === "picture" && shown.filter(s => s.thing.kind === "picture").length >= MOST_PICTURES ? `A check-in can show ${MOST_PICTURES} pictures. Take one off first.` : null;
}

// ------------------------------------------------------------------ on one's own

/** `at`: when it was put there. */
export type OwnShown = ShownValue & { at: number };
/** What one value of this app holds is limited, and a picture is most of it. */
export const OWN_BYTES = 900_000;
const UNREAD = "What is shown with your check-ins could not be read. Nothing was changed, and what was kept is still there.";
export function readOwnShown(value: unknown): OwnShown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(UNREAD);
  return value.filter((v): v is OwnShown => { const t = v as OwnShown | null; return !!t && typeof t === "object" && Number.isFinite(t.at) && !shownProblem(safeId(t), t); });
}
const safeId = (v: OwnShown): string => { try { return shownId(v, ONLY_ME); } catch { return ""; } };
export const ownEntries = (own: readonly OwnShown[]): ShownEntry[] => own.map((v, i) => ({ id: shownId(v, ONLY_ME), by: ONLY_ME, at: v.at, seq: i + 1, value: v }));
