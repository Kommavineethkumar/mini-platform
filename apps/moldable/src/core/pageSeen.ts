// What teammates changed on a shared page since this person last looked at it: the page as they last saw it (kept on their device,
// seenPages.ts), beside the page as it is. Who changed a snippet, and when, is the room's word. Who removed one is not known: the room
// keeps no word of it. Pure.
import type { SnippetKind } from "./notebook";
import { entryBytes } from "./teamPages";

/** A snippet as it was last seen. `source` is absent when there was no room to keep it. */
export interface SeenPart { id: string; kind: SnippetKind; seq: number; source?: string }
/** `at`: when the person last saw all of the page. */
export interface SeenPage { v: 1; at: number; parts: SeenPart[] }
/** A snippet as the room has it. */
export interface PartNow { id: string; kind: SnippetKind; source: string; seq: number; by: string; at: number; /** This person's change, not sent yet. */ pending: boolean }

export interface Change {
  id: string; kind: SnippetKind; how: "changed" | "added" | "removed";
  /** Who wrote it last, and when. Absent for one that was removed. */
  by?: string; at?: number;
  /** As it was last seen. Absent for one that was added, and when it was too long to keep. */
  before?: string;
  /** The snippet it stood under. */
  after?: string;
}

/** The most that is kept of one page, as JSON. */
export const SEEN_MOST = 256 * 1024;
const KINDS: readonly unknown[] = ["text", "script", "example"];

/** A page as it was stored, or null for anything else. */
export function readSeen(value: unknown): SeenPage | null {
  const p = value as Partial<SeenPage> | null | undefined;
  if (!p || typeof p !== "object" || p.v !== 1 || !Number.isFinite(p.at) || !Array.isArray(p.parts)) return null;
  const ok = (p.parts as (Partial<SeenPart> | null)[]).every((x) => x && typeof x.id === "string" && KINDS.includes(x.kind) && Number.isFinite(x.seq) && (x.source === undefined || typeof x.source === "string"));
  return ok ? (p as SeenPage) : null;
}

/** The page cut to what is kept: from the first snippet whose words do not fit, only that it was there. */
export function bounded(page: SeenPage): SeenPage {
  let left = SEEN_MOST;
  return { ...page, parts: page.parts.map(({ source, ...part }) => {
    left -= entryBytes(source ?? "") + 200;
    return source === undefined || left < 0 ? part : { ...part, source };
  }) };
}

/** Who changed a snippet last, this person left out, and when. Empty for one that was removed. */
export type By = Pick<PartNow, "by" | "at"> | Record<string, never>;

/** The snippets that teammates changed, added or removed after `was`. Not what this person wrote, here or on another device. */
export function newsIn(was: SeenPage, now: readonly PartNow[], me: string | undefined): [string, By][] {
  const seen = new Map(was.parts.map((p) => [p.id, p])), there = new Set(now.map((p) => p.id));
  const news = now.filter((p) => {
    const old = seen.get(p.id);
    return !p.pending && p.by !== me && (!old || (p.seq > old.seq && p.source !== old.source));
  });
  return [...news.map((p): [string, By] => [p.id, { by: p.by, at: p.at }]), ...was.parts.filter((p) => !there.has(p.id)).map((p): [string, By] => [p.id, {}])];
}

/** What there is to say of the snippets in `news` as the page reads now, in the page's order, removed ones last. Changed back is no change. */
export function changesIn(was: SeenPage, now: readonly PartNow[], news: ReadonlyMap<string, By>): Change[] {
  const seen = new Map(was.parts.map((p) => [p.id, p])), there = new Set(now.map((p) => p.id));
  const out: Change[] = [];
  now.forEach((p, i) => {
    const old = seen.get(p.id);
    if (!news.has(p.id) || (old && old.source === p.source)) return;
    out.push({ id: p.id, kind: p.kind, how: old ? "changed" : "added", ...news.get(p.id), before: old?.source, after: now[i - 1]?.id });
  });
  was.parts.forEach((p, i) => { if (news.has(p.id) && !there.has(p.id)) out.push({ id: p.id, kind: p.kind, how: "removed", before: p.source, after: was.parts[i - 1]?.id }); });
  return out;
}

/** The page as seen now, but for the snippets in `news`: those stay as they were last seen. */
export function seenNow(was: SeenPage | undefined, now: readonly PartNow[], news: ReadonlyMap<string, unknown>): SeenPart[] {
  const seen = new Map(was?.parts.map((p) => [p.id, p])), there = new Set(now.map((p) => p.id));
  const out = now.flatMap((p): SeenPart[] => {
    const old = seen.get(p.id);
    // A change on its way has no number yet: it is this person's, so it is no news once it has one.
    if (news.has(p.id) || p.pending) return old ? [old] : [];
    return [{ id: p.id, kind: p.kind, seq: p.seq, source: p.source }];
  });
  was?.parts.forEach((p, i) => {
    if (!news.has(p.id) || there.has(p.id)) return;
    const under = was.parts[i - 1]?.id;
    out.splice(under === undefined ? 0 : out.findIndex((x) => x.id === under) + 1 || out.length, 0, p);
  });
  return out;
}

// ---- in words
/** "Monday", "yesterday", "9:41 AM", "3 Dec". */
export function sinceWord(at: number, now = Date.now()): string {
  const d = new Date(at), n = new Date(now), day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(n) - day(d)) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "yesterday";
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) });
}

/**
 * The line at the top of the page. `who`: the ids of the people it starts with, whoever changed something last first; `did` goes on from their
 * names: "changed 2 snippets and added 1 since Monday". `gone` stands by itself, since who removed one is not known.
 */
export function newsSaid(changes: readonly Change[], since: string): { who: string[]; did: string; gone: string } {
  const count = (how: Change["how"]) => changes.filter((c) => c.how === how).length, snippets = (n: number) => `${n} ${n === 1 ? "snippet" : "snippets"}`;
  const [changed, added, removed] = [count("changed"), count("added"), count("removed")];
  const who = [...new Set([...changes].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).flatMap((c) => (c.by ? [c.by] : [])))];
  const did = [changed && `changed ${snippets(changed)}`, added && `added ${changed ? added : snippets(added)}`].filter(Boolean).join(" and ");
  const were = removed === 1 ? "was removed" : "were removed";
  return { who, did: did && `${did} since ${since}.`, gone: !removed ? "" : did ? `${removed} ${were}.` : `${snippets(removed)} ${were} since ${since}.` };
}
