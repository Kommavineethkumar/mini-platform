// Say it, land it (Labs, core setting `labs.sayland`; docs/design/mini-vision/mobile.html#say-it-land-it), the pure model shared
// by the phone (ui/Capture.tsx, ui/sayLandQueue.ts) and the Mac's shell (ui/shell/src/state/saylandStore.ts).
//
// On the phone the person says or types a thought. Mini works out which Room it belongs to from a few word rules against the
// Room names and the words of their recent items, which the Mac publishes in its Remote state while the lab is on (the digest,
// carried as one status item, `SAYLAND_STATUS`). Nothing here asks a model or the network. What it understood shows as chips;
// a chip it is unsure of (which Room, or which of the words the speech engine heard) must be settled before "Send to the Mac".
// A capture goes over the existing Remote link only, as `focus_app {appId: "core", viewId: "sayland", openIfClosed: false,
// params}`: the host passes a core focus straight to the desktop shell and opens nothing. The shell lands it in the Room's
// Notes as a new line (Patch cables' `cable.in`, as if typed), or, when the person said "ask" or "compare", in the Agent's
// message box as a draft that is never sent. It reports back what happened through the same digest.
//
// A thought that is only a web address stays that address: it is never cut, capitalised, dated or read for words. When the
// computer says it can (`can: ["open"]`, its Browser is there), it is offered "Open on your computer" first, and the shell opens it
// in the Browser once the person has pressed that. An older computer never says so and gets it as a line, as before.
import { siteOf, webLink } from "./tophone";

export const SAYLAND_STATUS = "core.sayland";
export const SAYLAND_VIEW = "sayland";
/** The longest thought the phone sends. */
export const SAY_TEXT_MAX = 400;
export const MAX_ROOMS = 24;
/** Recent-item words per Room in the digest. */
export const MAX_WORDS = 30;
/** Results the Mac keeps reporting. */
export const MAX_RESULTS = 12;
/** Captures the phone keeps. */
export const MAX_QUEUE = 20;
/** A capture the Mac took but never reported on is sent again after this long (the Mac drops one it already has). */
export const RESEND_MS = 30_000;

export type LandTo = "notes" | "agent" | "browser";
export interface DigestRoom { id: string; name: string; words: string[] }
/** `waiting`: the Mac holds it until its Room is open; `held`: the Mac could not land it (`reason` says why). */
export type ResultState = "landed" | "waiting" | "held" | "undone";
export interface LandResult { id: string; state: ResultState; roomName: string; to: LandTo; reason?: string }
export interface SayDigest {
  v: 1; rooms: DigestRoom[]; current: string | null; results: LandResult[];
  /** What else the computer takes: `open`, a web address to open in its Browser. */
  can?: "open"[];
}

export interface CaptureWire { sayland: 1; kind: "capture"; id: string; line: string; room: string | null; roomName: string; to: LandTo; at: number }
export interface UndoWire { sayland: 1; kind: "undo"; id: string }
export type SayWire = CaptureWire | UndoWire;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,64}$/;

// ---------------------------------------------------------------- words

/** A control, format or direction-override character: shown as a space, never kept. */
const hidden = (c: number) => c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff;

/** A captured line: a web address whole, anything else as `cleanLine` has it. */
const lineIn = (raw: unknown): string => webLink(raw) ?? cleanLine(raw);

