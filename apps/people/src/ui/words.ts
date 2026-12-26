// How a card is said on screen: its name, the line under it, the groups of the list, and the counts in plain words. Pure.
import { dayWords } from "../core/days";
import { SEARCH_MOST } from "../core/keepintouch";
import type { Why } from "../core/find";
import { compareNames } from "../core/keys";
import type { ListRead } from "../core/list";
import { LINKED_PHOTO } from "../core/vcard";
import { zoneName } from "../core/zones";
import type { Contact, Draft, FileRead, ImportPlan, SamePair, TypedKind } from "../types";

/** What a card is called when it has no name: the next best thing it holds. */
export function shownName(c: Draft): string {
  return c.name.trim() || c.nickname?.trim() || c.company?.trim() || c.emails[0]?.value || c.phones[0]?.value || "No name";
}

/** One muted line: role and company, else a way to reach them. Never the name again. */
export function underName(c: Draft): string {
  const name = shownName(c);
  const work = [c.role, c.company].filter((s) => s && s !== name).join(", ");
  return work || [c.emails[0]?.value, c.phones[0]?.value].find((s) => s && s !== name) || "";
}

/** The same line for somebody a search found: what it found them by, when that is not in their name. */
export function whySaid(why: Why): string {
  return why.kind === "tag" ? `Tagged ${why.text}` : why.kind === "with" ? `Connected to ${why.text}` : why.text;
}

export const firstWord = (name: string): string => name.trim().split(/\s+/)[0] || name;

export { type Group, groupPeople } from "../core/order";

/** Tags in use, the most used first. */
export function tagsOf(people: Contact[]): { tag: string; count: number }[] {
  const n = new Map<string, number>();
  for (const c of people) for (const t of c.tags) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || compareNames(a.tag, b.tag));
}

/** Tags as they are written already: "#work" on a new card is the "Work" that is in use, not a second tag beside it. */
export function knownTags(tags: string[], known: string[]): string[] {
  const as = new Map(known.map((t) => [t.toLocaleLowerCase(), t]));
  return [...new Set(tags.map((t) => as.get(t.toLocaleLowerCase()) ?? t))];
}

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
export const peopleSaid = (n: number): string => many(n, "person", "people");
export const cardsSaid = (n: number): string => many(n, "card", "cards");
export const detailsSaid = (n: number): string => many(n, "detail", "details");

/** "3 cards may be the same person", or how many people when the pairs do not hang together. */
export function sameSaid(pairs: SamePair[]): string {
  const root = new Map<string, string>();
  const find = (x: string): string => { const up = root.get(x) ?? x; return up === x ? x : find(up); };
  for (const p of pairs) { root.set(find(p.a), find(p.b)); if (!root.has(p.b)) root.set(p.b, p.b); }
  const ids = new Set(pairs.flatMap((p) => [p.a, p.b]));
  const people = new Set([...ids].map(find)).size;
  return people === 1 ? `${ids.size} cards may be the same person` : `${ids.size} cards may be ${people} people`;
}

// ---------------------------------------------------------------- import
/** "36 people to add. 4 you already have get something new. 2 are here already." `source`: where they are, for a sentence. */
export function planSaid(plan: ImportPlan, source = "this file"): string {
  const { add, fill, same } = plan;
  if (!add.length && !fill.length) return same ? `${same === 1 ? "The person" : `All ${same} people`} in ${source} ${same === 1 ? "is" : "are"} here already. There is nothing to add.` : "This file has no one in it to add.";
  return [
    add.length ? `${peopleSaid(add.length)} to add.` : "No one new.",
    fill.length ? `${fill.length} you already have ${fill.length === 1 ? "gets" : "get"} something new.` : "",
    same ? `${same} ${same === 1 ? "is" : "are"} here already.` : "",
  ].filter(Boolean).join(" ");
}

const listed = (parts: string[]): string => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
const PLURAL = (word: string, n: number) => (n === 1 || word.endsWith("s") ? word : `${word}s`);

/** What was pasted, when it is several people. A contacts file as text is one even with a single person in it. */
export const listSaid = ({ read, count, file }: ListRead): string => read.problem ?? (file ? `This is a contacts file with ${peopleSaid(count)}.` : `This looks like ${peopleSaid(count)}.`);
export const listLook = ({ count }: ListRead): string => (count === 1 ? "Look at it" : count === 2 ? "Look at both" : `Look at all ${count}`);
/** Under a name of a pasted list: all that was read of the line, since a line can be read wrong. */
export const readSaid = (d: Draft): string => { const said = factsOf(d).map((f) => f.value).filter((v) => v !== shownName(d)).join(", ").replace(/\s+/g, " "); return said.length > SAID ? `${said.slice(0, SAID - 1).trimEnd()}…` : said; };
const SAID = 160, LINES = 3, LINE = 40;
/** Lines of a pasted list that name no one. */
const unreadSaid = (lines: readonly string[]): string => {
  if (!lines.length) return "";
  const some = lines.slice(0, LINES).map((l) => `“${l.length > LINE ? `${l.slice(0, LINE - 1).trimEnd()}…` : l}”`);
  return `${many(lines.length, "line names no one and is", "lines name no one and are")} left out: ${listed(lines.length > LINES ? [...some, `${lines.length - LINES} more`] : some)}.`;
};

