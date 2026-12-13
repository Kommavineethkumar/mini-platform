// What it can touch (Labs, core setting `labs.touch`), round one hundred and twelve: the Dashboard's own frame. The shell tells
// an app's open views when the person's own press on the map takes an area away or puts it back (`command access.changed`,
// fired by the SDK as `mini.on("access")`; the shell sends it only with that switch on, to every window). Files, the Editor,
// the Terminal, Voice, Builder and System Monitor react to it, and round one hundred and nine made the widgets the shell draws
// stop asking. The Dashboard runs its own widgets, so none of that reached it: it heard the word and went on.
//
// The Dashboard reads its tiles through two areas of its own. Other apps' actions (`actions.invoke`): every app widget (the
// host's widget runtime lets only a holder of it read or watch widgets), every widget the person built, the agent's runs in
// Needs you and Today, and a pinned action's press. The activity log (`activity.read`): Recent activity, and the counts in the
// summary and the pulse. Taken back, every refresh of those tiles was refused, the scheduler retried with a growing delay for
// as long as the Dashboard stayed open, and each tile said Couldn't refresh: with Retry beside words that pointed nowhere.
//
// This module is what the Dashboard makes of the word, pure so it is tested without a host. It only follows what the person
// did on the map (or what the host's refusal says when the person looks again): it never asks for access, never grants it and
// never changes a grant. The one thing it offers is a way to the Dashboard's page in the Library, where the person can allow
// it again with their own press. Its own storage is automatic (the map cannot take it back) and opening other apps' views is
// a press the person makes, so neither is followed.

/** Other apps' actions: app widgets, built widgets, the agent's runs, pinned actions. */
export const INVOKE_CAP = "actions.invoke";
/** The activity log: Recent activity and the counts read from it. */
export const ACTIVITY_CAP = "activity.read";
/** The Dashboard's areas a revoke can take while its tiles are reading. */
export const FOLLOWED = [INVOKE_CAP, ACTIVITY_CAP] as const;
export type FollowedCap = (typeof FOLLOWED)[number];

export interface AccessWord { lost: readonly string[]; back: readonly string[] }

/** One area the person took back: when, the workspace it was heard in, and when the person last looked again and was refused. */
export interface Taken { at: number; workspace: string; lookedAt?: number }
export type TakenRecord = Readonly<Partial<Record<FollowedCap, Taken>>>;

/** True when `change` takes `cap` away (and does not give it back in the same word). */
export const capLost = (change: AccessWord, cap: string): boolean => change.lost.includes(cap) && !change.back.includes(cap);

/** True when `change` gives `cap` back (and does not take it away in the same word). */
export const capBack = (change: AccessWord, cap: string): boolean => change.back.includes(cap) && !change.lost.includes(cap);

/**
 * What the word makes of the record: a lost area is kept (from now, in this workspace), an area given back ends. An area the
 * Dashboard does not follow is ignored. Returns the same object when nothing changed.
 */
export function heard(record: TakenRecord, change: AccessWord, now: number, workspace: string): TakenRecord {
  let next: Partial<Record<FollowedCap, Taken>> | null = null;
  for (const cap of FOLLOWED) {
    if (capLost(change, cap)) { next ??= { ...record }; next[cap] = { at: now, workspace }; }
    else if (capBack(change, cap) && record[cap]) { next ??= { ...record }; delete next[cap]; }
  }
  return next ?? record;
}

/** The record standing for `cap` in this workspace: a word heard in another workspace does not carry over. */
export const takenIn = (record: TakenRecord, cap: FollowedCap | null, workspace: string): Taken | undefined => {
  const t = cap ? record[cap] : undefined;
  return t && t.workspace === workspace ? t : undefined;
};

/**
 * True when the host refused a call because the grant is gone. `capability_not_declared` is left out: that is an older copy of
 * the app, which only an update fixes.
 */
export const refusedAccess = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "capability_not_granted";

/** What a tile needs of the Dashboard's own areas as a whole, or null when it reads nothing taken back with it. */
export function tileNeeds(ref: { t: string; id?: string }): FollowedCap | null {
  if (ref.t === "app" || ref.t === "custom") return INVOKE_CAP;
  if (ref.t === "builtin" && ref.id === "activity") return ACTIVITY_CAP;
  // Needs you, Today and the summary read parts of both and keep the rest; the greeting, links and clock read neither; a
  // pinned action reads nothing until it is pressed.
  return null;
}

/** The area's name in a sentence, as the map names its tile ("Other apps' actions", "Activity log"). */
export const AREA_WORDS: Readonly<Record<FollowedCap, string>> = { [INVOKE_CAP]: "other apps' actions", [ACTIVITY_CAP]: "the activity log" };

const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayStart = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "today at 15:32", "yesterday at 09:05" or "on 11 Nov at 15:32". */
export function whenWords(at: number, now: number): string {
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  const on = days === 0 ? "today" : days === 1 ? "yesterday" : `on ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  return `${on} at ${hhmm(at)}`;
}

/**
 * The one line a stopped tile shows in place of Couldn't refresh and Retry: "You took back other apps' actions from the
 * Dashboard today at 15:32, so this widget stopped asking. Not updated since 15:31." The last sentence only when the tile still
 * shows something read before; "It looked again at 15:40 and it is still not allowed." when the person's Refresh was refused.
 */
export function takenLine(cap: FollowedCap, t: Taken, shownAt: number | null | undefined, now: number): string {
  const first = `You took back ${AREA_WORDS[cap]} from the Dashboard ${whenWords(t.at, now)}, so this widget stopped asking.`;
  const since = shownAt && shownAt > 0 ? ` Not updated since ${dayStart(shownAt) === dayStart(now) ? hhmm(shownAt) : whenWords(shownAt, now)}.` : "";
  const looked = t.lookedAt ? ` It looked again at ${hhmm(t.lookedAt)} and it is still not allowed.` : "";
  return `${first}${since}${looked}`;
}

/** The quiet line in Today's briefing for a part it did not read. */
export const stoppedPart = (cap: FollowedCap): string => `Stopped: you took back ${AREA_WORDS[cap]} from the Dashboard.`;

/** What a pinned action or an item's button says when pressed while other apps' actions are taken back. Nothing was run. */
export const pressRefused = (): string =>
  "Nothing was run: you took back other apps' actions from the Dashboard. You can allow it again on the Dashboard's page in the Library.";

/** Where "Open in Library" goes: the Dashboard's own page in the Library, at what it can reach. It only opens the page. */
export function libraryTarget(now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId: "dev.mini.dashboard", section: "granted", n: now } };
}
