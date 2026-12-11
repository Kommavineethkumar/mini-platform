// Which version of a bot a run ran under. Counts and a hash only: never the instructions themselves.
import type { BotVersion } from "./bot-history";
import type { Conversation, Run } from "./types";

/** A version was saved between the run's start and its end, so no single version ran it. */
export const EDITED_DURING_RUN = "edited-during-run" as const;
export type BotVersionAt = number | typeof EDITED_DURING_RUN;
export interface VersionStamp { botVersionAt?: BotVersionAt; instrHash?: string }

/** FNV-1a, 32 bits, as 8 hex digits. It tells that instructions changed; it is not a secret and not a security hash. */
export function instrHashOf(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** `history` is newest first, as `readBotHistory` returns it. */
export function versionStampOf(
  run: Pick<Run, "startedAt" | "endedAt">, conv: Pick<Conversation, "botInstructions">, history: readonly BotVersion[], now: number,
): VersionStamp {
  const end = run.endedAt ?? now;
  // Version 1 is the instructions as they were before the first save, stored at the bot's last activity, not at a save: a baseline, never an edit during a run.
  if (history.some((v) => v.n !== 1 && v.at > run.startedAt && v.at <= end)) return { botVersionAt: EDITED_DURING_RUN };
  let latest: BotVersion | undefined;
  for (const v of history) if (v.at <= run.startedAt && (!latest || v.at > latest.at)) latest = v;
  // A run from before even the baseline's moment ran what the baseline holds: nothing had been saved before it.
  if (!latest) latest = history.find((v) => v.n === 1);
  if (latest) return { botVersionAt: latest.at, instrHash: instrHashOf(latest.settings.botInstructions ?? "") };
  return history.length === 0 ? { instrHash: instrHashOf(conv.botInstructions ?? "") } : {};
}

/** What two stamps are compared by when asking whether the bot changed between them; absent when no single version ran the run. */
export function versionKey(v: VersionStamp): string | undefined {
  if (v.botVersionAt === EDITED_DURING_RUN || (v.botVersionAt === undefined && v.instrHash === undefined)) return undefined;
  return `${v.botVersionAt ?? ""}|${v.instrHash ?? ""}`;
}
