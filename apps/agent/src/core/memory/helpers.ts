// Small pure helpers for the memory engine.
import { DAY, type MemoryConfig } from "./config";
import { screen } from "./safety";
import { contentSet } from "./text";
import { ABOUT_KINDS, type About, type MemoryContext, type MemoryItem, type MemoryType, type ScopeKind } from "./types";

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

/** One sentence per note; an episode's outcome is a little shorter. */
export const MAX_TEXT = 500;
export const MAX_DETAIL = 400;

export const MAX_ALIASES = 8;
export const MAX_ALIAS = 40;
export const MAX_ABOUT = 80;

/**
 * Other words an item can be found by: lower-cased, de-duplicated, at most 8 of 40 characters. An alias whose words are
 * all in the text already adds nothing and is dropped, and so is one the safety screen would refuse as text (a bad alias
 * never refuses the save; it is just not kept).
 */
export function cleanAliases(raw: unknown, text: string, o: { typedByPerson?: boolean } = {}): string[] {
  if (!Array.isArray(raw)) return [];
  const have = contentSet(text);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw) {
    if (out.length >= MAX_ALIASES) break;
    if (typeof r !== "string") continue;
    let a: string;
    try {
      a = normalize(cleanText(r, MAX_ALIAS));
    } catch {
      continue;
    }
    const words = contentSet(a);
    if (!words.size || seen.has(a)) continue;
    if ([...words].every((w) => have.has(w))) continue;
    if (!screen(a, o).ok) continue;
    seen.add(a);
    out.push(a);
  }
  return out;
}

/** Aliases of an item after adding more: the old ones first, capped. Returns undefined when there are none. */
export function mergeAliases(old: string[] | undefined, more: string[]): string[] | undefined {
  const out = [...new Set([...(old ?? []), ...more])].slice(0, MAX_ALIASES);
  return out.length ? out : undefined;
}

/** Who or what an item is about, or undefined when it does not say so cleanly. */
export function cleanAbout(raw: unknown, o: { typedByPerson?: boolean } = {}): About | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { kind, name } = raw as { kind?: unknown; name?: unknown };
  if (typeof kind !== "string" || !(ABOUT_KINDS as string[]).includes(kind)) return undefined;
  let n: string;
  try {
    n = cleanText(name, MAX_ABOUT);
  } catch {
    return undefined;
  }
  if (!screen(n, o).ok) return undefined;
  return { kind: kind as About["kind"], name: n };
}

/** What recall and duplicate search read of an item: its text, an episode's outcome, and its aliases. */
export function searchText(i: Pick<MemoryItem, "type" | "text" | "detail" | "aliases" | "digest">): string {
  const parts = [i.text];
  // A digest's detail line is cut to size; every task in it stays findable.
  if (i.digest) parts.push(...i.digest.parts.map((p) => p.text));
  else if (i.type === "episode" && i.detail) parts.push(i.detail);
  if (i.aliases?.length) parts.push(i.aliases.join(" "));
  return parts.join(" ");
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
