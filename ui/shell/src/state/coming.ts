// A first day that is ready before somebody is here (docs/design/project-starters.md, "Someone is coming"): what a teammate keeps for
// a person who has not joined the workspace or project yet. Pure. The reads and writes are comingStore.ts, the dialog is
// frame/ComingDialog.tsx, and once the person is here it is a hello like any other (firstDay.ts).
//
// It is one entry of the core room `starters`, `coming-<key>~<who keeps it>`. The key is made from the address the person will join
// with, so it finds them, and nobody can read the address in it at a glance. The Portal says who wrote an entry.
import { cleanWords, type Hello } from "./firstDay";

/** It waits this long, and is taken out by whoever keeps the next one after that. An invite lasts 30 days at the most. */
export const COMING_MS = 60 * 864e5;
export const NAME_MAX = 60, MAIL_MAX = 254;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
export const cleanName = (v: unknown): string => line(v, NAME_MAX);

/** An address as the Portal keeps it, or null when it is not one. */
export function cleanMail(v: string): string | null {
  const m = v.trim().toLowerCase();
  return m.length <= MAIL_MAX && /^[^\s@<>]+@[^\s@<>]+$/.test(m) ? m : null;
}
/** The same for the same person in one organisation, and of no use in another. */
export async function mailKey(orgId: string, mail: string): Promise<string> {
  const sum = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(["mini-coming-v1", orgId, mail])));
  return [...new Uint8Array(sum)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Coming { id: string; seq: number; key: string; name: string; by: { id: string; name: string }; at: number; words: string; task: { id: string; title: string } | null }
export const comingId = (key: string, by: string): string => `coming-${key}~${by}`;
export const comingValue = (c: { key: string; name: string; byName: string; words: string; task: { id: string; title: string } | null }): Record<string, unknown> =>
  ({ v: 1, key: c.key, name: c.name, byName: c.byName, ...(c.words ? { words: c.words } : {}), ...(c.task ? { task: c.task } : {}) });
export function parseComing(e: { id: string; value: unknown; seq: number; by: string; at: number }): Coming | null {
  const v = e.value;
  if (!isObj(v) || v.v !== 1 || typeof v.key !== "string" || !/^[0-9a-f]{32}$/.test(v.key) || !e.by || e.id !== comingId(v.key, e.by)) return null;
  const task = isObj(v.task) && typeof v.task.id === "string" && v.task.id && v.task.id.length <= 200 && line(v.task.title, 200) ? { id: v.task.id, title: line(v.task.title, 200) } : null, words = cleanWords(v.words);
  return task || words ? { id: e.id, seq: e.seq, key: v.key, name: cleanName(v.name) || "Someone", by: { id: e.by, name: line(v.byName, 60) || "A teammate" }, at: e.at, words, task } : null;
}
/** Still waiting for them, the latest first. `here`: the keys of the people who have joined. */
export const waiting = (all: readonly Coming[], here: ReadonlySet<string>, now: number): Coming[] => all.filter((c) => !here.has(c.key) && now - c.at < COMING_MS).sort((a, b) => b.at - a.at);
/** They are here: what was kept for them is a hello now. */
export const asHello = (c: Coming, to: string): Hello => ({ id: c.id, seq: c.seq, to, by: c.by, at: c.at, words: c.words, task: c.task, event: null, ahead: true });
/** Which tasks are kept, and for whom. `but`: the one being changed. */
export const keptFor = (all: readonly Coming[], but?: string): Map<string, string> => new Map(all.flatMap((c) => (c.task && c.id !== but ? [[c.task.id, c.name] as const] : [])));

/** "“Write the plan” and a few words". */
export const whatWords = (c: Pick<Coming, "task" | "words">): string => [c.task ? `“${c.task.title}”` : "", c.words ? "a few words" : ""].filter(Boolean).join(" and ");

// ------------------------------------------------------------------ who was invited

export interface Invited { id: string; mail: string }
/** The invites this person sent to a place that nobody has accepted yet, the latest first. */
export function invitedTo(raw: unknown, me: string, place: { kind: string; id: string }, now: number): Invited[] {
  const all = isObj(raw) && Array.isArray(raw.invites) ? raw.invites.filter(isObj) : [], seen = new Set<string>();
  return all.filter((i) => i.status === "pending" && isObj(i.createdBy) && i.createdBy.id === me && !(typeof i.expiresAt === "number" && i.expiresAt < now))
    .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))
    .flatMap((i) => {
      const ids = place.kind === "project" ? i.projectIds : i.workspaceIds, mail = typeof i.email === "string" ? cleanMail(i.email) : null;
      if (typeof i.id !== "string" || !mail || seen.has(mail) || !Array.isArray(ids) || !ids.includes(place.id)) return [];
      seen.add(mail);
      return [{ id: i.id, mail }];
    });
}
/** "sam@acme.test", "sam@acme.test and 2 others". */
export const invitedNames = (l: readonly Invited[]): string => (l.length < 2 ? (l[0]?.mail ?? "") : l.length === 2 ? `${l[0].mail} and ${l[1].mail}` : `${l[0].mail} and ${l.length - 1} others`);
