// A card to hand to someone in the room: which of its details go in, the vCard a phone reads from a code, and the same as
// plain text. Pure. What may go in is written out here, one kind at a time, so that nothing else can: not what the person
// wrote about someone, not tags, not days to talk again, not the nickname they use, not where the card came from.
import type { Contact, Detail } from "../types";
import { dayWords } from "./days";
import { oneLine, writeVcard } from "./vcard";

/**
 * Bytes one code may hold: the kit's largest (`encodeQr`, version 10, 57 squares a side). Not a wish for more: at the size the
 * page draws it, a denser code is hard for an older phone to read from a screen.
 */
export const CODE_BYTES = 271;

export type PartKind = "phone" | "email" | "work" | "address" | "link" | "birthday";
/** A detail that can be ticked. `key` stays the same for as long as the detail reads the same, so a choice can be remembered. */
export interface CardPart { key: string; kind: PartKind; label: string; value: string }

const lines = (s: string): string => s.trim().replace(/\s*[\r\n]+\s*/g, ", ");
const keyOf = (kind: PartKind, d: Detail): string => `${kind}:${d.value}`;

/** What can go in beside the name, in the order it is shown. The name always goes in. */
export function partsOf(c: Contact): CardPart[] {
  const some = (kind: PartKind, word: string, list: readonly Detail[]): CardPart[] => list.filter((d) => d.value.trim())
    .map((d) => ({ key: keyOf(kind, d), kind, label: d.label?.trim() ? `${word}, ${oneLine(d.label)}` : word, value: lines(d.value) }));
  const work = [c.role, c.company].map((s) => oneLine(s ?? "")).filter(Boolean).join(", ");
  const all = [
    ...some("phone", "Phone", c.phones),
    ...some("email", "Email", c.emails),
    ...(work ? [{ key: "work", kind: "work" as const, label: c.company?.trim() ? "Company" : "Role", value: work }] : []),
    ...some("address", "Address", c.addresses),
    ...some("link", "Link", c.links),
    ...(c.birthday ? [{ key: "birthday", kind: "birthday" as const, label: "Birthday", value: dayWords(c.birthday) }] : []),
  ];
  return all.filter((p, i) => all.findIndex((x) => x.key === p.key) === i);
}

/** The card with only what is ticked. Built from nothing, never by taking things away. */
export function pickCard(c: Contact, on: ReadonlySet<string>): Contact {
  const some = (kind: PartKind, list: readonly Detail[]) => list.filter((d, i) => on.has(keyOf(kind, d)) && list.findIndex((x) => x.value === d.value) === i);
  return {
    id: c.id, name: c.name, createdAt: 0, updatedAt: 0, tags: [], dates: [],
    phones: some("phone", c.phones), emails: some("email", c.emails), addresses: some("address", c.addresses), links: some("link", c.links),
    ...(on.has("work") && c.company ? { company: c.company } : {}), ...(on.has("work") && c.role ? { role: c.role } : {}),
    ...(on.has("birthday") && c.birthday ? { birthday: c.birthday } : {}),
  };
}

/** What the code holds. */
export const codeText = (c: Contact, on: ReadonlySet<string>): string => writeVcard([pickCard(c, on)], true).trimEnd();
const fits = (c: Contact, on: ReadonlySet<string>): boolean => new TextEncoder().encode(codeText(c, on)).byteLength <= CODE_BYTES;

/**
 * What is ticked the first time: ways to reach them, where they work and their links, as far as one code holds them. An
 * address may be someone's home and a birthday is private, so those wait for a press.
 */
export function startWith(c: Contact): string[] {
  const parts = partsOf(c);
  const of = (kind: PartKind) => parts.filter((p) => p.kind === kind);
  const [phones, emails] = [of("phone"), of("email")];
  const wanted = [...phones.slice(0, 1), ...emails.slice(0, 1), ...of("work"), ...phones.slice(1), ...emails.slice(1), ...of("link")].map((p) => p.key);
  if (!fits(c, new Set())) return wanted;
  const on = new Set<string>();
  for (const key of wanted) if (fits(c, new Set([...on, key]))) on.add(key);
  return [...on];
}

/** The ways a sentence names one, and one of several. */
const WORDS: Record<PartKind, [string, string]> = {
  address: ["the address", "one address"], link: ["the link", "one link"], birthday: ["the birthday", "the birthday"],
  work: ["the company", "the company"], email: ["the email", "one email"], phone: ["the phone number", "one phone number"],
};
/** What is missed least goes first. */
const LEAVE: PartKind[] = ["address", "link", "birthday", "work", "email", "phone"];

/** A sentence when one code cannot hold all of it, with what to leave out; null when it fits. */
export function tooMuch(c: Contact, on: ReadonlySet<string>): string | null {
  if (fits(c, on)) return null;
  if (!fits(c, new Set())) return "This name is too long for a code. Copy the card as text or save it as a file instead.";
  const ticked = partsOf(c).filter((p) => on.has(p.key));
  // The last of a kind goes before the first.
  const order = LEAVE.flatMap((kind) => ticked.filter((p) => p.kind === kind).reverse());
  const say = (p: CardPart) => WORDS[p.kind][ticked.filter((x) => x.kind === p.kind).length > 1 ? 1 : 0];
  const without = (gone: CardPart[]) => new Set([...on].filter((k) => !gone.some((p) => p.key === k)));
  const one = order.find((p) => fits(c, without([p])));
  if (one) return `That is too much for one code. Leave out ${say(one)}.`;
  const [a, b] = order;
  if (a && b && a.kind !== b.kind && fits(c, without([a, b]))) return `That is too much for one code. Leave out ${say(a)} and ${say(b)}.`;
  return `That is too much for one code. Leave out some of it${a ? `, ${say(a)} first` : ""}.`;
}

/** The same as lines to paste, with where they work under the name. */
export function cardText(c: Contact, on: ReadonlySet<string>): string {
  const card = pickCard(c, on);
  const parts = partsOf(card);
  return [oneLine(card.name), ...parts.filter((p) => p.kind === "work").map((p) => p.value), ...parts.filter((p) => p.kind !== "work").map((p) => `${p.label}: ${p.value}`)].join("\n");
}
