// Kin (labs, round ninety-three; ROOMS-SPEC 3.8 `opened`, CONTRACT § 3.4): a shell another app's own screen started in one
// of its folders joins that app's thread. Mini's Agent has "Open a terminal here" (a chat's worktree, else the workspace): it
// asks `terminal.start.v1` with `cwd` and now names its chat's own sidebar row as `kinFrom`, so the session's row reads
// "Opened from" the chat and sits on the chat's thread.
//
// Who asked comes from Mini, never from the data: only a call the host delivered from another app's own screen
// (`actor.kind === "app"`, with the app the host stamped) keeps a link, the same trust as the Editor's and Notes' `makerOf`
// and the Browser's `kinOpened`. A person (the bar), an agent run, the Terminal itself or an id the sidebar contract refuses
// names none, and a start never fails over it. The link is kept per session id (ids only) beside the layout, published while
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
 * The row a `terminal.start.v1` call names, or undefined: only from another app's own screen as the host stamped it, never
 * from the data alone. Pure.
 */
export function starterOf(kinFrom: unknown, actor: unknown): StartedBy | undefined {
  const a = rec(actor);
  if (a?.kind !== "app" || typeof a.appId !== "string" || typeof kinFrom !== "string") return undefined;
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
