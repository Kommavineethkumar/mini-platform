// A bot's history: each save of who the bot is or how it behaves keeps the settings as they were, so a person can see
// what changed and put an older version back. The last ten are kept, newest first, under one key of the bot's own
// (`K.botHistory`, in `convKeys`, so it is deleted with the bot), and the list is cut from the old end before it can
// grow past a size the host would refuse.
//
// What a version holds: the name, the identity (tagline, about text, look, first words) and the behaviour settings.
// What it does not hold: the picture (it has its own key and its own actions), schedules, triggers and handoffs (putting
// those back would create and delete schedules on the host, which is more than "restore" promises), mail and work
// rules, and anything a run writes. History does not travel in packs.
import { type HeldPicture, portableBotIdentity } from "./bot-limits";
import { K, updateKv } from "./store";
import type { BotIdentity, Conversation, KvStore } from "./types";

/** The behaviour and identity settings a version keeps. The name is kept beside them. */
export const BOT_VERSION_FIELDS = [
  "botIdentity",
  "botRole",
  "botInstructions",
  "botPersona",
  "botModel",
  "botMode",
  "botSkills",
  "botFallbackModel",
  "botTriageModel",
  "botThinking",
  "botMaxSteps",
  "botTokenBudget",
  "botMaxRunsPerHour",
  "botCircuitThreshold",
  "botAllowedActions",
] as const satisfies readonly (keyof Conversation)[];

type VersionField = (typeof BOT_VERSION_FIELDS)[number];
export type BotVersionSettings = { [F in VersionField]?: NonNullable<Conversation[F]> };

export interface BotVersion {
  /** When the bot came to be this way: the time of the save, or of the last activity for the version history starts with. */
  at: number;
  /** The bot's name. */
  title: string;
  settings: BotVersionSettings;
  /** Set on a version made by Restore: the `at` of the version that was put back. */
  restoredFrom?: number;
  /** Its number: one more than the newest before it, never reused. Absent on a version kept before numbers existed. */
  n?: number;
}

/** What Restore writes to the bot's record: every kept setting, named with no value where the version had none. */
export type BotRestorePatch = { title: string; titleSet: true } & { [F in VersionField]: Conversation[F] | undefined };

export const BOT_HISTORY_MAX = 10;
/** The whole list as stored. The host takes at most 1 MiB for a value; ten versions at the instruction limit fit well under this. */
export const BOT_HISTORY_MAX_BYTES = 300_000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/**
 * An identity as a version keeps it: without its picture, and without a seed that is only the bot's own id. A bot with
 * no look is drawn from its id, and a profile save writes that id down as the seed; the face is the same either way,
 * so history must not see a change there. Restoring such a version leaves the seed out and the bot is drawn from its
 * id again.
 */
function versionIdentity(conv: Conversation): BotIdentity | undefined {
  const identity = portableBotIdentity(conv.botIdentity);
  if (identity?.look?.seed !== conv.id) return identity;
  const { seed: _own, ...look } = identity.look;
  const { look: _look, ...rest } = identity;
  const next: BotIdentity = Object.keys(look).length ? { ...rest, look } : rest;
  return Object.keys(next).length ? next : undefined;
}

/** The bot as it is, as a version. A copy: later changes to `conv` do not reach it. */
export function botVersionOf(conv: Conversation, at: number): BotVersion {
  const settings: Record<string, unknown> = {};
  for (const k of BOT_VERSION_FIELDS) {
    const v = k === "botIdentity" ? versionIdentity(conv) : conv[k];
    if (v !== undefined) settings[k] = copy(v);
  }
  return { at, title: conv.title, settings: settings as BotVersionSettings };
}

/** One identity in a fixed key order, so two that say the same thing compare equal however they were written. */
const identityParts = (i: BotIdentity | undefined) => ({
  tagline: i?.tagline ?? "",
  about: i?.about ?? "",
  look: [i?.look?.seed ?? "", i?.look?.hue ?? "", i?.look?.glyph ?? "", i?.look?.icon ?? ""],
  first: [i?.greeting ?? "", i?.starters ?? []],
});

/** Each thing a person can tell apart in the list, with the value history compares. In the order the list names them. */
function parts(v: BotVersion): [label: string, value: unknown][] {
  const s = v.settings;
  const id = identityParts(s.botIdentity);
  return [
    ["name", v.title],
    ["tagline", id.tagline],
    ["about text", id.about],
    ["avatar", id.look],
    ["first words", id.first],
    ["role", s.botRole ?? ""],
    ["instructions", s.botInstructions ?? ""],
    ["tone", s.botPersona ?? ""],
    ["model", s.botModel ?? ""],
    ["access", s.botMode ?? ""],
    ["skills", s.botSkills ?? []],
    ["backup model", s.botFallbackModel ?? ""],
    ["check-in model", s.botTriageModel ?? ""],
    ["thinking", s.botThinking ?? ""],
    ["limits", [s.botMaxSteps ?? null, s.botTokenBudget ?? null, s.botMaxRunsPerHour ?? null, s.botCircuitThreshold ?? null]],
    ["apps it may use", s.botAllowedActions ?? []],
  ];
}

