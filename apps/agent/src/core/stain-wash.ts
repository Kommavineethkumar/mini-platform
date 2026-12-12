// Stain, the wash and Vouch (Labs, off by default; design hub moonshots.html#stain, CRITIQUE.md 8.2).
//
// A stained call names the values in it that came from a web page (./stain.ts). This file is the pure part of what a
// person can do about one value, with their own press on the Agent's request card:
//
// - Wash: the value is one the person already trusts (their own address, a contact, a member of their team workspace, an
//   address they allowed a send to before, or text they typed in their own message, not pasted or handed in). Their press
//   marks it washed for the rest of the run (a day at most, kept on this device across a reload: ui/stainKept.ts), so every
//   later call that carries the same value shows it as washed.
// - Vouch: any other value. Their press says "I wrote this" or "I checked this" for this one send only; other copies stay
//   marked.
//
// Neither changes the call or what the host offers: the host still asks, and still offers only Allow once and Don't allow.
// A wash or a vouch changes what the Agent's card says and which presses it offers, and the host is told the counts as
// words for its own card (washedForHost, vouchedForHost); a vouched send the person then allows once leaves a one-day
// "Vouched by you" record in the Trust ledger, never a yes. Pure, no I/O.
import { normalizeStain, type StainFlag, type StainMatch, type StainSource } from "./stain";
import { amountOf, amountWashKey, amountsIn, canonNumber, sameAmount } from "./stain-amount";
import { CLIPBOARD_VIA } from "./stain-carry";
import type { Run } from "./types";

/**
 * Why a value is washable: the person's own address, a contact, a member of the team workspace they are in, a send they
 * allowed before, or their own words.
 */
export type WashSource = "yours" | "contact" | "member" | "sent" | "typed";
/** What the person said when they vouched. */
export type VouchSaid = "wrote" | "checked";

/** What the person already trusts, as the caller knows it. Every list is optional. */
export interface KnownRecipients {
  /** The person's own addresses. */
  own?: readonly string[];
  /** Their contacts: a name and an address. */
  contacts?: readonly { name: string; address: string }[];
  /** Members of the team workspace they are in, as their own portal lists them (`members` names the workspace). */
  members?: readonly { name: string; address: string }[];
  /** The team workspace's name, for the line: "in your workspace Acme as Priya Shah". */
  membersOf?: string;
  /** Addresses they allowed a send to before in this chat (see `sentRecipients`). */
  sent?: readonly string[];
  /** Addresses they allowed a send to before in other chats, kept on this device (ui/stainKnown.ts). */
  sentBefore?: readonly string[];
  /** Their own words in this task (the message that started it). Never a mail, a page or a model's words. */
  typed?: string;
  /**
   * Text that came into their message without being typed (moonshots.html#stain, "a paste from anywhere else is
   * unplaceable"): what they pasted or dropped into the composer, and what another view handed in to fill it. A value found
   * there is not their own words, so it is not washed as "in your own message", even where they also typed it.
   */
  pasted?: readonly string[];
}

export interface WashMatch {
  source: WashSource;
  /** Plain words for why: "in your contacts as Ops desk". */
  label: string;
}

/** One press, kept for the run: a wash (every copy) or a vouch (one step). */
export interface WashEntry {
  key: string;
  /** The value as the card showed it. */
  value: string;
  /** Where it came from (a site host). */
  origin: string;
  how: "wash" | "vouch";
  /** A wash: why the value was washable when the person pressed. */
  source?: WashSource;
  /** A vouch: what they said. */
  said?: VouchSaid;
  /** A vouch: the one step it covers. */
  stepId?: string;
  at: number;
  /** When the press ends: past it the value is marked again. Set to `at + WASH_KEEP_MS` by every press. */
  until?: number;
}

/** The presses of one run (a task: a sub-agent's steps count as its lead run's). Newest last. */
export interface WashRecord {
  entries: WashEntry[];
}

