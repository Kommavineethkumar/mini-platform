// Thanks between people (docs/PORTAL_API.md, "Thanks"): what one is, the pictures it can have, and how it reads. Pure.
import { bare } from "./util";

export const WORDS_MAX = 400, PEOPLE_MAX = 20;
export type LookId = "thanks" | "help" | "work" | "idea" | "care" | "team";
/** The pictures, in the order they are offered. `say` starts the words of somebody who does not know how to. */
export const LOOKS: readonly { id: LookId; mark: string; label: string; say: string }[] = [
  { id: "thanks", mark: "💛", label: "Thank you", say: "Thank you for …" },
  { id: "help", mark: "🤝", label: "Big help", say: "You helped me when …" },
  { id: "work", mark: "🌟", label: "Great work", say: "I loved how you …" },
  { id: "idea", mark: "💡", label: "Good idea", say: "Your idea to … made a difference" },
  { id: "care", mark: "🌻", label: "So kind", say: "It meant a lot that you …" },
  { id: "team", mark: "🎉", label: "Team effort", say: "Together you …" },
];
export const lookOf = (id: string) => LOOKS.find((l) => l.id === id) ?? LOOKS[0]!;

export type SeenBy = { kind: "org" } | { kind: "workspace" | "conversation"; id: string };
export interface Named { id: string; name: string }
export interface Thanked {
  id: string; from: Named; to: Named[]; words: string; look: LookId; at: number;
  seenBy: { kind: SeenBy["kind"]; id?: string; name?: string };
  /** The message it is about, for somebody who can read that. */ about?: { conversation: string; message: string };
  canRemove: boolean; /** For somebody it thanks: whether it is on their profile. */ onProfile?: boolean;
}
export interface ThanksInput { to: string[]; words: string; look: LookId; seenBy: SeenBy; message?: string }

const text = (x: unknown): string => (typeof x === "string" ? x : "");
const named = (x: unknown): Named | null => { const r = x as Record<string, unknown> | null; return text(r?.id) ? { id: text(r?.id), name: text(r?.name) || "Somebody" } : null; };
export function parseThanks(raw: unknown): Thanked | null {
  const r = raw as Record<string, unknown> | null, from = named(r?.from), seen = r?.seenBy as Record<string, unknown> | undefined, about = r?.about as Record<string, unknown> | undefined;
  const to = Array.isArray(r?.to) ? r.to.flatMap((p) => named(p) ?? []) : [];
  if (!r || !text(r.id) || !from || !text(r.words) || typeof r.at !== "number") return null;
  const kind = seen?.kind === "workspace" || seen?.kind === "conversation" ? seen.kind : "org";
  return { id: text(r.id), from, to, words: text(r.words), look: lookOf(text(r.look)).id, at: r.at, canRemove: r.canRemove === true,
    seenBy: { kind, ...(text(seen?.id) ? { id: text(seen?.id) } : {}), ...(text(seen?.name) ? { name: text(seen?.name) } : {}) },
    ...(text(about?.conversation) && text(about?.message) ? { about: { conversation: text(about?.conversation), message: text(about?.message) } } : {}),
    ...(typeof r.onProfile === "boolean" ? { onProfile: r.onProfile } : {}) };
}

const nameFor = (p: Named, me: string, first: boolean): string => (bare(p.id) === bare(me) ? (first ? "You" : "you") : p.name);
/** "You", "Bea Lund". */
export const giverName = (t: Pick<Thanked, "from">, me: string): string => nameFor(t.from, me, true);
/** "you", "Vik and Priya", "Vik, Priya and Cal", "Vik, Priya, Cal and 4 others"; the reader comes first. */
export function thankedNames(t: Pick<Thanked, "to">, me: string, most = 4): string {
  const all = [...t.to].sort((a, b) => Number(bare(b.id) === bare(me)) - Number(bare(a.id) === bare(me))).map((p) => nameFor(p, me, false));
  const rest = all.length > most ? all.length - most + 1 : 0, shown = rest ? all.slice(0, most - 1) : all, last = rest ? `${rest} others` : shown.pop();
  return shown.length ? `${shown.join(", ")} and ${last}` : last ?? "somebody";
}
/** Who can see it, in words. */
export const seenWords = (s: Thanked["seenBy"], org: string): string =>
  s.kind === "org" ? `Everyone in ${org}` : s.kind === "workspace" ? s.name ?? "One workspace" : s.name ? `People in ${s.name}` : "People in the conversation";

/** The rows under the month they belong to, the newest first; the last seven days are "This week". */
export function byMonth<T extends { at: number }>(rows: readonly T[], now: number): { title: string; rows: T[] }[] {
  const out: { title: string; rows: T[] }[] = [], year = new Date(now).getFullYear();
  for (const r of rows) {
    const d = new Date(r.at);
    const title = now - r.at < 7 * 86_400_000 ? "This week" : d.toLocaleDateString(undefined, { month: "long", ...(d.getFullYear() === year ? {} : { year: "numeric" }) });
    const last = out.at(-1);
    if (last?.title === title) last.rows.push(r); else out.push({ title, rows: [r] });
  }
  return out;
}

/** What is still missing before it can be given; nothing when it is whole. */
export function thanksProblem(d: { to: readonly string[]; words: string }): string | undefined {
  if (!d.to.length) return "Choose who you thank.";
  if (!d.words.trim()) return "Say what you thank them for.";
  return [...d.words.trim()].length > WORDS_MAX ? `Keep it to ${WORDS_MAX} characters.` : undefined;
}

/** The Portal view's params for one thanks, from the shell's inbox. Untrusted: it is only looked for among those the reader may see. */
export function thanksParam(params: unknown): Record<string, string> | undefined {
  const p = params as { section?: unknown; thanks?: unknown } | null | undefined;
  return p && typeof p === "object" && p.section === "thanks" ? { ...(typeof p.thanks === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(p.thanks) ? { thanks: p.thanks } : {}) } : undefined;
}