/** The parts that differ between a version and the one before it, in a person's words. Nothing for the oldest kept one. */
export function versionChanges(older: BotVersion | undefined, newer: BotVersion): string[] {
  if (!older) return [];
  const was = parts(older);
  return parts(newer).filter(([, value], i) => JSON.stringify(value) !== JSON.stringify(was[i]?.[1])).map(([label]) => label);
}

/** `["name", "tone", "limits"]` as "Changed the name, tone and limits". */
export function versionChangesLine(changed: readonly string[]): string {
  if (!changed.length) return "Nothing changed";
  const last = changed[changed.length - 1];
  return changed.length === 1 ? `Changed the ${last}` : `Changed the ${changed.slice(0, -1).join(", ")} and ${last}`;
}

/** A setting's value as lines a person reads, each one standing alone so a list can say which ones came and went. */
const MODE_WORDS: Record<string, string> = { ask: "Ask first", full: "Make changes in Mini", read: "Look only" };
const one = (v: string | undefined): string[] => (v?.trim() ? [v] : []);
const lookLines = (look: BotIdentity["look"]): string[] => [
  ...(look?.glyph ? [`Drawn as “${look.glyph}”`] : []),
  ...(typeof look?.hue === "number" ? [`Colour ${look.hue}°`] : []),
  ...(look?.icon ? [`The ${look.icon} icon`] : []),
  ...(look?.seed ? ["A shuffled pattern"] : []),
];
function partLines(v: BotVersion): [label: string, lines: string[]][] {
  const s = v.settings;
  const i = s.botIdentity;
  const limit = (n: number | undefined, words: (n: number) => string) => (typeof n === "number" ? [words(n)] : []);
  return [
    ["name", one(v.title)],
    ["tagline", one(i?.tagline)],
    ["about text", one(i?.about)],
    ["avatar", lookLines(i?.look)],
    ["first words", [...(i?.greeting?.trim() ? [`Greets with “${i.greeting}”`] : []), ...(i?.starters ?? []).map((x) => `Suggests “${x}”`)]],
    ["role", one(s.botRole)],
    ["instructions", one(s.botInstructions)],
    ["tone", one(s.botPersona)],
    ["model", one(s.botModel)],
    ["access", s.botMode ? [MODE_WORDS[s.botMode] ?? s.botMode] : []],
    ["skills", [...(s.botSkills ?? [])]],
    ["backup model", one(s.botFallbackModel)],
    ["check-in model", one(s.botTriageModel)],
    ["thinking", one(s.botThinking)],
    ["limits", [
      ...limit(s.botMaxSteps, (n) => `At most ${n} steps a run`),
      ...limit(s.botTokenBudget, (n) => `At most ${n.toLocaleString("en-US")} tokens a run`),
      ...limit(s.botMaxRunsPerHour, (n) => `At most ${n} runs an hour`),
      ...limit(s.botCircuitThreshold, (n) => `Stops after ${n} failures in a row`),
    ]],
    ["apps it may use", [...(s.botAllowedActions ?? [])]],
  ];
}

/** One changed part of a bot between two versions: the lines it lost and the lines it gained, in a person's words. */
export interface VersionChange {
  label: string;
  removed: string[];
  added: string[];
}

/**
 * What changed between a version and the one before it, part by part, as Removed and Added lines. A part whose lines
 * are the same but in another order (two skills swapped) has neither, and reads as reordered. Nothing for the oldest.
 */
export function versionDiff(older: BotVersion | undefined, newer: BotVersion): VersionChange[] {
  if (!older) return [];
  const changed = new Set(versionChanges(older, newer));
  const was = new Map(partLines(older));
  return partLines(newer).filter(([label]) => changed.has(label)).map(([label, now]) => {
    const before = was.get(label) ?? [];
    return { label, removed: before.filter((x) => !now.includes(x)), added: now.filter((x) => !before.includes(x)) };
  });
}

/** Everything a version holds, part by part, for reading it on its own. Parts it had nothing for are left out. */
export function versionFacts(v: BotVersion): [label: string, lines: string[]][] {
  return partLines(v).filter(([, lines]) => lines.length > 0);
}

/** Whether two versions hold the same bot, whenever they were made. */
export const sameBotVersion = (a: BotVersion, b: BotVersion) => JSON.stringify(parts(a)) === JSON.stringify(parts(b));

