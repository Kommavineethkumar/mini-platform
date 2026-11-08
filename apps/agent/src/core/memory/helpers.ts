// Small pure helpers for the memory engine.
import { DAY, type MemoryConfig } from "./config";
import type { MemoryContext, MemoryItem, MemoryType, ScopeKind } from "./types";

/** A document must score at least this much BM25 to be recalled for a query (a single weak word is not enough). */
export const BM25_MIN = 0.01;

/** ...and at least this share of the best match's score: a note that matches only a stray word beside a strong match is noise. */
export const BM25_REL_MIN = 0.3;

export const normalize = (s: string) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** One clean line: no control characters, no list marker, collapsed spaces. Throws a reason the person can read. */
export function cleanText(raw: unknown, max: number): string {
  if (typeof raw !== "string") throw new Error("text is required");
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().replace(/^[-*]\s+/, "");
  if (!t) throw new Error("text is required");
  if (t.length > max) throw new Error(`A memory is at most ${max} characters; say it shorter.`);
  return t;
}

export function newItemId(now: number): string {
  return `m_${now.toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
}

const PREFERENCE = /\b(?:prefers?|likes?|loves?|hates?|dislikes?|favou?rite|always|never|wants?|wishes?|would rather|can't stand|enjoys?)\b/i;
export function guessType(text: string): MemoryType {
  return PREFERENCE.test(text) ? "preference" : "fact";
}

/** More specific scopes weigh more when two items compete (Claude Code loads broad to specific; later wins). */
export function scopeBoost(s: ScopeKind): number {
  return s === "chat" ? 1 : s === "project" ? 1 : s === "workspace" ? 0.6 : 0.3;
}

/** `R = importance * 2^(-age / halfLife) * (1 + 0.2 * min(uses, 5))`; a half-life of 0 never decays. */
export function retentionScore(i: MemoryItem, now: number, cfg: MemoryConfig): number {
  const half = cfg.halfLife[i.type];
  const age = Math.max(0, now - (i.lastUsedAt ?? i.updatedAt)) / DAY;
  const decay = half > 0 ? Math.pow(2, -age / half) : 1;
  return i.importance * decay * (1 + 0.2 * Math.min(i.uses, 5));
}

export function scopeLabel(s: ScopeKind, ctx: MemoryContext): string {
  switch (s) {
    case "person": return "Everywhere";
    case "workspace": return ctx.workspaceName ? `This workspace (${ctx.workspaceName})` : "This workspace";
    case "project": return ctx.projectName ? `Project ${ctx.projectName}` : "This project";
    default: return "This chat";
  }
}
