// "Which do you prefer?": the maker shows the team a second version of the same app beside the first, and each teammate says which one
// they would keep (docs/design/builder-team-apps.md). In the same room as the apps shown (teamApps.ts), under the same rule: an id ends
// with the account that wrote the entry. A pick names both versions, so it never counts for another pair than the one it was made of.
import type { CollabEntry } from "@mini/types";
import { people } from "./teamAnswers";
import type { TeamApp } from "./teamApps";
import { TEAM_KEY } from "./teamBase";
import { isRecord, line, ownerOf } from "./teamText";
import type { AppDraft } from "./types";
import { versionsOf } from "./versions";

/** One of the two versions. */
export interface TeamVersion { number: number; version: string }
export interface TeamPick extends TeamVersion { by: string; mine: boolean; at: number }
type Asked = Pick<TeamApp, "key" | "number" | "version" | "other">;
export interface TeamPicks {
  /** Who prefers which of the two versions that the app has now, oldest first; nobody when it has one. */
  picks(key: string): TeamPick[];
  /** The person would keep this one of the two; null: they take that back. */
  pick(app: Asked, version: string | null): Promise<void>;
}

export interface PickValue { v: 1; app: string; by: string; number: number; version: string; over: string }
const SHA = /^[0-9a-f]{64}$/;
export function readPick(raw: unknown): PickValue | undefined {
  if (!isRecord(raw) || raw.v !== 1) return undefined;
  const { app, by, number, version, over } = raw;
  if (typeof app !== "string" || !TEAM_KEY.test(app) || typeof version !== "string" || !SHA.test(version) || typeof over !== "string" || !SHA.test(over) || version === over) return undefined;
  return { v: 1, app, by: line(by, 60), number: typeof number === "number" && Number.isInteger(number) && number > 0 && number < 100_000 ? number : 1, version, over };
}

interface Room { entries(): CollabEntry<unknown>[]; get(id: string): CollabEntry<unknown> | undefined; update(id: string, v: PickValue): Promise<unknown>; remove(id: string): Promise<unknown> }
export function teamPicks({ room, me, called, list, run }: { room: Room; me: string; called: string; list: () => TeamApp[]; run: (work: () => Promise<unknown>) => Promise<void> }): TeamPicks {
  const idOf = (key: string, who: string) => `pick~${key}~${who}`;
  return {
    picks(key) {
      const app = list().find((a) => a.key === key), other = app?.other;
      if (!app || !other) return [];
      return room.entries().flatMap((e): TeamPick[] => {
        // One each, and the maker is the one who asks.
        if (e.id !== idOf(key, e.by) || e.by === ownerOf(key)) return [];
        const p = readPick(e.value), of = p && [app, other].find((v) => v.version === p.version);
        if (!p || p.app !== key || !of || p.over !== (of === app ? other : app).version) return [];
        return [{ by: e.by === me ? "You" : p.by || "A teammate", mine: e.by === me, at: e.at, number: of.number, version: of.version }];
      }).sort((a, b) => a.at - b.at || a.by.localeCompare(b.by));
    },
    async pick(app, version) {
      const id = idOf(app.key, me), pair = app.other ? [app, app.other] : [], one = pair.find((v) => v.version === version), over = pair.find((v) => v.version !== version);
      if (!version) { if (room.get(id)) await run(() => room.remove(id)); return; }
      if (!one || !over) return;
      await run(() => room.update(id, { v: 1, app: app.key, by: called, number: one.number, version: one.version, over: over.version }));
    },
  };
}

/** Who prefers which, in whole sentences, the one that most people prefer first: "Ben and Chen prefer version 3." */
export function pickLines(picks: readonly TeamPick[]): { version: string; number: number; count: number; text: string }[] {
  return [...new Set(picks.map((p) => p.version))].map((version) => {
    const who = picks.filter((p) => p.version === version), names = [...who.filter((p) => p.mine), ...who.filter((p) => !p.mine)].map((p) => p.by), number = who[0]?.number ?? 1;
    return { version, number, count: who.length, text: `${people(names)} ${names.length === 1 && names[0] !== "You" ? "prefers" : "prefer"} version ${number}.` };
  }).sort((a, b) => b.count - a.count || b.number - a.number);
}

/** For the person about to publish the version on screen: that most of the team prefers the other one. Undefined when they don't, and for a
 *  version that is neither of the two that the team was asked about. */
export function otherPreferred(picks: readonly TeamPick[], version: string | undefined, asked: Pick<TeamApp, "version" | "other"> | undefined): string | undefined {
  if (!version || (version !== asked?.version && version !== asked?.other?.version)) return undefined;
  const [best, next] = pickLines(picks);
  return best && best.version !== version && best.count > (next?.count ?? 0) ? best.text : undefined;
}

/** The versions of the open app that can stand beside the one on screen, newest first, under the numbers that the team knows them by. */
export function otherVersions(app: AppDraft | undefined): { index: number; number: number; version: string; ask: string }[] {
  const now = app?.turns[app.head]?.sha;
  return versionsOf(app).versions.reverse().flatMap((v) => {
    const version = app?.turns[v.index]?.sha;
    return v.html !== undefined && version && version !== now ? [{ index: v.index, number: v.index + 1, version, ask: v.ask.trim().replace(/\s+/g, " ") }] : [];
  }).filter((v, i, all) => all.findIndex((o) => o.version === v.version) === i);
}
