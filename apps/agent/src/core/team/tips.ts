// A message a teammate suggests for a shared chat: words for its owner to use or leave. It is never sent and never runs by itself:
// "used" means the owner put it in their own message box. What a room hands out passes `checkTip` and `tipsOf` before it is shown.
// docs/design/agent-shared-chats.md
import { cleanText, isPerson, type Person, type Row, type SharedChat, TOKEN, whole } from "./shared";

/** The suggestions for every shared chat of a team: `t<token>` is one, and `a<token>` says its chat's owner used it. */
export const TIPS_ROOM = "chat-tips";
export const TIP_CHARS = 2000;
/** The most one person can have waiting on one chat. */
export const WAITING_EACH = 5;
/** How long a used one still says so. */
export const USED_MS = 14 * 24 * 60 * 60 * 1000;
const LATEST = 7_258_118_400_000;

export interface Tip { v: 1; id: string; chat: string; by: Person; at: number; text: string }
export interface Used { v: 1; id: string; by: Person; at: number; used: true }
export interface Tips { /** Oldest first, so the first one asked is the first one seen. */ waiting: Tip[]; /** Newest first. */ used: (Tip & { usedAt: number })[] }
export const NO_TIPS: Tips = { waiting: [], used: [] };
export const answerId = (tip: string): string => `a${tip.slice(1)}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k));

/** Nothing when `value` is a suggestion, or the word that one was used, otherwise what is wrong (for the SDK, never for the screen). */
export function checkTip(id: string, value: unknown): string | null {
  if (!isRecord(value) || value.v !== 1 || value.id !== id || !TOKEN.test(id.slice(1))) return "not a suggestion";
  if (!isPerson(value.by) || !whole(value.at, 1, LATEST)) return "no one suggested it";
  if (id.startsWith("a")) return only(value, ["v", "id", "by", "at", "used"]) && value.used === true ? null : "not an answer";
  if (!id.startsWith("t") || !only(value, ["v", "id", "chat", "by", "at", "text"])) return "not a suggestion";
  if (typeof value.chat !== "string" || !TOKEN.test(value.chat)) return "no chat";
  return typeof value.text === "string" && value.text !== "" && value.text.length <= TIP_CHARS && cleanText(value.text) === value.text ? null : "text not allowed";
}

/**
 * What to show for each shared chat, by the chat's id. Left out: a suggestion for a chat that is not on the list, one whose name is
 * not the account that wrote it, one by the chat's own owner, and more than a person may have waiting. Only the chat's owner can
 * say that one was used.
 */
export function tipsOf(rows: readonly Row[], chats: readonly SharedChat[], now = Date.now()): Map<string, Tips> {
  const owners = new Map(chats.map((c) => [c.id, c.by.id])), answers = new Map<string, number>(), out = new Map<string, Tips>(), each = new Map<string, number>();
  const good = rows.filter((r) => checkTip(r.id, r.value) === null && (r.value as Tip | Used).by.id === r.by);
  const stamp = (r: Row) => r.at > 0 && !r.pending ? r.at : (r.value as Tip | Used).at;
  for (const r of good) if (r.id.startsWith("a")) answers.set(`${r.id}\n${r.by}`, stamp(r));
  const tips = good.filter((r) => r.id.startsWith("t")).map((r) => ({ ...(r.value as Tip), at: stamp(r) })).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  for (const tip of tips) {
    const owner = owners.get(tip.chat);
    if (owner === undefined || owner === tip.by.id) continue;
    const at = out.get(tip.chat) ?? { waiting: [], used: [] };
    const usedAt = answers.get(`${answerId(tip.id)}\n${owner}`);
    if (usedAt !== undefined) { if (now - usedAt < USED_MS) at.used.unshift({ ...tip, usedAt }); }
    else {
      const key = `${tip.chat}\n${tip.by.id}`, n = (each.get(key) ?? 0) + 1;
      each.set(key, n);
      if (n <= WAITING_EACH) at.waiting.push(tip);
    }
    out.set(tip.chat, at);
  }
  for (const t of out.values()) t.used.sort((a, b) => b.usedAt - a.usedAt);
  return out;
}

/** What one person's device clears: what they wrote, or was written for a chat of theirs, once its chat is gone or its use is old. */
export function staleTips(rows: readonly Row[], chats: readonly SharedChat[], me: string, now = Date.now()): string[] {
  const owners = new Map(chats.map((c) => [c.id, c.by.id])), tips = new Map<string, Tip>(), answers = new Map<string, Row>();
  for (const r of rows) {
    if (checkTip(r.id, r.value) !== null) continue;
    if (r.id.startsWith("t")) tips.set(r.id, r.value as Tip); else answers.set(r.id, r);
  }
  const out: string[] = [];
  for (const [id, tip] of tips) {
    const owner = owners.get(tip.chat), answer = answers.get(answerId(id));
    if (tip.by.id !== me && owner !== me) continue;
    if (owner === undefined || (answer && answer.by === owner && now - (answer.at || 0) >= USED_MS)) out.push(id, ...(answer ? [answer.id] : []));
  }
  for (const [id, answer] of answers) if (answer.by === me && !tips.has(`t${id.slice(1)}`)) out.push(id);
  return out;
}