/** What will not come along, in sentences; empty when everything does. */
export function leftSaid(read: Pick<FileRead, "left" | "empty" | "shortened" | "unread">, plan: Pick<ImportPlan, "joined">, source = "the file"): string[] {
  const { photo = 0, [LINKED_PHOTO]: linked = 0, ...others } = read.left;
  const left = Object.entries(others).filter(([, n]) => n > 0);
  return [
    left.length ? `People does not keep ${listed(left.map(([w]) => PLURAL(w, 2)))}, so ${listed(left.map(([w, n]) => `${n} ${PLURAL(w, n)}`))} will be left out.` : "",
    photo ? `${many(photo, "photo", "photos")} could not be read and will be left out.` : "",
    linked ? `${many(linked, "photo is only a link", "photos are only links")} to the web. People does not open those, so ${linked === 1 ? "it" : "they"} will be left out.` : "",
    plan.joined ? `${many(plan.joined, "card", "cards")} for someone already in ${source} ${plan.joined === 1 ? "is" : "are"} joined into one.` : "",
    read.empty ? `${many(read.empty, "empty card is", "empty cards are")} skipped.` : "",
    read.shortened ? `${many(read.shortened, "very long detail is", "very long details are")} shortened.` : "",
    unreadSaid(read.unread ?? []),
  ].filter(Boolean);
}

/** The photos of an import: how many are ready, and how many people have one at the end. */
export const photosSaid = (done: number, total: number, good: number): string =>
  done < total ? `Reading photos: ${done.toLocaleString("en")} of ${total.toLocaleString("en")}.` : good ? `${peopleSaid(good)} ${good === 1 ? "comes" : "come"} with a photo.` : "";

/** `n`: people of the import who come with the names of others. */
export const connectedSaid = (n: number): string => `${peopleSaid(n)} ${n === 1 ? "comes" : "come"} with who they are connected to, such as a partner or a child.`;

/** What is not brought in from Keep in touch: what stays there, and those past the most that one search gives. */
export const keptThere = (total: number): string[] => [
  "Notes, gift ideas, talks and how you know them stay in Keep in touch.",
  total > SEARCH_MOST ? `These are the first ${SEARCH_MOST} of ${total} people there. For the rest, choose “Export as contacts” under More in Keep in touch, then import that file here.` : "",
].filter(Boolean);

/** The one button of an import: it says exactly what a press will do. */
export function importButton(add: number, fill: number): string {
  if (add && fill) return `Add ${add} and update ${fill}`;
  if (fill) return `Update ${peopleSaid(fill)}`;
  return add ? `Add ${peopleSaid(add)}` : "Nothing chosen";
}

// ---------------------------------------------------------------- a card as rows
export type FactKind = "nickname" | "role" | "company" | "phone" | "email" | "birthday" | "date" | "zone" | "address" | "link" | "tag" | "about";
export interface Fact { kind: FactKind; label: string; value: string }
export const KIND_WORD: Record<TypedKind, string> = { name: "Name", nickname: "Nickname", email: "Email", phone: "Phone", link: "Link", address: "Address", company: "Company", role: "Role", birthday: "Birthday", tag: "Tag", about: "About" };

/** Everything on a card but its name, in the order a card is read. */
export function factsOf(c: Draft): Fact[] {
  const out: Fact[] = [];
  const one = (kind: FactKind, label: string, value?: string) => { if (value?.trim()) out.push({ kind, label, value: value.trim() }); };
  one("nickname", "Nickname", c.nickname);
  one("role", "Role", c.role);
  one("company", "Company", c.company);
  for (const d of c.phones) one("phone", "Phone", d.value);
  for (const d of c.emails) one("email", "Email", d.value);
  if (c.birthday) one("birthday", "Birthday", dayWords(c.birthday));
  for (const d of c.dates) one("date", d.label || "Date", dayWords(d));
  if (c.zone) one("zone", "Time zone", zoneName(c.zone));
  for (const d of c.addresses) one("address", "Address", d.value);
  for (const d of c.links) one("link", "Link", d.value);
  if (c.tags.length) one("tag", c.tags.length === 1 ? "Tag" : "Tags", c.tags.join(", "));
  one("about", "About", c.about);
  return out;
}
/** The card as plain text, to pass on in a message. Tags and what was written about them stay here: they are the person's own words. */
export function cardText(c: Draft): string {
  const facts = factsOf(c).filter((f) => f.kind !== "tag" && f.kind !== "about" && f.kind !== "nickname" && f.kind !== "zone" && f.value !== shownName(c));
  const kindOf = new Map([...c.phones, ...c.emails, ...c.addresses, ...c.links].map((d) => [d.value.trim(), d.label?.trim()]));
  return [shownName(c), ...facts.map((f) => { const kind = kindOf.get(f.value); return `${f.label}${kind ? ` (${kind})` : ""}: ${f.value.replace(/\s*\n\s*/g, ", ")}`; })].join("\n");
}
/** How many details a card holds, its name among them; each tag counts. */
export const detailCount = (c: Draft): number => factsOf(c).filter((f) => f.kind !== "tag").length + c.tags.length + (c.name.trim() ? 1 : 0);

/** The tags that fit one line of the list beside "More": at most five, fewer when their words are long. */
export function tagsInSight(tags: { tag: string }[], most = 5, room = 27): number {
  let used = 0, n = 0;
  for (const t of tags) { used += Math.min(t.tag.length, 18) + 3; if (n && (n >= most || used > room)) break; n++; }
  return n;
}
