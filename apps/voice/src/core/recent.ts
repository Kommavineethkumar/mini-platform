// The last few things the person said to Voice (WG-VOICE1), kept so a widget can show them. Only while the setting "Keep my last 5
// transcripts" is on; turning it off deletes them. One `storage.kv` key, `voice.recent`: at most RECENT_MAX entries, or as many as the
// person chose under "How many to keep" (RECENT_MOST at the very most), newest first, each
// the first RECENT_TEXT_MAX characters of a final transcript, when it was said and the bot it went to ("" for the main agent). Never a
// partial transcript, never audio. storage.kv is sealed at rest, and the manifest's `retention` puts the key in the transcripts class,
// so the host's sweep deletes it after the person's transcript period (30 days by default) without a new one.
// Pure, apart from `rememberTranscript` and `forgetRecent`, which take the store they write to.

export const RECENT_KEY = "voice.recent";
export const RECENT_MAX = 5;
/** The choices of "How many to keep"; the last is the most there ever is. */
export const KEEP_COUNTS = [5, 20, 50] as const;
export type KeepCount = (typeof KEEP_COUNTS)[number];
export const RECENT_MOST = 50;
export const RECENT_TEXT_MAX = 200;
/** A bot id longer than this is not one the Agent made; it is dropped rather than kept. */
const BOT_ID_MAX = 200;

export interface RecentTranscript {
  /** What was said, at most RECENT_TEXT_MAX characters. */
  text: string;
  /** When it was said (ms since the epoch). */
  at: number;
  /** The bot it went to, or "" for the main agent. */
  botId: string;
}

/** The first `max` characters of `s`, never cutting a character in half (an emoji is one character, not two). */
export function firstChars(s: string, max = RECENT_TEXT_MAX): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max).join("");
}

/** One stored entry, checked (storage holds whatever was written by any version), or null. */
function entryOf(v: unknown): RecentTranscript | null {
  if (!v || typeof v !== "object") return null;
  const e = v as { text?: unknown; at?: unknown; botId?: unknown };
  if (typeof e.text !== "string" || typeof e.at !== "number" || !Number.isFinite(e.at) || e.at < 0) return null;
  const text = firstChars(e.text.trim());
  if (!text) return null;
  const botId = typeof e.botId === "string" && e.botId.length <= BOT_ID_MAX ? e.botId : "";
  return { text, at: e.at, botId };
}

/** What `voice.recent` holds, checked: at most `most` entries, newest first. Anything else reads as none. */
export function readRecent(raw: unknown, most = RECENT_MAX): RecentTranscript[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(entryOf).filter((e): e is RecentTranscript => e !== null).sort((a, b) => b.at - a.at).slice(0, most);
}

/**
 * The list with `entry` added: newest first, at most `most`, its text cut to RECENT_TEXT_MAX. An empty text changes nothing, and
 * words that went out a second time (the same words, heard at the same moment) stay one entry.
 */
export function addRecent(list: unknown, entry: RecentTranscript, most = RECENT_MAX): RecentTranscript[] {
  const e = entryOf(entry);
  const before = readRecent(list, most);
  return e ? [e, ...before.filter((x) => x.at !== e.at || x.text !== e.text)].slice(0, most) : before;
}

/** The part of `storage.kv` these need (the SDK's `mini.kv` fits). */
export interface RecentStore {
  get<T = unknown>(key: string): Promise<T | null | undefined>;
  set(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

/** Add one final transcript. Best effort: a failed read or write is swallowed, so keeping never breaks voice. */
export async function rememberTranscript(store: RecentStore, entry: RecentTranscript, most = RECENT_MAX): Promise<void> {
  try {
    const before = await store.get(RECENT_KEY).catch(() => null);
    await store.set(RECENT_KEY, addRecent(before, entry, most));
  } catch {
    /* keeping is a nicety: voice carries on without it */
  }
}

/** Take one entry out, by when it was said, and give it back for Undo (null when there is none). Rejects when it could not be taken out. */
export async function forgetOne(store: RecentStore, at: number): Promise<RecentTranscript | null> {
  const list = readRecent(await store.get(RECENT_KEY), RECENT_MOST);
  const gone = list.find((e) => e.at === at);
  if (!gone) return null;
  const rest = list.filter((e) => e !== gone);
  await (rest.length ? store.set(RECENT_KEY, rest) : store.delete(RECENT_KEY));
  return gone;
}

/** Put back an entry that `forgetOne` took out, in its place by time. Rejects when it could not be written. */
export async function putBackOne(store: RecentStore, entry: RecentTranscript): Promise<void> {
  await store.set(RECENT_KEY, readRecent(addRecent(await store.get(RECENT_KEY), entry, RECENT_MOST), RECENT_MOST));
}

/** Fewer are to be kept from now on: the older ones go. Best effort, like `forgetRecent`. */
export async function trimRecent(store: RecentStore, most: number): Promise<void> {
  try {
    const raw = await store.get(RECENT_KEY);
    if (Array.isArray(raw) && raw.length > most) await store.set(RECENT_KEY, readRecent(raw, most));
  } catch { /* the next one that is kept trims it too */ }
}

/** A row of Voice's Recent list (`VoiceSessionState.history`). */
export interface RecentRow { id: string; text: string; at: number; agent: string | null; reply: string }
/** A row that comes from what is kept, not from the session: only its first characters, and no answer. */
export const keptId = (at: number) => `kept${at}`;
export const isKeptRow = (id: string): boolean => id.startsWith("kept");

/**
 * What Recent shows: the session's own rows, which know the answer, and then what is kept from before Mini was last started. The
 * two agree on when something was said, so nothing shows twice.
 */
export function recentRows(session: readonly RecentRow[], kept: readonly RecentTranscript[], most = RECENT_MAX): RecentRow[] {
  const said = new Set(session.map((h) => h.at));
  return [...session, ...kept.filter((e) => !said.has(e.at)).map((e) => ({ id: keptId(e.at), text: e.text, at: e.at, agent: null, reply: "" }))]
    .sort((a, b) => b.at - a.at).slice(0, most);
}

/** This many rows are in sight at once; with more there is a box to find one. */
export const RECENT_SHOWN = 8;
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The rows that hold every word of `find`, in what was said or what Mini answered. Case and accents do not matter. */
export function findRecent<T extends Pick<RecentRow, "text" | "reply">>(rows: readonly T[], find: string): T[] {
  const words = plain(find).split(/\s+/).filter(Boolean);
  return words.length ? rows.filter((r) => { const t = plain(`${r.text}\n${r.reply}`); return words.every((w) => t.includes(w)); }) : [...rows];
}
/** "Today", "Yesterday", "Monday" within a week, else the date: the day on this computer's own calendar. */
export function dayOf(at: number, now: number, locale?: string): string {
  const d = new Date(at), n = new Date(now), start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(n) - start(d)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString(locale, days < 7 ? { weekday: "long" } : { day: "numeric", month: "long", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) });
}

/** Delete what is kept (the setting was turned off, or is off). Best effort, like `rememberTranscript`. */
export async function forgetRecent(store: RecentStore): Promise<void> {
  try { await store.delete(RECENT_KEY); } catch { /* nothing to undo; the widget shows nothing while the setting is off */ }
}
