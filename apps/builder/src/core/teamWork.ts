// Who does what about the team's comments (docs/design/builder-team-apps.md, "Sharing out what is left to do"): a teammate says that they
// will do what a comment asks for, in their own copy, so that no two people do the same; the version they suggest then says so.
//
// In the same room as the apps shown (teamApps.ts), under the same rule: every id ends with the account that wrote the entry, and one
// that Portal says someone else wrote is left out.
import type { CollabEntry } from "@mini/types";
import type { TeamApp, TeamComment } from "./teamApps";
import { TEAM_KEY } from "./teamBase";
import { takenOut } from "./teamSuggest";
import { isRecord, line, ownerOf } from "./teamText";
import type { AppDraft } from "./types";

/** Someone who said this and showed nothing holds nobody up for longer. */
export const LAPSES_MS = 7 * 24 * 60 * 60 * 1000;

export interface TeamWork {
  by: string;
  mine: boolean;
  at: number;
  /** The version that they suggest has it: they said so when they suggested it. */
  made?: TeamApp;
}
export interface TeamWorks {
  /** Who does what this comment asks for; undefined while nobody does. */
  workOn(id: string): TeamWork | undefined;
  /** Say that one does it. Fails when someone else was first. */
  takeWork(c: Pick<TeamComment, "id" | "app">): Promise<void>;
  leaveWork(id: string): Promise<void>;
  /** The version of one's own that the team has now, suggested, has what these comments ask for. */
  madeWork(all: readonly Pick<TeamComment, "id" | "app">[], suggestion: Pick<TeamApp, "key" | "version">): Promise<void>;
}

/** `made`: the key and the version of the suggestion that has it. */
export interface WorkValue { v: 1; app: string; by: string; made?: { app: string; version: string } }
const SHA = /^[0-9a-f]{64}$/;

export function readWork(raw: unknown): WorkValue | undefined {
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.app !== "string" || !TEAM_KEY.test(raw.app)) return undefined;
  const { made } = raw, ok = isRecord(made) && typeof made.app === "string" && TEAM_KEY.test(made.app) && typeof made.version === "string" && SHA.test(made.version);
  return { v: 1, app: raw.app, by: line(raw.by, 60), ...(ok ? { made: { app: String(made.app), version: String(made.version) } } : {}) };
}

interface Room { readonly status: string; entries(): CollabEntry<unknown>[]; get(id: string): CollabEntry<unknown> | undefined; update(id: string, value: WorkValue): Promise<unknown>; remove(id: string): Promise<unknown> }
interface Here { room: Room; me: string; called: string; list(): TeamApp[]; run(work: () => Promise<unknown>): Promise<void> }

export function teamWorks({ room, me, called, list, run }: Here): TeamWorks {
  const idOf = (comment: string) => `work~${comment}~${me}`;
  /** Whoever has a version for it, then first come, first served. */
  const all = (comment: string) => room.entries().flatMap((e) => {
    const v = e.id === `work~${comment}~${e.by}` ? readWork(e.value) : undefined;
    if (!v) return [];
    const card = v.made && ownerOf(v.made.app) === e.by ? list().find((a) => a.key === v.made?.app && a.version === v.made.version && a.of) : undefined;
    return card || Date.now() - e.at < LAPSES_MS ? [{ e, v, card }] : [];
  }).sort((a, b) => Number(Boolean(b.card)) - Number(Boolean(a.card)) || a.e.at - b.e.at || a.e.id.localeCompare(b.e.id));
  const workOn = (comment: string): TeamWork | undefined => {
    const first = room.get(comment) && all(comment)[0];
    return first ? { by: first.e.by === me ? "You" : first.v.by || "A teammate", mine: first.e.by === me, at: first.e.at, ...(first.card ? { made: first.card } : {}) } : undefined;
  };
  const leave = async (comment: string) => { if (room.get(idOf(comment))) await run(() => room.remove(idOf(comment))); };
  return {
    workOn,
    leaveWork: leave,
    async takeWork(c) {
      const had = workOn(c.id);
      if (had?.mine) return;
      if (had) throw new Error(`${had.by} already does this.`);
      if (room.status !== "live") throw new Error("You're offline. Say that you'll do it once you're connected, so that two people don't.");
      await run(() => room.update(idOf(c.id), { v: 1, app: c.app, by: called }));
      // Two people can press at the same moment: the one the team heard from first does it.
      const first = workOn(c.id);
      if (first?.mine) return;
      await leave(c.id);
      throw new Error(first ? `${first.by} was just before you, and does this.` : "This comment was deleted just now.");
    },
    async madeWork(comments, { key, version }) {
      for (const c of comments) await run(() => room.update(idOf(c.id), { v: 1, app: c.app, by: called, made: { app: key, version } }));
    },
  };
}

/** The comments that a version has dealt with because its maker used what a teammate suggested for them, and has it still. */
export const answeredByUse = (app: AppDraft | undefined, comments: readonly TeamComment[]): string[] =>
  comments.filter((c) => { const used = c.work?.made?.used; return used && app && !takenOut(app, used); }).map((c) => c.id);

/** What stands under a comment that someone does. */
export function workLine(w: TeamWork): string {
  if (!w.made) return w.mine ? "You are doing this." : `${w.by} is doing this.`;
  return w.mine ? "In the version that you suggest." : `In the version that ${w.by} suggests.`;
}
