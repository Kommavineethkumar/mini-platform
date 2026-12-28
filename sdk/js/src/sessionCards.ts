// Things put into a Creative session from another app (docs/design/cross-app-flow.md, "Into a session"): the tasks of a Board
// column, a page's highlights, the to-dos of a note. The app that has them opens Creative with them under one key, `handoff`;
// Creative shows a sheet where the person picks which cards, and which session, and adds nothing before they press its button.
//
//   const sent = await sendToSession(mini, { from: "board", title: "In review", cards: [{ text: "Fix login", back: { view: "main", params: { task: id } } }] });
//   if (!sent.ok) say(sent.message);
//
// Each card may keep the way back to the one thing it was made from: `from`, a place as `source.ts` names it (a page, a PDF's page,
// a note, a chat), or `back`, the view params that open it in the sending app (ids only, never content). Creative decides what may
// be shown to a team: a page's address and a task of the team's own board; everything else stays on this device.
//
// The builder and the reader are both here, so the two sides cannot drift. The reader is the boundary: it never throws, keeps only
// the fields below, cuts them to size, and refuses in plain words what it cannot use.
import * as MINI from "@mini/types/appIds";
import { parseIntentBack } from "./intents";
import { parseSource, type SourceRef } from "./source";
import type { IntentBack } from "@mini/types";

/** The apps Creative takes cards from this way, by the short name each goes by in a hand-off. */
export const SESSION_SENDERS = {
  browser: { app: MINI.browser, name: "Browser" },
  reader: { app: MINI.reader, name: "Reader" },
  articles: { app: MINI.articles, name: "Articles" },
  notes: { app: MINI.notes, name: "Notes" },
  agent: { app: MINI.agent, name: "Agent" },
  board: { app: MINI.teamboard, name: "Board" },
  files: { app: MINI.files, name: "Files" },
} as const;
export type SessionSender = keyof typeof SESSION_SENDERS;
export const isSessionSender = (v: unknown): v is SessionSender => typeof v === "string" && Object.hasOwn(SESSION_SENDERS, v);

export const SESSION_KINDS = ["meeting", "brainstorm", "build", "review"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/** At most this many cards a send, this long; and how long after the press one is still offered. */
export const SESSION_CARDS_LIMITS = { title: 120, cards: 40, card: 500, maxAgeMs: 10 * 60_000 } as const;

export interface SessionCard { text: string; from?: SourceRef; back?: IntentBack }
export interface SessionCardsSend {
  from: SessionSender;
  /** What the cards are from, in a few words: the note's title, the column's name. It is also the title a new session starts with. */
  title: string;
  cards: readonly SessionCard[];
  /** The kind a new session starts as; the person can change it. A brainstorm when left out. */
  kind?: SessionKind;
  /** Opens the thing they all came from. */
  back?: IntentBack;
}
export interface SessionCardsArrival extends SessionCardsSend { id: string; at: number; cards: SessionCard[] }

const ID = /^[a-z0-9]{8,40}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const words = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, " ").replace(/\n{3,}/g, "\n\n").trim();
/** Cut to `max` with an ellipsis, never in the middle of an emoji. */
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  let head = s.slice(0, max - 1);
  const last = head.charCodeAt(head.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1);
  return `${head.trimEnd()}…`;
}

function cardOf(raw: unknown): SessionCard | null {
  const r = typeof raw === "string" ? { text: raw } : rec(raw);
  const text = typeof r?.text === "string" ? cut(words(r.text), SESSION_CARDS_LIMITS.card) : "";
  if (!r || !text) return null;
  const from = parseSource((r as { from?: unknown }).from), back = parseIntentBack((r as { back?: unknown }).back);
  return { text, ...(from ? { from } : {}), ...(back ? { back } : {}) };
}

function newId(random: () => number): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

/** The view params that open Creative with these cards. Empty cards are left out, and what is past the limit is not sent: say so first. */
export function sessionCardsParams(send: SessionCardsSend, now = Date.now(), random: () => number = Math.random): { handoff: Record<string, unknown> } {
  const cards = send.cards.flatMap((c) => cardOf(c) ?? []).slice(0, SESSION_CARDS_LIMITS.cards);
  const back = parseIntentBack(send.back);
  return {
    handoff: {
      v: 1, id: newId(random), at: now, from: send.from, title: cut(oneLine(send.title), SESSION_CARDS_LIMITS.title) || SESSION_SENDERS[send.from].name,
      ...(send.kind ? { kind: send.kind } : {}), cards, ...(back ? { back } : {}),
    },
  };
}

