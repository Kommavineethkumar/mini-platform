// Memory settings (docs/DECISIONS.md D16-D19 and the "proposed defaults" paragraph after them). Every default the owner has
// not confirmed yet is a setting here, so it can change without a code change; `readMemoryConfig` reads them from the
// Agent's settings (manifest `settings`).
import type { MemoryType } from "./types";

const DAY = 86_400_000;

export interface MemoryConfig {
  /** Person-wide memory: preferences learned in personal workspaces, or marked "about me", follow the person (Q3). */
  personWide: boolean;
  /** D17: the agent saves while it works. Off: everything it infers becomes a proposal. */
  learnQuietly: boolean;
  /** Quiet saves one run may make. */
  maxSavesPerRun: number;
  /** Finished tasks (episodes) are kept this many days, or `keptDays` when kept on purpose (Q6). */
  episodeDays: number;
  keptDays: number;
  /** Facts and preferences: 0 = until forgotten (Q6). A positive number drops an unused one after that many days. */
  factDays: number;
  /** Items that go unused fade to dormant before anything is deleted (Q6). */
  fading: boolean;
  /** Fade below this retention score. */
  fadeBelow: number;
  /** Half-life in days per type for the retention score; 0 = never decays. */
  halfLife: Record<MemoryType, number>;
  /** Deleting a chat forgets what only that chat taught (Q6). */
  forgetWithChat: boolean;
  /** Superseded items are kept this long as history, then dropped. */
  supersededDays: number;
  /** A declined proposal is not proposed again for this long. */
  declinedDays: number;
  /** Tokens: pinned and preference items in the system prompt; per-turn retrieved items in the first user message. */
  coreTokens: number;
  retrievalTokens: number;
  retrievalK: number;
  /** Caps per scope, so one key stays far below the 1 MiB value limit. */
  maxItemsPerScope: number;
  /** Team memory: reserved for the explicit "share to team memory" step (MEM10); nothing reads it yet. */
  teamShare: boolean;
}

export const DEFAULT_MEMORY_CONFIG: MemoryConfig = {
  personWide: true,
  learnQuietly: true,
  maxSavesPerRun: 5,
  episodeDays: 30,
  keptDays: 90,
  factDays: 0,
  fading: true,
  fadeBelow: 0.15,
  halfLife: { preference: 365, fact: 120, episode: 21, procedure: 0 },
  forgetWithChat: true,
  supersededDays: 30,
  declinedDays: 30,
  coreTokens: 600,
  retrievalTokens: 800,
  retrievalK: 8,
  maxItemsPerScope: 400,
  teamShare: false,
};

const num = (v: unknown, dflt: number, lo: number, hi: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.floor(n))) : dflt;
};
const bool = (v: unknown, dflt: boolean) => (typeof v === "boolean" ? v : dflt);

export function readMemoryConfig(raw: Record<string, unknown> | undefined | null): MemoryConfig {
  const s = raw ?? {};
  const d = DEFAULT_MEMORY_CONFIG;
  return {
    ...d,
    personWide: bool(s.memoryPersonWide, d.personWide),
    learnQuietly: bool(s.memoryLearnQuietly, d.learnQuietly),
    maxSavesPerRun: num(s.memoryMaxSavesPerRun, d.maxSavesPerRun, 0, 20),
    episodeDays: num(s.memoryEpisodeDays, d.episodeDays, 1, 3650),
    keptDays: num(s.memoryKeptDays, d.keptDays, 1, 3650),
    factDays: num(s.memoryFactDays, d.factDays, 0, 36500),
    fading: bool(s.memoryFading, d.fading),
    forgetWithChat: bool(s.memoryForgetWithChat, d.forgetWithChat),
  };
}

export const daysToMs = (n: number) => n * DAY;
export { DAY };