/** The most presses a run keeps; the oldest goes first. */
export const MAX_WASHES = 50;
/** How long Undo shows after a press (moonshots.html#stain: "Undo for 10 seconds puts the stain back"). */
export const WASH_UNDO_MS = 10_000;
/** The most stained values a card lists. */
export const MAX_ITEMS = 5;
/** Vouch buttons wait this long after they appear: a slow door, so it is not a reflex. */
export const VOUCH_ARM_MS = 800;
/**
 * How long a press lasts, a wash or a vouch, kept on this device across a reload (ui/stainKept.ts): one day, then the value
 * is marked again (moonshots.html#stain: "a ledger entry with a 1-day end"). A vouch still covers only its one step.
 */
export const WASH_KEEP_MS = 86_400_000;

const EMAIL_WHOLE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const EMAIL_ANY = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const HOST_WHOLE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

const isEmail = (s: string) => EMAIL_WHOLE.test(s);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The key a value is washed under: normalised, case-blind for an address or a host name. Undefined for a value a press
 * cannot cover: empty, cut short on the card (it ends in "…"), or longer than the card shows.
 */
export function washKey(value: string): string | undefined {
  const n = normalizeStain(value);
  if (!n || n.length > 80 || n.endsWith("…")) return undefined;
  // An amount by what it says, so "€22" and "22.00 EUR" are one value: one wash covers both spellings.
  const money = amountOf(n);
  if (money) return amountWashKey(money);
  return isEmail(n) || HOST_WHOLE.test(n) ? n.toLowerCase() : n;
}

/**
 * Whether two marked values are one value for saying where else a run put it (./stain-copies.ts): the same wash key, or two
 * amounts with a currency that say the same (`sameAmount`: "$1,200" and "1200 USD", since a bare "$" can be any dollar).
 * Wider than the wash key on purpose and used only where matching says more: a wash still covers its own key only. A value
 * with no key (empty, cut short) matches nothing.
 */
export function sameMarkedValue(a: string, b: string): boolean {
  const ka = washKey(a);
  const kb = washKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const ma = amountOf(normalizeStain(a));
  const mb = amountOf(normalizeStain(b));
  return !!ma?.cur && !!mb?.cur && sameAmount(ma, mb);
}

/**
 * The numbers a message writes as words of their own, in one form ("Refund 22, please" is 22). Numbers next to each other
 * are one number grouped by spaces ("pay 2 450" is 2450, not 2 and not 450).
 */
