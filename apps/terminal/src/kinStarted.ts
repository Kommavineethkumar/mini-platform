// Kin (labs, round ninety-three; ROOMS-SPEC 3.8 `opened`, CONTRACT § 3.4): a shell another app's own screen started in one
// of its folders joins that app's thread. Mini's Agent has "Open a terminal here" (a chat's worktree, else the workspace): it
// asks `terminal.start.v1` with `cwd` and now names its chat's own sidebar row as `kinFrom`, so the session's row reads
// "Opened from" the chat and sits on the chat's thread.
//
// Who asked comes from Mini, never from the data: only a call the host delivered from another app's own screen
// (`actor.kind === "app"`, with the app the host stamped) keeps a link, the same trust as the Browser's `kinOpened`.
// Round one hundred and forty-four: a call from an agent run (`actor.kind === "agent"`, with the app the host stamped) keeps
// one too, the same trust as the Editor's and Notes' `makerOf`; the Agent's guard fills `kinFrom` in with the run's own chat
// (never what the model wrote, none for a run that may not share). A person (the bar), the Terminal itself or an id the
// sidebar contract refuses names none, and a start never fails over it. The link is kept per session id (ids only) beside the layout, published while
// the session runs, and forgotten once the session is gone. The shell draws it only with the Kin lab on.
import { KIN_SOURCE_FIELD, kinSourceOf, type KinLink } from "@mini/types/sidebar";

/** The Terminal's own app id: it never names itself. */
export const TERMINAL_APP = "dev.mini.terminal";
/** Where the links are kept, beside `layout/v1`. */
export const KIN_STARTED_KEY = "kin-started/v1";
/** At most this many kept, newest last. */
export const KIN_STARTED_MAX = 64;

/** The row in another app a session was started from: that app's id and the row's own sidebar id. */
export interface StartedBy { appId: string; id: string }

const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const isKey = (id: string): boolean => id.length > 0 && id.length < 200 && id !== "__proto__";

/** A link as the sidebar contract takes it, or undefined. */
function linkOf(appId: unknown, id: unknown): StartedBy | undefined {
  const link = kinSourceOf({ [KIN_SOURCE_FIELD]: { id, appId } });
  return link?.appId && link.appId !== TERMINAL_APP ? { appId: link.appId, id: link.id } : undefined;
}

/**
 * The row a `terminal.start.v1` call names, or undefined: only from another app's own screen or an agent run, as the host
 * stamped it, never from the data alone. Pure.
 */
export function starterOf(kinFrom: unknown, actor: unknown): StartedBy | undefined {
  const a = rec(actor);
  if ((a?.kind !== "app" && a?.kind !== "agent") || typeof a.appId !== "string" || typeof kinFrom !== "string") return undefined;
  return linkOf(a.appId, kinFrom);
}

/** Kept links read back from storage: valid session ids and links only, at most `KIN_STARTED_MAX`, the newest kept. */
export function readStarted(raw: unknown): Record<string, StartedBy> {
  const out: Record<string, StartedBy> = {};
  const r = rec(raw);
  if (!r) return out;
  for (const [sid, v] of Object.entries(r).slice(-KIN_STARTED_MAX)) {
    const o = rec(v);
    if (!isKey(sid) || !o || Object.keys(o).length !== 2) continue;
    const link = linkOf(o.appId, o.id);
    if (link && link.appId === o.appId && link.id === o.id) out[sid] = link;
  }
  return out;
}

/** `kept` with session `sid` started from `by`, newest last, at most `KIN_STARTED_MAX`. */
export function withStarted(kept: Readonly<Record<string, StartedBy>>, sid: string, by: StartedBy): Record<string, StartedBy> {
  if (!isKey(sid)) return { ...kept };
  const rest = Object.entries(kept).filter(([k]) => k !== sid);
  return Object.fromEntries([...rest, [sid, { appId: by.appId, id: by.id }] as const].slice(-KIN_STARTED_MAX));
}

/** Only the links of sessions still running (`live`). The same object when nothing goes. */
export function keepStarted(kept: Readonly<Record<string, StartedBy>>, live: Iterable<string>): Readonly<Record<string, StartedBy>> {
  const on = new Set(live);
  const ids = Object.keys(kept);
  if (ids.every((id) => on.has(id))) return kept;
  return Object.fromEntries(ids.filter((id) => on.has(id)).map((id) => [id, kept[id] as StartedBy] as const));
}

/** The `opened` link a running session's row publishes, or undefined. */
export function startedLinkOf(kept: Readonly<Record<string, StartedBy>>, sid: string): KinLink | undefined {
  const by = Object.hasOwn(kept, sid) ? kept[sid] : undefined;
  return by ? { rel: "opened", id: by.id, appId: by.appId } : undefined;
}

