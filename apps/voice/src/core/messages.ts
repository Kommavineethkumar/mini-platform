// Voice messages (docs/design/chat-modes-and-calls.md): what the person left for a bot while it was busy or they were not
// going to wait, with the bot's answer, and what a bot or an agent left for the person. Words only: as everywhere in Voice, a
// recording is turned into text and never kept. One `storage.kv` key, `voice.messages`, newest first, in the transcripts
// retention class. The view, the session and the worker all write it, so every change goes through compare-and-swap.
import { firstChars } from "./recent";

import { oddRows } from "./unread";

export const MESSAGES_KEY = "voice.messages";
export const MESSAGES_MAX = 30;
export const MESSAGE_TEXT_MAX = 4000;
/** Messages from agents the person has not heard yet: past this an agent is told to wait instead of piling up more. */
export const UNHEARD_MAX = 10;
/** A message nobody could take for this long is given up, and says so. */
export const GIVE_UP_MS = 24 * 60 * 60_000;
/** One being answered for longer than this belongs to a view that has gone. */
export const LOST_MS = 15 * 60_000;
/** Waits between tries while the bot is busy: soon at first, then every five minutes. */
export const RETRY_MS: readonly number[] = [15_000, 30_000, 60_000, 120_000, 300_000];

/** `waiting`: not taken yet. `sending`: the bot is on it. `answered`, `failed`: over. `left`: from a bot or an agent, to the person. */
export type MessageState = "waiting" | "sending" | "answered" | "failed" | "left";
const STATES: readonly string[] = ["waiting", "sending", "answered", "failed", "left"];

export interface VoiceMessage {
  id: string;
  /** The bot it is for or from; "" for the main Agent or an agent without a name of its own. */
  botId: string;
  who: string;
  /** What was said, or what was left for the person. */
  text: string;
  at: number;
  state: MessageState;
  /** The bot's answer to a message the person left. */
  reply?: string;
  /** The answer (or the message left for the person) has been played or read. */
  heard?: boolean;
  /** Why it failed, in words. */
  why?: string;
  tries?: number;
  /** When to try again, or since when it is being answered. */
  next?: number;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? firstChars(v.trim(), max) : "");
const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

function messageOf(v: unknown): VoiceMessage | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  const [id, text, at] = [str(m.id, 80), str(m.text, MESSAGE_TEXT_MAX), time(m.at)];
  if (!id || !text || at === undefined || !STATES.includes(m.state as string)) return null;
  const [reply, why, next, tries] = [str(m.reply, MESSAGE_TEXT_MAX), str(m.why, 300), time(m.next), time(m.tries)];
  return {
    id, text, at, botId: str(m.botId, 200), who: str(m.who, 60) || "Mini", state: m.state as MessageState,
    ...(reply ? { reply } : {}), ...(m.heard === true ? { heard: true } : {}), ...(why ? { why } : {}), ...(next !== undefined ? { next } : {}), ...(tries ? { tries } : {}),
  };
}

/** What is stored, checked: newest first, at most MESSAGES_MAX. */
export function readMessages(raw: unknown): VoiceMessage[] {
  return Array.isArray(raw) ? cap(raw.map(messageOf).filter((m): m is VoiceMessage => m !== null)) : [];
}

/** The oldest that are over go first; one still waiting or being answered is only dropped when there is nothing else to drop. */
function cap(list: VoiceMessage[]): VoiceMessage[] {
  const sorted = [...list].sort((a, b) => b.at - a.at);
  while (sorted.length > MESSAGES_MAX) {
    let i = sorted.length - 1;
    while (i >= 0 && (sorted[i].state === "waiting" || sorted[i].state === "sending")) i--;
    sorted.splice(i < 0 ? sorted.length - 1 : i, 1);
  }
  return sorted;
}