/** Every kept version with its number: the stored one, or for a version kept before numbers existed one counted up from the oldest kept. Strictly increasing, newest first like the list. */
export function numberedVersions(list: readonly BotVersion[]): Array<BotVersion & { n: number }> {
  const out: Array<BotVersion & { n: number }> = [];
  let next = 1;
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i];
    if (!v) continue;
    const n = typeof v.n === "number" && Number.isInteger(v.n) && v.n >= next ? v.n : next;
    out.unshift({ ...v, n });
    next = n + 1;
  }
  return out;
}

/** The number of the kept version saved at `at`, if it is still kept. */
export const versionNumberAt = (list: readonly BotVersion[], at: number): number | undefined => numberedVersions(list).find((v) => v.at === at)?.n;

/**
 * `list` (newest first) with `v` put on top, unless it is the same bot as the newest one. Cut to the newest ten, then
 * from the old end until the whole list is within `maxBytes`. A version too big to keep by itself leaves nothing: an
 * empty history is true, a write the host refuses is not.
 *
 * A version's moment is also its name (Restore picks one by it), so one that would not be later than the newest kept
 * is put a millisecond after it: two saves in the same millisecond, or a clock that stepped back, still give a list
 * in which every moment is its own and the newest is first.
 *
 * Every version carries a number, written with the save: one more than the newest's, so a number is never reused when
 * old versions roll off. A list kept before numbers existed is numbered from its oldest version at its next save.
 */
export function appendBotVersion(list: readonly BotVersion[], v: BotVersion, maxBytes = BOT_HISTORY_MAX_BYTES): BotVersion[] {
  const base = numberedVersions(list);
  const newest = base[0];
  if (newest && sameBotVersion(newest, v)) return base;
  const top = { ...v, ...(newest && v.at <= newest.at ? { at: newest.at + 1 } : {}), n: (newest?.n ?? 0) + 1 };
  const next = [top, ...base].slice(0, BOT_HISTORY_MAX);
  while (next.length && bytes(next) > maxBytes) next.pop();
  return next;
}

function isVersion(v: unknown): v is BotVersion {
  return isObj(v) && typeof v.at === "number" && Number.isFinite(v.at) && typeof v.title === "string" && isObj(v.settings);
}

const versionsIn = (raw: unknown): BotVersion[] => (Array.isArray(raw) ? raw.filter(isVersion) : []);

/** A bot's kept versions, newest first. A value that is not a list of versions reads as no history. */
export async function readBotHistory(kv: KvStore, convId: string): Promise<BotVersion[]> {
  return versionsIn(await kv.get(K.botHistory(convId)));
}

/**
 * Keep a save: `before` is the bot as it was read just before the write, `after` as it is now. `before` goes in first
 * when it is not what history has on top, which is how history starts and how a change made by another route (a pack
 * import, a window from before history existed) is kept instead of lost. Returns the list as stored.
 */
export async function recordBotVersion(kv: KvStore, convId: string, before: Conversation, after: Conversation, now: number, restoredFrom?: number): Promise<BotVersion[]> {
  const stored = await updateKv<unknown>(kv, K.botHistory(convId), (cur) => {
    // Older versions that cannot be read are left as they are. The bot itself is saved all the same.
    if (cur !== undefined && cur !== null && !Array.isArray(cur)) return undefined;
    const was = botVersionOf(before, Math.min(before.updatedAt || now, now));
    const saved: BotVersion = { ...botVersionOf(after, now), ...(restoredFrom === undefined ? {} : { restoredFrom }) };
    const next: unknown[] = [...appendBotVersion(appendBotVersion(versionsIn(cur), was), saved), ...(Array.isArray(cur) ? cur : []).filter((v) => v !== null && !isVersion(v))].slice(0, BOT_HISTORY_MAX);
    while (next.length && bytes(next) > BOT_HISTORY_MAX_BYTES) next.pop();
    return next;
  });
  return versionsIn(stored);
}

/**
 * The record patch that puts a version back. Every kept setting is named: with its value, or with none so the store
 * clears what the bot did not have then. The picture is not history's to change, so `hasPicture` says what the bot's
 * record says now.
 */
export function restorePatch(v: BotVersion, hasPicture: HeldPicture): BotRestorePatch {
  const out: Record<string, unknown> = { title: v.title, titleSet: true };
  for (const k of BOT_VERSION_FIELDS) out[k] = v.settings[k] === undefined ? undefined : copy(v.settings[k]);
  out.botIdentity = portableBotIdentity(v.settings.botIdentity ?? {}, hasPicture);
  return out as BotRestorePatch;
}