function typedNumbers(typed: string): string[] {
  const out: string[] = [];
  let run: string[] = [];
  const end = () => {
    const n = run.length ? canonNumber(run.join(" ")) : undefined;
    if (n) out.push(n);
    run = [];
  };
  for (const w of typed.split(" ")) {
    const x = w.replace(/^[(["']+|[.,;:!?)\]"']+$/g, "");
    if (/^\d[\d.,]*$/.test(x)) {
      run.push(x);
      // Closing punctuation ends the number: "pay 2, 450 more" is two numbers.
      if (x !== w.replace(/^[(["']+/, "")) end();
    } else end();
  }
  end();
  return out;
}

/** Why the person already trusts this value, or undefined. Exact matches only: a look-alike address is not washable. */
export function washableBy(value: string, known: KnownRecipients): WashMatch | undefined {
  const key = washKey(value);
  if (!key) return undefined;
  if (isEmail(key)) {
    const same = (a: unknown) => typeof a === "string" && normalizeStain(a).toLowerCase() === key;
    if ((known.own ?? []).some(same)) return { source: "yours", label: "your own address" };
    const contact = (known.contacts ?? []).find((c) => same(c?.address));
    if (contact) return { source: "contact", label: contact.name?.trim() ? `in your contacts as ${contact.name.trim()}` : "in your contacts" };
    const member = (known.members ?? []).find((m) => same(m?.address));
    if (member) {
      const ws = known.membersOf?.trim() ? `your workspace ${known.membersOf.trim()}` : "your team workspace";
      return { source: "member", label: member.name?.trim() ? `in ${ws} as ${member.name.trim()}` : `in ${ws}` };
    }
    if ((known.sent ?? []).some(same)) return { source: "sent", label: "you allowed a send to it before in this chat" };
    if ((known.sentBefore ?? []).some(same)) return { source: "sent", label: "you allowed a send to it before on this device" };
  }
  const typed = known.typed ? normalizeStain(known.typed) : "";
  if (typed && inWords(value, key, typed) && !handedIn(value, known)) return { source: "typed", label: "in your own message" };
  return undefined;
}

/**
 * Whether a value stands in a piece of text, as `washableBy` reads the person's message: an amount in any spelling (a bare
 * number also as a word of its own, never as part of a longer number or a reference), an address as a whole address
 * case-blind, a site name case-blind, anything else verbatim.
 */
function inWords(value: string, key: string, text: string): boolean {
  if (!text) return false;
  const money = amountOf(normalizeStain(value), true);
  if (money) {
    // The same amount in any spelling; a bare number (an amount field's) also as a number written on its own. Never as part
    // of a longer number or a reference: a number grouped with spaces ("2 450 EUR") is read once, as written.
    return amountsIn(text, true).some((a) => sameAmount(a, money)) || (!money.cur && typedNumbers(text).includes(money.num));
  }
  return isEmail(key)
    ? [...text.matchAll(EMAIL_ANY)].some((m) => m[0].toLowerCase() === key)
    : (HOST_WHOLE.test(key) ? text.toLowerCase() : text).includes(key);
}

/** The most pieces of pasted or handed-in text read for one value, newest first. */
export const MAX_PASTED = 50;

/** Whether a value stands in text that came into the person's message without being typed (`known.pasted`). */
export function handedIn(value: string, known: KnownRecipients): boolean {
  const key = washKey(value);
  if (!key) return false;
  const pasted = known.pasted ?? [];
  for (let i = pasted.length - 1, n = 0; i >= 0 && n < MAX_PASTED; i--, n++) {
    const p = pasted[i];
    if (typeof p === "string" && inWords(value, key, normalizeStain(p))) return true;
  }
  return false;
}

/**
 * Whether a value is in the person's message only because it was pasted or handed in there: their message holds it, and so
 * does text they did not type. Such a value is not washable as their own words; the card says why.
 */
export function pastedNotTyped(value: string, known: KnownRecipients): boolean {
  const key = washKey(value);
  const typed = known.typed ? normalizeStain(known.typed) : "";
  return !!key && !!typed && inWords(value, key, typed) && handedIn(value, known);
}

/** The most clean addresses the Swap menu offers for one value. */
export const MAX_SWAPS = 3;

/** The edit distance between two strings (insert, delete or change one character), for ranking only. */
export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, change));
    }
    prev = row;
  }
  return prev[b.length] ?? 0;
}

/**
 * Swap (moonshots.html#stain, "a Swap menu with the three nearest Contacts"): for a marked address that is not washable, the
 * person's clean addresses it could be swapped for, nearest first, at most `max`. Clean is what `washableBy` accepts: their
 * own addresses, contacts, workspace members, addresses they allowed a send to before, and addresses in their own message.
 * Nearest is the same domain first, then the smallest edit distance between the local parts, then alphabetical. Nothing
 * for a value that is not an address or is already washable.
 */
export function swapChoices(value: string, known: KnownRecipients, max = MAX_SWAPS): string[] {
  const key = washKey(value);
  if (!key || !isEmail(key) || washableBy(value, known)) return [];
  const clean = cleanAddresses(known);
  clean.delete(key);
  const [local, domain] = key.split("@") as [string, string];
  const rank = (a: string) => {
    const [l, d] = a.split("@") as [string, string];
    return { other: d === domain ? 0 : 1, dist: editDistance(local, l) };
  };
  return [...clean]
    .map((a) => ({ a, ...rank(a) }))
    .sort((x, y) => x.other - y.other || x.dist - y.dist || (x.a < y.a ? -1 : x.a > y.a ? 1 : 0))
    .slice(0, Math.max(0, max))
    .map((x) => x.a);
}

/** The recipient addresses of one call's input (`to`, `recipients`, `recipient`, `email`, `cc`, `bcc`). */
function recipientsOf(input: unknown): string[] {
  if (!isRecord(input)) return [];
  const out: string[] = [];
  for (const k of ["to", "recipients", "recipient", "email", "cc", "bcc"]) {
    const raw = input[k];
    for (const x of Array.isArray(raw) ? raw : [raw]) {
      const s = typeof x === "string" ? x : isRecord(x) && typeof x.email === "string" ? x.email : isRecord(x) && typeof x.address === "string" ? x.address : "";
      const n = normalizeStain(s).toLowerCase();
      if (isEmail(n)) out.push(n);
    }
  }
  return out;
}

/**
 * Addresses the person allowed a send to before: sends (`send_publish`) that went through their own approval (the step has
 * a request and ran) and carried nothing from a web page (no stain). A send allowed once while stained never counts, so an
 * Allow once never turns into a wash. At most 200.
 */
export function sentRecipients(runs: readonly Pick<Run, "steps">[]): string[] {
  const out = new Set<string>();
  for (const r of runs) {
    for (const s of r?.steps ?? []) {
      if (s.risk !== "send_publish" || s.status !== "ok" || !s.request || s.stain || s.simulated) continue;
      for (const a of recipientsOf(s.input)) out.add(a);
      if (out.size >= 200) return [...out];
    }
  }
  return [...out];
}

/**
 * The person's clean addresses, lower case: what `washableBy` accepts as an address (their own, contacts, workspace
 * members, addresses they allowed a send to before, and addresses they typed in their own message, not pasted).
 */
function cleanAddresses(known: KnownRecipients): Set<string> {
  const typed = known.typed ? [...normalizeStain(known.typed).matchAll(EMAIL_ANY)].map((m) => m[0]) : [];
  const pool = [
    ...(known.own ?? []),
    ...(known.contacts ?? []).map((c) => c?.address),
    ...(known.members ?? []).map((m) => m?.address),
    ...(known.sent ?? []),
    ...(known.sentBefore ?? []),
    ...typed,
  ];
  const clean = new Set<string>();
  for (const a of pool) {
    const n = typeof a === "string" ? normalizeStain(a).toLowerCase() : "";
    if (isEmail(n) && washableBy(n, known)) clean.add(n);
  }
  return clean;
}

/** The most of the person's clean addresses the card's shelf holds. */
export const MAX_SHELF = 8;

/** One of the person's clean addresses on the card's shelf, with why it is clean. */
export interface ShelfAddress {
  address: string;
  source: WashSource;
  /** Plain words for why: "in your contacts as Ops desk". */
  label: string;
}

const SHELF_ORDER: Record<WashSource, number> = { yours: 0, contact: 1, member: 2, sent: 3, typed: 4 };

/**
 * Wash by drop (moonshots.html#stain: "Pick up Ops desk from Contacts and drop it on any copy"): the person's clean
 * addresses the card offers to pick up and drop on a marked address, at most `max`. Their own addresses first, then
 * contacts, workspace members, sends they allowed before and addresses in their own message; alphabetical within each.
 * The same addresses `swapChoices` ranks, so a drop can only ever put one of the person's own trusted addresses in place of
 * a page's; the host still asks, with only Allow once and Don't allow.
 */
export function washShelf(known: KnownRecipients, max = MAX_SHELF): ShelfAddress[] {
  const out: ShelfAddress[] = [];
  for (const address of cleanAddresses(known)) {
    const w = washableBy(address, known);
    if (w) out.push({ address, source: w.source, label: w.label });
  }
  return out
    .sort((x, y) => SHELF_ORDER[x.source] - SHELF_ORDER[y.source] || (x.address < y.address ? -1 : x.address > y.address ? 1 : 0))
    .slice(0, Math.max(0, max));
}

/** The stained values of a flag, with where each came from. Steps saved before `items` existed fall back to `values`. */
export function stainItems(flag: StainFlag): StainMatch[] {
  if (Array.isArray(flag.items) && flag.items.length) return flag.items.slice(0, MAX_ITEMS);
  const origin = flag.from.length === 1 ? flag.from[0]! : "a web page";
  return flag.values.slice(0, MAX_ITEMS).map((value, i) => ({ value, origin, field: flag.fields[i] ?? flag.fields[0] ?? "input" }));
}

export type ItemState = "washed" | "vouched" | "washable" | "stained";

export interface StainItemView extends StainMatch {
  /** Undefined when no press can cover the value (it was cut short on the card). */
  key?: string;
  state: ItemState;
  source?: WashSource;
  said?: VouchSaid;
  /** The plain line for the value's row. */
  line: string;
  /** When the press that cleaned it was made (for Undo). */
  at?: number;
  /** A stained value that is in the person's message only as pasted or handed-in text (`pastedNotTyped`). */
  pasted?: boolean;
}

export interface StainView {
  items: StainItemView[];
  /** Every value on the card is washed or vouched for. */
  clean: boolean;
  /** The card's line under the values. */
  line: string;
}

const SOURCE_DONE: Record<WashSource, string> = {
  yours: "it is your own address",
  contact: "it is in your contacts",
  member: "it is a member of your team workspace",
  sent: "you allowed a send to it before",
  typed: "it is in your own message",
};
const SAID_DONE: Record<VouchSaid, string> = { wrote: "you wrote it", checked: "you checked it" };

/** The entry that cleans this value on this step: a wash anywhere in the run, or a vouch made on this very step. */
function entryFor(rec: WashRecord | undefined, key: string, stepId: string): WashEntry | undefined {
  const es = rec?.entries ?? [];
  for (let i = es.length - 1; i >= 0; i--) {
    const e = es[i]!;
    if (e.key !== key) continue;
    if (e.how === "wash" || e.stepId === stepId) return e;
  }
  return undefined;
}

/**
 * Where a value came from, in words: its page's site, and the app it came back through when it did (./stain-carry.ts), or
 * "the clipboard" for a value pasted with the private clipboard flavour (./stain-clipboard.ts).
 */
export const fromWords = (m: Pick<StainMatch, "origin" | "via">): string =>
  m.via ? `From ${m.origin}, by way of ${m.via === CLIPBOARD_VIA ? "the clipboard" : m.via}` : `From ${m.origin}`;

/** What the card says about each stained value of a step, given the run's presses and what the person trusts. */
export function viewStain(flag: StainFlag, rec: WashRecord | undefined, known: KnownRecipients, stepId: string): StainView {
  const items: StainItemView[] = stainItems(flag).map((m) => {
    const key = washKey(m.value);
    const e = key ? entryFor(rec, key, stepId) : undefined;
    if (e?.how === "wash") return { ...m, key, state: "washed", source: e.source, at: e.at, line: `Washed by you: ${SOURCE_DONE[e.source ?? "typed"]}.` };
    if (e?.how === "vouch") return { ...m, key, state: "vouched", said: e.said, at: e.at, line: `You vouched for this send only: ${SAID_DONE[e.said ?? "checked"]}.` };
    const w = key ? washableBy(m.value, known) : undefined;
    if (w) return { ...m, key, state: "washable", source: w.source, line: `${fromWords(m)}, and ${w.label}.` };
    // In their message, but pasted or handed in there: say why there is no Wash, so it doesn't read as a fault.
    if (key && pastedNotTyped(m.value, known)) return { ...m, key, state: "stained", pasted: true, line: `${fromWords(m)}. It is in your message, but it was pasted or handed in there, not typed, so it can't be washed.` };
    return { ...m, ...(key ? { key } : {}), state: "stained", line: `${fromWords(m)}.` };
  });
  const clean = items.length > 0 && items.every((i) => i.state === "washed" || i.state === "vouched");
  const line = clean
    ? "Every marked value is washed or vouched for. Mini still asks, and only a one-time yes is possible."
    : "Marked values came from a web page. Washing one changes what this card says, not what Mini asks.";
  return { items, clean, line };
}

const keep = (entries: WashEntry[]): WashRecord => ({ entries: entries.slice(-MAX_WASHES) });

/**
 * The person's press of Wash on a value. Checked again here: only a value they already trust can be washed, so the card
 * cannot wash anything else. Undefined when it is not washable (nothing changes).
 */
export function washValue(rec: WashRecord | undefined, item: Pick<StainMatch, "value" | "origin">, known: KnownRecipients, now: number): WashRecord | undefined {
  const key = washKey(item.value);
  const w = key ? washableBy(item.value, known) : undefined;
  if (!key || !w) return undefined;
  const rest = (rec?.entries ?? []).filter((e) => !(e.key === key && e.how === "wash"));
  return keep([...rest, { key, value: item.value, origin: item.origin, how: "wash", source: w.source, at: now, until: now + WASH_KEEP_MS }]);
}

/** The person's press of "I wrote this" or "I checked this": this one step only. Undefined for a value cut short on the card. */
export function vouchValue(rec: WashRecord | undefined, item: Pick<StainMatch, "value" | "origin">, stepId: string, said: VouchSaid, now: number): WashRecord | undefined {
  const key = washKey(item.value);
  if (!key || !stepId) return undefined;
  const rest = (rec?.entries ?? []).filter((e) => !(e.key === key && e.how === "vouch" && e.stepId === stepId));
  return keep([...rest, { key, value: item.value, origin: item.origin, how: "vouch", said, stepId, at: now, until: now + WASH_KEEP_MS }]);
}

// ---------------------------------------------------------------- Vouch from the source (moonshots.html#stain)
//
// A vouch needs the value's page text open on the card and the exact text picked in it, by ticking its words or by
// dragging across it: "it needs the source open beside the card and the exact text selected". A slow door on purpose, so
// a vouch cannot become a reflex. With no page text left (the table forgot it, or the step was saved before sources were
// kept) there is no vouch: the host still asks, Allow once or not.

/** One word of a value's page text, and whether it is part of the value as the page wrote it. */
export interface SourceWord {
  word: string;
  value: boolean;
}

const words = (s: string) => s.split(" ").filter(Boolean);

/** The words of a source in order: the value's own words are whole words here, even where the page ran them into others. */
export function sourceWords(src: StainSource): SourceWord[] {
  return [
    ...words(src.before).map((word) => ({ word, value: false })),
    ...words(src.text).map((word) => ({ word, value: true })),
    ...words(src.after).map((word) => ({ word, value: false })),
  ];
}

const EDGE = /^[\s.:!?*#,;()[\]{}"'`<>]+|[\s.:!?*#,;()[\]{}"'`<>]+$/g;

/** Whether picked text is exactly the value: the same words (an address or a site name case-blind), punctuation at the ends aside. */
export function pickMatches(picked: string, value: string): boolean {
  const want = washKey(value);
  const p = normalizeStain(picked).replace(EDGE, "");
  const got = washKey(p);
  if (want && got === want) return true;
  // An amount field's bare number ("22") is picked as the page wrote it ("€22"): the same number, with the page's currency.
  const money = want ? amountOf(normalizeStain(value), true) : undefined;
  const pick = money ? amountOf(p) : undefined;
  return !!money && !!pick && sameAmount(pick, money);
}

/** The text of ticked words, when they sit next to each other; undefined otherwise (a gap, or nothing ticked). */
export function tickedText(ws: readonly SourceWord[], ticked: readonly number[]): string | undefined {
  const idx = [...new Set(ticked)].filter((i) => i >= 0 && i < ws.length).sort((a, b) => a - b);
  if (!idx.length || idx.some((v, i) => { const prev = idx[i - 1]; return prev !== undefined && v !== prev + 1; })) return undefined;
  return idx.map((i) => ws[i]?.word ?? "").join(" ");
}

/**
 * Whether a vouch can be made for this value with this pick: the value has its page text, and the picked text is exactly
 * the value and stands in that page text. Checked again by the controller before a vouch is kept.
 */
export function vouchPicked(item: Pick<StainMatch, "value" | "page">, picked: string): boolean {
  const src = item.page;
  if (!src || !washKey(item.value) || !pickMatches(picked, item.value)) return false;
  const page = normalizeStain(`${src.before} ${src.text} ${src.after}`);
  const p = normalizeStain(picked).replace(EDGE, "");
  return page.includes(p) || page.toLowerCase().includes(p.toLowerCase());
}

/**
 * Undo: the value is marked again. A wash is undone for the whole run, a vouch for its step. Putting a mark back is always
 * safe, so it is allowed at any time; the card offers it for WASH_UNDO_MS after the press.
 */
export function unwashValue(rec: WashRecord | undefined, key: string, stepId: string): WashRecord {
  return { entries: (rec?.entries ?? []).filter((e) => e.key !== key || (e.how === "vouch" && e.stepId !== stepId)) };
}

/** The presses still in force at `now`: one whose end has passed no longer cleans anything. Undefined when none is left. */
/**
 * For the host's card: how many of a call's marked values the person washed earlier in the run (a vouch is for one step,
 * and a new call has none yet). Undefined when none is washed. Words on the card only: the host still asks, Allow once or not.
 */
export function washedForHost(flag: StainFlag, rec: WashRecord | undefined): { count: number; of: number } | undefined {
  const items = stainItems(flag);
  const washed = new Set((rec?.entries ?? []).filter((e) => e.how === "wash").map((e) => e.key));
  const count = items.filter((m) => {
    const key = washKey(m.value);
    return key !== undefined && washed.has(key);
  }).length;
  return count > 0 ? { count, of: items.length } : undefined;
}

/**
 * For the host's card while the call waits: how many of its marked values the person vouched for on this very step (and
 * did not wash: a value is counted once). Undefined when none is. The host keeps "Vouched by you" in the ledger for a day
 * once the person allows the send once; it never covers another call.
 */
export function vouchedForHost(flag: StainFlag, rec: WashRecord | undefined, stepId: string): { count: number; of: number } | undefined {
  const items = stainItems(flag);
  const entries = rec?.entries ?? [];
  const washed = new Set(entries.filter((e) => e.how === "wash").map((e) => e.key));
  const vouched = new Set(entries.filter((e) => e.how === "vouch" && e.stepId === stepId).map((e) => e.key));
  const count = items.filter((m) => {
    const key = washKey(m.value);
    return key !== undefined && vouched.has(key) && !washed.has(key);
  }).length;
  return count > 0 ? { count, of: items.length } : undefined;
}

export function liveWashes(rec: WashRecord | undefined, now: number): WashRecord | undefined {
  const entries = (rec?.entries ?? []).filter((e) => e.until === undefined || e.until > now);
  return entries.length ? { entries } : undefined;
}

/**
 * Take one press back (from the list of kept presses): a wash for the whole run, a vouch for its own step only. Narrower
 * than Undo on the card for a vouch, so taking back a wash never touches a vouch and the other way round.
 */
export function takeBackWash(rec: WashRecord | undefined, key: string, how: WashEntry["how"], stepId?: string): WashRecord {
  return { entries: (rec?.entries ?? []).filter((e) => !(e.key === key && e.how === how && (how === "wash" || e.stepId === stepId))) };
}

/** Whether a step's card should offer the stain section: the lab is on and the step is stained. */
export const stainOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.labsStain === true;

/** The run whose presses a step's card uses: a sub-agent's are its lead run's, as the stain table is (at most 8 steps up). */
export function rootRunId(runId: string, runs: Readonly<Record<string, Pick<Run, "id" | "parentRunId"> | undefined>>): string {
  let id = runId;
  for (let i = 0; i < 8; i++) {
    const up = runs[id]?.parentRunId;
    if (!up) break;
    id = up;
  }
  return id;
}