/** There is something here the person has not heard: an answer, or a message left for them. */
export const unheard = (m: VoiceMessage): boolean => !m.heard && hearable(m);
/** There is something in it to hear, heard already or not. */
export const hearable = (m: VoiceMessage): boolean => m.state === "left" || (m.state === "answered" && !!m.reply);
export const unheardCount = (list: readonly VoiceMessage[]): number => list.filter(unheard).length;
/** How many messages show before "Show more": the talk card and Recent stay close to each other. */
export const SHOWN_FIRST = 4;
/** The messages to show at first: the newest few, and every one that is new or still under way however old it is. Never hides just one. */
export function shownFirst(list: readonly VoiceMessage[]): VoiceMessage[] {
  const rows = list.filter((m, i) => i < SHOWN_FIRST || unheard(m) || m.state === "waiting" || m.state === "sending");
  return list.length - rows.length > 1 ? rows : [...list];
}
/** The words Play says: the answer, or what was left. */
export const spokenOf = (m: VoiceMessage): string => (m.state === "left" ? m.text : m.reply ?? "");

/** One line on where a message stands. */
export function messageLine(m: VoiceMessage): string {
  switch (m.state) {
    case "waiting": return m.tries ? "Busy now. This is next." : "Sending…";
    case "sending": return "Working on it";
    case "answered": return m.reply ? "Answered" : "Done, with nothing to say back";
    case "failed": return m.why || "Not sent";
    case "left": return `From ${m.who}`;
  }
}

// ---------------------------------------------------------------- storage

/** `storage.kv` as these need it; `compareExchange` is missing, or answers undefined, on a host too old to have it. */
export interface BoxStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<unknown>;
  compareExchange?(key: string, expected: unknown, replacement: unknown): Promise<boolean | undefined>;
}

/** Change the list by compare-and-swap. `change` may be called again on newer contents; returning null leaves them as they are. */
export async function updateMessages(store: BoxStore, change: (list: VoiceMessage[]) => VoiceMessage[] | null): Promise<VoiceMessage[]> {
  for (let i = 0; i < 8; i++) {
    const raw = (await store.get(MESSAGES_KEY)) ?? undefined;
    const list = readMessages(raw);
    const next = change(list);
    if (!next) return list;
    const kept = cap(next);
    // One that cannot be read stays behind the others. A list that cannot be is begun again: a new message must always have a place.
    const all = [...kept, ...(Array.isArray(raw) ? oddRows(raw, (row) => messageOf(row) !== null, "") : [])];
    const swapped = await store.compareExchange?.(MESSAGES_KEY, raw, all);
    if (swapped === undefined) await store.set(MESSAGES_KEY, all);
    if (swapped !== false) return kept;
  }
  throw new Error("Voice messages are being changed elsewhere. Try again.");
}

/** Change one message, if it is still as `when` says; answers whether it was. */
export async function changeMessage(store: BoxStore, id: string, when: (m: VoiceMessage) => boolean, change: (m: VoiceMessage) => VoiceMessage | null): Promise<boolean> {
  let done = false;
  await updateMessages(store, (list) => {
    const at = list.find((m) => m.id === id);
    done = !!at && when(at);
    if (!at || !done) return null;
    const next = change(at);
    return next ? list.map((m) => (m.id === id ? next : m)) : list.filter((m) => m.id !== id);
  });
  return done;
}

/** Mark these as heard, or as new. Answers the ones that were not so already, which is what an Undo is about. */
export async function markMessages(store: BoxStore, ids: readonly string[], heard: boolean): Promise<string[]> {
  let changed: string[] = [];
  await updateMessages(store, (list) => {
    changed = list.filter((m) => ids.includes(m.id) && hearable(m) && !!m.heard !== heard).map((m) => m.id);
    return changed.length ? list.map((m) => (changed.includes(m.id) ? { ...m, heard } : m)) : null;
  });
  return changed;
}

export const newMessageId = (): string => `vm_${crypto.randomUUID()}`;