// ---------------------------------------------------------------- more than one Terminal view (round ninety-six)
// Two Terminal views (two panes, or a pop-out window) each publish the Terminal's rows, and the last to publish wins. Each
// read the kept links only when it loaded, so a view that loaded first published a shell another view had just started
// without its "Opened from" link, and the mark and the chat's thread lost it until that view loaded again; and since each
// wrote its whole copy back, it could erase the other's link from storage too. Now every write changes only its own
// session's link, read again and swapped in (`updateStarted`); every view reads the links again when the host says another
// wrote them (`isStartedChange`); and a view lets a link go with its session only once it has asked for the list of
// sessions since it learned the link (`keepStartedListed`), so a shell too new for its list is never taken for a gone one.

/** Two sets of kept links that say the same, in the same order. Pure. */
export function sameStarted(a: Readonly<Record<string, StartedBy>>, b: Readonly<Record<string, StartedBy>>): boolean {
  if (a === b) return true;
  const ea = Object.entries(a), eb = Object.entries(b);
  return ea.length === eb.length && ea.every(([sid, by], i) => {
    const other = eb[i];
    return other !== undefined && other[0] === sid && other[1].appId === by.appId && other[1].id === by.id;
  });
}

/** `kept` without the links of `sids`. The same object when none of them is there. Pure. */
export function dropStarted(kept: Readonly<Record<string, StartedBy>>, sids: Iterable<string>): Readonly<Record<string, StartedBy>> {
  const drop = new Set(sids);
  const ids = Object.keys(kept);
  if (!ids.some((id) => drop.has(id))) return kept;
  return Object.fromEntries(ids.filter((id) => !drop.has(id)).map((id) => [id, kept[id] as StartedBy] as const));
}

/**
 * Like `keepStarted`, but a link goes only when the list that left its session out was asked after the link was learned:
 * `learned` holds, per session id, how many lists this view had asked when it learned the link, and `listed` is the number
 * of the newest list applied. A session another view started after this view's list was asked is not on that list, and
 * keeps its link. The same object when nothing goes. Pure.
 */
export function keepStartedListed(
  kept: Readonly<Record<string, StartedBy>>, live: Iterable<string>, learned: ReadonlyMap<string, number>, listed: number,
): Readonly<Record<string, StartedBy>> {
  const on = new Set(live);
  return dropStarted(kept, Object.keys(kept).filter((sid) => !on.has(sid) && (learned.get(sid) ?? 0) < listed));
}

/**
 * Whether a host event says the kept links of this workspace were written (by this view or another of the Terminal's). The
 * host sends `storage.changed` only to the app whose storage it is, with the workspace and key and never the value. Pure.
 */
export function isStartedChange(e: unknown, workspace: string | undefined): boolean {
  const r = rec(e);
  if (!r || r.key !== KIN_STARTED_KEY) return false;
  if (r.appId !== undefined && r.appId !== TERMINAL_APP) return false;
  return typeof r.workspace !== "string" || typeof workspace !== "string" || r.workspace === workspace;
}

/** What `updateStarted` needs of `mini.kv`. */
export interface StartedStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown): Promise<boolean | undefined>;
}

/** How many times a write is read and swapped again when another view wrote in between. */
export const KIN_STARTED_TRIES = 4;

/**
 * Change the kept links in storage by `change` alone: read them, change them, and swap them in only if nobody wrote in
 * between (reading again if somebody did), so a link another view kept is never written over. An older host with no swap
 * is written plainly. Writes nothing when nothing changes. Answers what is kept after, or undefined when it could not
 * write (storage refused, or other views kept writing).
 */
export async function updateStarted(
  kv: StartedStore, change: (kept: Readonly<Record<string, StartedBy>>) => Readonly<Record<string, StartedBy>>,
): Promise<Readonly<Record<string, StartedBy>> | undefined> {
  try {
    for (let i = 0; i < KIN_STARTED_TRIES; i++) {
      const raw = await kv.get(KIN_STARTED_KEY);
      const kept = readStarted(raw);
      const next = change(kept);
      if (sameStarted(next, kept)) return kept;
      const swapped = kv.compareExchange ? await kv.compareExchange(KIN_STARTED_KEY, raw, next) : undefined;
      if (swapped === true) return next;
      if (swapped === undefined) {
        await kv.set(KIN_STARTED_KEY, next);
        return next;
      }
    }
  } catch {
    // not kept: this view still says it, and the next write or reload tries again
  }
  return undefined;
}
