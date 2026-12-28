// An app that was moved to another workspace (docs/design/builder-carry.md, "Moving"): what stays of it here. Only its row leaves the
// list. The app with its chat and versions, the rows and the tries kept beside it stay under their own keys, so it can come back whole.
import { snapshotSha, withApp } from "./app/history";
import { newTeamKey } from "./app/team";
import { AWAY_KEY, type KvLike, type ProjectInfo } from "./persist";
import { reviveSent } from "./published";
import type { Draft, SentVersion } from "./types";

/** What makes it the app that this person's Mini has: the id and version of its package, what was sent of it, and what its records are
 *  kept under. Only one of the two apps has it, so that both never publish over each other. */
export interface Was { id: string; version: string; sent: SentVersion[]; teamKey?: string }
export interface Away {
  app: string;
  /** The move it left with: asked again, the same move finds it here. */
  token: string;
  at: number;
  row: ProjectInfo;
  /** It went along to the other workspace. */
  was?: Was;
  /** It came back as the next version of itself, with this move. Kept, so that Undo can put it away again. */
  back?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const ID = /^[a-z0-9][a-z0-9.-]{2,99}$/, VERSION = /^\d+\.\d+\.\d+$/;
export function readWas(raw: unknown): Was | undefined {
  if (!isRecord(raw) || typeof raw.id !== "string" || !ID.test(raw.id) || typeof raw.version !== "string" || !VERSION.test(raw.version)) return undefined;
  const sent = reviveSent(raw.sent ?? []);
  return sent.length ? { id: raw.id, version: raw.version, sent, ...(typeof raw.teamKey === "string" ? { teamKey: raw.teamKey } : {}) } : undefined;
}
export const wasOf = (d: Draft): Was | undefined => readWas({ id: d.id, version: d.version, sent: d.sent ?? [], teamKey: d.teamKey });

const isAway = (v: unknown): v is Away => isRecord(v) && typeof v.app === "string" && typeof v.token === "string" && isRecord(v.row) && v.row.id === v.app;
export const readAway = (raw: unknown): Away[] => (Array.isArray(raw) ? raw.filter(isAway) : []);
export const awayNow = async (kv: KvLike): Promise<Away[]> => readAway(await kv.get(AWAY_KEY));

/** The same app as one of its own: what was published stays with the other one. */
export function asNew<D extends Draft>(d: D, tag: string): D {
  const { sent: _s, teamKey: _t, ...rest } = d;
  const own = { ...rest, id: `com.acme.project${tag.replace(/[^a-z0-9]/gi, "").toLowerCase()}`, version: "0.1.0" } as D;
  return (d.app ? { ...withApp(own, d.app), teamKey: newTeamKey() } : own) as D;
}

/** What the person has made of an app, to see whether anything was done with it since. Not when it was looked at. */
export function markOf(d: Draft): Promise<string> {
  return snapshotSha(JSON.stringify([
    d.id, d.version, d.name, d.description, d.icon ?? null, d.app?.head ?? null, (d.app?.turns ?? []).map((t) => [t.id, t.called ?? ""]), d.app?.past?.length ?? 0,
    (d.sent ?? []).map((s) => [s.version, s.out ?? []]), d.notes ?? [], d.style ?? "", d.noTeamRules === true, d.intro ?? null,
  ]));
}