/** Hidden and control characters out, line breaks and runs of space to one space, trimmed, cut to `max`. */
export function cleanLine(raw: unknown, max = SAY_TEXT_MAX): string {
  if (typeof raw !== "string") return "";
  let plain = "";
  for (const ch of raw) plain += hidden(ch.codePointAt(0) ?? 0) ? " " : ch;
  const one = plain.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

const STOP = new Set(["a", "an", "the", "to", "of", "in", "on", "for", "and", "or", "please", "mini", "my", "me", "it", "this", "that", "with", "can", "you", "could", "would", "i", "want", "let", "lets", "s", "now", "up", "some", "from", "into", "at", "by", "is", "be", "just", "about", "add", "put", "note", "remember", "remind", "do", "we", "our", "us", "should", "need", "needs", "get", "two", "new", "line"]);
const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Lower case, accents and punctuation gone. */
export function normalize(text: string): string {
  return text.slice(0, SAY_TEXT_MAX).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[‘’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** The words that carry meaning, stemmed, in order, without repeats. */
export function contentWords(text: string): string[] {
  const out: string[] = [];
  for (const w of normalize(text).split(" ")) {
    if (!w || STOP.has(w) || w.length < 2) continue;
    const s = stem(w);
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------- the digest (Mac → phone)

export interface DigestSource { id: string; name: string; titles: readonly string[] }

/** The digest the Mac publishes: each Room's name and up to MAX_WORDS words from its recent items (never the name's own). */
export function buildDigest(rooms: readonly DigestSource[], current: string | null, results: readonly LandResult[], opts: { words?: boolean; open?: boolean } = {}): SayDigest {
  const out: DigestRoom[] = [];
  for (const r of rooms.slice(0, MAX_ROOMS)) {
    const name = cleanLine(r.name, 80);
    if (!ID.test(r.id) || !name) continue;
    const own = new Set(contentWords(name));
    const words: string[] = [];
    if (opts.words !== false) {
      for (const t of r.titles) {
        for (const w of contentWords(t)) {
          if (words.length >= MAX_WORDS) break;
          if (!own.has(w) && !words.includes(w) && !/^\d+$/.test(w)) words.push(w);
        }
      }
    }
    out.push({ id: r.id, name, words });
  }
  return { v: 1, rooms: out, current: current && out.some((r) => r.id === current) ? current : null, results: results.slice(-MAX_RESULTS), ...(opts.open ? { can: ["open" as const] } : {}) };
}

const TO = (v: unknown): LandTo | null => (v === "notes" || v === "agent" || v === "browser" ? v : null);
const STATES: readonly ResultState[] = ["landed", "waiting", "held", "undone"];

/** A digest read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parseDigest(raw: unknown): SayDigest | null {
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.rooms)) return null;
  const rooms: DigestRoom[] = [];
  for (const r of raw.rooms.slice(0, MAX_ROOMS)) {
    if (!isObj(r) || typeof r.id !== "string" || !ID.test(r.id)) continue;
    const name = cleanLine(r.name, 80);
    if (!name) continue;
    const words = Array.isArray(r.words) ? r.words.filter((w): w is string => typeof w === "string" && /^[a-z0-9]{2,40}$/.test(w)).slice(0, MAX_WORDS) : [];
    rooms.push({ id: r.id, name, words });
  }
  const results: LandResult[] = [];
  for (const x of Array.isArray(raw.results) ? raw.results.slice(-MAX_RESULTS) : []) {
    if (!isObj(x) || typeof x.id !== "string" || !ID.test(x.id) || !STATES.includes(x.state as ResultState)) continue;
    const to = TO(x.to) ?? "notes";
    const reason = cleanLine(x.reason, 160);
    results.push({ id: x.id, state: x.state as ResultState, roomName: cleanLine(x.roomName, 80), to, ...(reason ? { reason } : {}) });
  }
  const current = typeof raw.current === "string" && rooms.some((r) => r.id === raw.current) ? raw.current : null;
  return { v: 1, rooms, current, results, ...(Array.isArray(raw.can) && raw.can.includes("open") ? { can: ["open" as const] } : {}) };
}

/** The status item that carries the digest in the shell's Remote state. */
export const digestItem = (d: SayDigest) => ({ appId: SAYLAND_STATUS, appName: "Thoughts from your phone", icon: "mic", sayland: d });

/** Split the Mac's status items into the digest (if the lab is on there) and the items the top bar shows. */
export function takeDigest<T>(items: readonly T[]): { digest: SayDigest | null; rest: T[] } {
  let digest: SayDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === SAYLAND_STATUS) { digest ??= parseDigest(it.sayland); continue; }
    rest.push(it);
  }
  return { digest, rest };
}

// ---------------------------------------------------------------- understanding (on the phone)

export type ChipKey = "heard" | "where" | "to" | "when";
export interface SayChoice { value: string; label: string }
export interface SayChip {
  key: ChipKey;
  /** "Where", "Heard", … */
  name: string;
  choices: SayChoice[];
  /** Index into choices, or -1 while unsure: the person must choose. */
  pick: number;
}
/** What the person settled by pressing chips. `heard` is the transcript they picked. */
export interface SaySettled { heard?: string; where?: string; to?: LandTo; when?: boolean }
export interface SayInput {
  text: string;
  /** Other transcripts the speech engine offered, when it was unsure of the first. */
  alts?: readonly string[];
}
export interface Understood {
  text: string;
  chips: SayChip[];
  /** Why Mini picked the Room ("because you said “weekly plan”"), or null when it is not sure. */
  because: string | null;
  /** The day a "Friday" or "tomorrow" names, when there is one. */
  date: Date | null;
  /** The web address, when that is all the thought is. */
  link?: string;
}

/** Choosing "Where" this lands in what is open on the Mac, not a named Room. */
export const HERE = "";
const ASK = /\b(ask|asking|compare|comparing)\b/;
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Fri, Dec 11" (fixed English words, the language Mini's own sentences are in). */
export const dayLabel = (d: Date) => `${DAY_SHORT[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;

/** The day "today", "tonight", "tomorrow" or a weekday names (the next one after today), or null. */
export function dateIn(text: string, now: Date): Date | null {
  const t = normalize(text).split(" ");
  const day = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  if (t.includes("today") || t.includes("tonight")) return day(0);
  if (t.includes("tomorrow")) return day(1);
  const w = DAYS.findIndex((d) => t.includes(d));
  if (w < 0) return null;
  return day(((w - now.getDay() + 7) % 7) || 7);
}

interface Scored { room: DigestRoom; score: number; because: string }

/** How well the words name each Room: its whole name said counts most, part of it less, its recent items' words a little. */
export function scoreRooms(text: string, rooms: readonly DigestRoom[]): Scored[] {
  const said = new Set(contentWords(text));
  const out: Scored[] = [];
  for (const room of rooms) {
    const name = contentWords(room.name);
    const named = name.filter((w) => said.has(w));
    let score = 0;
    let because = "";
    if (name.length && named.length === name.length) { score = 1; because = `you said “${room.name.toLowerCase()}”`; }
    else if (named.length) { score = 0.5 * (named.length / name.length); because = `you said “${named.join(" ")}”`; }
    const hits = room.words.filter((w) => said.has(w) && !name.includes(w));
    if (hits.length) {
      score += Math.min(0.3, 0.1 * hits.length);
      if (!because) because = `“${hits[0]}” is in its recent items`;
    }
    if (score > 0) out.push({ room, score, because });
  }
  return out.sort((a, b) => b.score - a.score);
}
/** The best match is taken as said at this score and this far ahead of the next. */
const SURE = 0.5;
const MARGIN = 0.25;

const NOTES_CHOICE: SayChoice = { value: "notes", label: "A line in Notes" };
const AGENT_CHOICE: SayChoice = { value: "agent", label: "A draft question for the Agent" };

/** A web address says nothing about a Room, a day or a question, so nothing is read out of it: open it (when the computer can), or keep it. */
function understandLink(link: string, d: SayDigest | null, settled: SaySettled): Understood {
  const what: SayChoice[] = [...(d?.can?.includes("open") ? [{ value: "browser", label: "Open on your computer" }] : []), NOTES_CHOICE, AGENT_CHOICE];
  const pick = Math.max(0, what.findIndex((c) => c.value === settled.to));
  const chips: SayChip[] = [{ key: "to", name: "What", choices: what, pick }];
  if (what[pick]?.value !== "browser") {
    const where: SayChoice[] = [{ value: HERE, label: "What is open on your computer" }, ...(d?.rooms ?? []).map((r) => ({ value: r.id, label: r.name }))];
    chips.push({ key: "where", name: "Where", choices: where, pick: Math.max(0, where.findIndex((c) => c.value === settled.where)) });
  }
  return { text: link, link, chips, because: null, date: null };
}

/** What Mini understood: the chips, each settled or not, and why. Pure: the same words, digest and choices give the same chips. */
export function understand(input: SayInput, d: SayDigest | null, now: Date, settled: SaySettled = {}): Understood {
  const link = webLink(input.text);
  if (link) return understandLink(link, d, settled);
  const chips: SayChip[] = [];
  // Heard: the speech engine was unsure, so its other transcripts are offered and one must be picked.
  const alts = [...new Set([input.text, ...(input.alts ?? [])].map((a) => cleanLine(a)).filter(Boolean))];
  let text = cleanLine(input.text);
  if (alts.length > 1) {
    const pick = settled.heard === undefined ? -1 : alts.indexOf(cleanLine(settled.heard));
    if (pick >= 0) text = alts[pick] ?? text;
    chips.push({ key: "heard", name: "Heard", choices: alts.map((a) => ({ value: a, label: a })), pick });
  }
  const rooms = d?.rooms ?? [];
  const scored = scoreRooms(text, rooms);
  const top = scored[0];
  const sure = !!top && top.score >= SURE && (!scored[1] || top.score - scored[1].score >= MARGIN);
  const order = [...scored.map((s) => s.room)];
  const cur = rooms.find((r) => r.id === d?.current);
  if (cur && !order.includes(cur)) order.push(cur);
  for (const r of rooms) if (!order.includes(r)) order.push(r);
  const where: SayChoice[] = [...order.map((r) => ({ value: r.id, label: r.name })), { value: HERE, label: "What is open on your computer" }];
  let wherePick = -1;
  let because: string | null = null;
  if (settled.where !== undefined) { wherePick = where.findIndex((c) => c.value === settled.where); because = wherePick >= 0 ? "because you chose it" : null; }
  else if (!rooms.length) { wherePick = where.length - 1; because = "because there are no Rooms on your computer"; }
  else if (sure && top) { wherePick = 0; because = `because ${top.because}`; }
  chips.push({ key: "where", name: "Where", choices: where, pick: wherePick });
  // To: Notes unless the person said "ask" or "compare". Always settled; the person can change it.
  const toAgent = settled.to ? settled.to === "agent" : ASK.test(normalize(text));
  chips.push({ key: "to", name: "What", choices: [NOTES_CHOICE, AGENT_CHOICE], pick: toAgent ? 1 : 0 });
  const date = dateIn(text, now);
  if (date) chips.push({ key: "when", name: "When", choices: [{ value: "yes", label: dayLabel(date) }, { value: "no", label: "No date" }], pick: settled.when === false ? 1 : 0 });
  return { text, chips, because, date };
}

/** The chips still waiting for the person, by index. */
export const openChips = (u: Understood): number[] => u.chips.flatMap((c, i) => (c.pick < 0 ? [i] : []));

/** "Not sure about where and what was heard. Choose to go on." or "Will land in Weekly plan › Notes, because you said “weekly plan”." */
export function whyLine(u: Understood): string {
  const open = openChips(u);
  if (!u.text) return "";
  if (open.length) {
    const names = open.map((i) => (u.chips[i]?.key === "heard" ? "what was heard" : (u.chips[i]?.name ?? "").toLowerCase()));
    return `Not sure about ${names.join(" and ")}. Choose to go on.`;
  }
  const l = landing(u);
  if (!l) return "";
  if (l.to === "browser") return `Opens ${siteOf(l.line)} in the Browser on your computer.`;
  const pane = l.to === "agent" ? "the Agent, as a draft it will not send" : "Notes";
  return `Will land in ${l.roomName} › ${pane}${u.because ? `, ${u.because}` : ""}.`;
}

const LEAD = /^(please\s+)?(remind me to|remember to|note that|note to self|don'?t forget to|i need to)\s+/i;

/** The line that lands: the words after "…:" when they say where, a leading "remind me to" gone, a day added when one was named. */
export function lineOf(text: string, roomName: string | null, date: Date | null): string {
  const link = webLink(text);
  if (link) return link;
  let t = cleanLine(text);
  const colon = /^([^:]{1,80}):\s*(.+)$/.exec(t);
  if (colon) {
    const head = new Set(contentWords(colon[1] ?? ""));
    const room = roomName ? contentWords(roomName) : [];
    const lead = /\b(add|put|note|save|remember|for|to|in|into)\b/i.test(colon[1] ?? "");
    if ((room.length && room.every((w) => head.has(w))) || lead) t = colon[2] ?? t;
  }
  t = t.replace(LEAD, "");
  if (!t) return "";
  if (!/^https?:/i.test(t)) t = t.charAt(0).toUpperCase() + t.slice(1);
  if (date) t = `${t} (${dayLabel(date)})`;
  return cleanLine(t);
}

/** Where and what lands once every chip is settled, or null while one is open. */
export function landing(u: Understood): { line: string; room: string | null; roomName: string; to: LandTo } | null {
  if (!u.text || openChips(u).length) return null;
  const what = u.chips.find((c) => c.key === "to");
  const to: LandTo = TO(what?.choices[what.pick]?.value) ?? "notes";
  if (to === "browser") return u.link ? { line: u.link, room: null, roomName: "the Browser on your computer", to } : null;
  const where = u.chips.find((c) => c.key === "where");
  const w = where?.choices[where.pick];
  if (!w) return null;
  const when = u.chips.find((c) => c.key === "when");
  const room = w.value === HERE ? null : w.value;
  const roomName = room ? w.label : "what is open on your computer";
  const line = to === "agent" ? lineOf(u.text, null, when?.pick === 0 ? u.date : null) : lineOf(u.text, room ? w.label : null, when?.pick === 0 ? u.date : null);
  return line ? { line, room, roomName, to } : null;
}

/** The settled choice a pressed chip choice stands for. */
export function settle(prev: SaySettled, chip: SayChip, choice: number): SaySettled {
  const c = chip.choices[choice];
  if (!c) return prev;
  switch (chip.key) {
    case "heard": return { ...prev, heard: c.value };
    case "where": return { ...prev, where: c.value };
    case "to": return { ...prev, to: TO(c.value) ?? "notes" };
    case "when": return { ...prev, when: c.value === "yes" };
  }
}

// ---------------------------------------------------------------- the phone's queue

/**
 * `waiting`: on this phone, not yet sent (offline, or the Mac has not got the lab on). `sent`: the Mac has it and has not
 * said yet. `parked`: the Mac holds it until its Room is open. `landed`, `held` (the Mac could not), `undone`.
 */
export type QueueState = "waiting" | "sent" | "parked" | "landed" | "held" | "undone";
export interface QueueItem {
  id: string;
  line: string;
  room: string | null;
  roomName: string;
  to: LandTo;
  at: number;
  state: QueueState;
  sentAt?: number;
  reason?: string;
}

const QSTATES: readonly QueueState[] = ["waiting", "sent", "parked", "landed", "held", "undone"];

export function newCaptureId(rand: () => number = Math.random, now = Date.now()): string {
  return `sl_${now.toString(36)}${Array.from({ length: 6 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;
}

/** Add a capture; the oldest settled ones go first when the queue is full, never one still waiting to be sent. */
export function enqueue(q: readonly QueueItem[], item: QueueItem): QueueItem[] {
  const next = [...q.filter((x) => x.id !== item.id), item];
  while (next.length > MAX_QUEUE) {
    const i = next.findIndex((x) => x.state !== "waiting" && x.state !== "sent");
    if (i < 0) break;
    next.splice(i, 1);
  }
  return next.slice(-MAX_QUEUE * 2);
}

export const patchItem = (q: readonly QueueItem[], id: string, patch: Partial<QueueItem>): QueueItem[] => q.map((x) => (x.id === id ? { ...x, ...patch } : x));

/** Follow what the Mac reports. A capture it took and never reported on goes back to waiting after RESEND_MS, to be sent again. */
export function mergeResults(q: readonly QueueItem[], d: SayDigest | null, now: number): QueueItem[] {
  if (!d) return [...q];
  let changed = false;
  const next = q.map((x) => {
    const r = d.results.find((y) => y.id === x.id);
    if (r) {
      const state: QueueState = r.state === "waiting" ? "parked" : r.state;
      if (state === x.state && (r.reason ?? undefined) === x.reason) return x;
      if (x.state === "undone" && state !== "undone") return x;
      changed = true;
      const next: QueueItem = { ...x, state };
      if (r.reason) next.reason = r.reason; else delete next.reason;
      return next;
    }
    if (x.state === "sent" && now - (x.sentAt ?? 0) >= RESEND_MS) { changed = true; return { ...x, state: "waiting" as const }; }
    return x;
  });
  return changed ? next : [...q];
}

export const toCaptureWire = (x: QueueItem): CaptureWire => ({ sayland: 1, kind: "capture", id: x.id, line: x.line, room: x.room, roomName: x.roomName, to: x.to, at: x.at });

/** A stored queue read back. */
export function parseQueue(raw: unknown): QueueItem[] {
  if (!Array.isArray(raw)) return [];
  const out: QueueItem[] = [];
  for (const x of raw.slice(-MAX_QUEUE * 2)) {
    if (!isObj(x) || typeof x.id !== "string" || !ID.test(x.id)) continue;
    const line = lineIn(x.line);
    const to = TO(x.to);
    if (to === "browser" && !webLink(x.line)) continue;
    const state = QSTATES.includes(x.state as QueueState) ? (x.state as QueueState) : null;
    if (!line || !to || !state) continue;
    const room = typeof x.room === "string" && ID.test(x.room) ? x.room : null;
    const reason = cleanLine(x.reason, 160);
    out.push({
      id: x.id, line, room, roomName: cleanLine(x.roomName, 80) || "what is open on your computer", to,
      at: typeof x.at === "number" ? x.at : 0, state,
      ...(typeof x.sentAt === "number" ? { sentAt: x.sentAt } : {}), ...(reason ? { reason } : {}),
    });
  }
  return out;
}

/** What a queued capture's row says. */
export function queueLine(x: QueueItem, mac: string): string {
  if (x.to === "browser") {
    switch (x.state) {
      case "waiting": return `Saved on this phone. It opens in the Browser when ${mac} is reachable.`;
      case "sent": return `Sent to ${mac}.`;
      case "parked": return x.reason ?? `On ${mac}, waiting.`;
      case "landed": return `Opened in the Browser on ${mac}.`;
      case "held": return `Not opened: ${x.reason ?? `${mac} could not take it.`}`;
      case "undone": return "Taken back.";
    }
  }
  switch (x.state) {
    case "waiting": return `Saved on this phone. It lands in ${x.roomName} when ${mac} is reachable.`;
    case "sent": return `Sent to ${mac}.`;
    case "parked": return x.reason ?? `On ${mac}, waiting: it lands when ${x.roomName} is open there.`;
    case "landed": return x.to === "agent" ? `In the Agent in ${x.roomName}, as a draft. Nothing was sent.` : `Landed in ${x.roomName} › Notes.`;
    case "held": return `Not landed: ${x.reason ?? `${mac} could not take it.`}`;
    case "undone": return "Taken back.";
  }
}

// ---------------------------------------------------------------- the wire (phone → Mac)

/** A capture or undo read back on the Mac. Only these two shapes; anything else is ignored. */
export function parseWire(raw: unknown): SayWire | null {
  if (!isObj(raw) || raw.sayland !== 1 || typeof raw.id !== "string" || !ID.test(raw.id)) return null;
  if (raw.kind === "undo") return { sayland: 1, kind: "undo", id: raw.id };
  if (raw.kind !== "capture") return null;
  const line = lineIn(raw.line);
  const to = TO(raw.to);
  if (!line || !to) return null;
  // Only a web address is ever opened, and it belongs to no Room.
  if (to === "browser") return webLink(raw.line) ? { sayland: 1, kind: "capture", id: raw.id, line, room: null, roomName: "", to, at: typeof raw.at === "number" ? raw.at : Date.now() } : null;
  const room = raw.room === null || raw.room === undefined ? null : typeof raw.room === "string" && ID.test(raw.room) ? raw.room : undefined;
  if (room === undefined) return null;
  return { sayland: 1, kind: "capture", id: raw.id, line, room, roomName: cleanLine(raw.roomName, 80), to, at: typeof raw.at === "number" ? raw.at : Date.now() };
}

/** The Remote command that carries a capture or an undo: a core focus the host forwards to the desktop shell, opening nothing. */
export const wireCommand = (params: SayWire) => ({ op: "focus_app" as const, appId: "core", viewId: SAYLAND_VIEW, openIfClosed: false, target: "host" as const, params });

/** Whether a phone captured something to Notes or the Agent, in the words the chips use. */
export const toName = (to: LandTo) => (to === "agent" ? "Agent" : to === "browser" ? "Browser" : "Notes");