/**
 * Cards another app sent, read from view params. Null when they carry none of these (Canvas's and Builder's own hand-offs, which
 * Creative reads itself, are not); a sentence for the person when one is there and cannot be used.
 */
export function readSessionCards(params: unknown, now: number): { ok: true; value: SessionCardsArrival } | { ok: false; reason: string } | null {
  const h = rec(rec(params)?.handoff);
  if (!h || !isSessionSender(h.from)) return null;
  const from = h.from, refuse = (why: string) => ({ ok: false as const, reason: `${why} Try again from ${SESSION_SENDERS[from].name}.` });
  const title = typeof h.title === "string" ? cut(oneLine(h.title), SESSION_CARDS_LIMITS.title) : "";
  if (h.v !== 1 || typeof h.id !== "string" || !ID.test(h.id) || !title || !Array.isArray(h.cards)) return refuse("Creative could not read what was sent.");
  if (typeof h.at !== "number" || !Number.isFinite(h.at) || Math.abs(now - h.at) > SESSION_CARDS_LIMITS.maxAgeMs) return refuse("That was sent a while ago, so Creative did not offer it.");
  if (h.cards.length > SESSION_CARDS_LIMITS.cards) return refuse(`Creative takes at most ${SESSION_CARDS_LIMITS.cards} cards at a time.`);
  const cards = h.cards.flatMap((c) => cardOf(c) ?? []), back = parseIntentBack(h.back);
  if (!cards.length) return refuse("There was nothing to put on a card.");
  const kind = SESSION_KINDS.find((k) => k === h.kind);
  return { ok: true, value: { id: h.id, at: h.at, from, title, cards, ...(kind ? { kind } : {}), ...(back ? { back } : {}) } };
}

const CREATIVE = MINI.creative;
/** What `sendToSession` needs of `mini`. */
export interface SessionCardsHost {
  request(method: string, path: string): Promise<unknown>;
  ui: { openView(o: { app: string; view: string; params: unknown }): unknown };
  collab?: { teamScope?(): { capabilities: { canWrite: boolean } } | undefined } | undefined;
}

const viewOnly = (host: Pick<SessionCardsHost, "collab">): boolean => {
  try { return host.collab?.teamScope?.()?.capabilities.canWrite === false; } catch { return false; /* not hosted yet */ }
};

/**
 * Whether Creative is here, on, and open to this person's cards, or null when the list of apps cannot be read. For showing the
 * control only where it works: "view only" is somebody who may join the sessions of this place, not add to them.
 */
export async function sessionCardsHere(host: Pick<SessionCardsHost, "request" | "collab">): Promise<"on" | "off" | "missing" | "view only" | null> {
  if (viewOnly(host)) return "view only";
  const apps = await host.request("GET", "/api/v1/apps?context=current").catch(() => null);
  if (!Array.isArray(apps)) return null;
  const app = rec(apps.find((a) => rec(a)?.id === CREATIVE));
  return !app ? "missing" : app.enabled === false ? "off" : "on";
}

/** Open Creative with these cards, or say in words why not. The shell does not say whether an open worked, so the apps are asked first. */
export async function sendToSession(host: SessionCardsHost, send: SessionCardsSend): Promise<{ ok: true } | { ok: false; message: string }> {
  const params = sessionCardsParams(send);
  if (!(params.handoff.cards as unknown[]).length) return { ok: false, message: "There is nothing here to put on a card." };
  const here = await sessionCardsHere(host);
  if (here === "view only") return { ok: false, message: "You can view the sessions here but not add to them, so no cards were sent." };
  if (here === "missing") return { ok: false, message: "Creative is not installed here. Install it from the Library, then try again." };
  if (here === "off") return { ok: false, message: "Creative is turned off. Turn it on in the Library, then try again." };
  try {
    host.ui.openView({ app: CREATIVE, view: "main", params });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `Creative could not be opened: ${e instanceof Error ? e.message : String(e)}` };
  }
}
