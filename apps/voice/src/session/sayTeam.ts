// What people say to their team: a room of Voice's own in the workspace Voice is open in. Words go there only when somebody presses
// "Send to the team" or "Share answer", and never a recording. What is in an entry, and what is believed when it comes back, is core/teamSay.ts.
import type { CollabRoomOptions, MiniCollab } from "@mini/sdk";
import { looksSensitive } from "../core/debrief";
import { ANSWER_MOST, isPerson, plain } from "../core/teamHandoff";
import { MESSAGE_ENTRY_MOST, MESSAGE_MOST, messageEntryProblem, messageKey, oldMessages, parseMessageKey, readTeamMessages, replyKey, TO_MOST, withAnswers, type NewMessage, type TeamMessage } from "../core/teamSay";
import type { TeamStatus } from "./handoffTeam";

/** Words that waited for a connection and were then refused, so they can be put back where they were written. */
export type Unsent = NewMessage | { /** The message it answers. */ answers: string; text: string };

export interface SayTeam {
  /** The scope this room belongs to. */
  key: string;
  name: string;
  noun: "workspace" | "project";
  /** What this person is called there. */
  me: string;
  canWrite(): boolean;
  status(): TeamStatus;
  list(): TeamMessage[];
  /** Without a connection it waits on this device and goes when there is one. Rejects, with words for the person, when it may not go. */
  send(id: string, m: NewMessage): Promise</** Its key in the list. */ string>;
  /** Takes a message of mine away for everyone, with its answers. */
  takeBack(message: string): Promise<void>;
  /** My answer; another one takes the place of the last. */
  answer(message: string, text: string): Promise<void>;
  removeAnswer(answer: string): Promise<void>;
  onChange(f: () => void): () => void;
  /** Also what was refused before this was called. */
  onUnsent(f: (u: Unsent) => void): () => void;
  close(): void;
}

export const MESSAGES_ROOM = "messages";

/** Why these words may not go, for the person, or null. Nothing is cut or taken out on the way: what goes is what was on screen. */
export function wordsProblem(texts: readonly string[], most: number): string | null {
  const over = Math.max(...texts.map((t) => t.length)) - most;
  if (over > 0) return `This is ${over} ${over === 1 ? "character" : "characters"} too long. Make it shorter first.`;
  return texts.some(looksSensitive) ? "Something in this looks like a secret, a number or a contact detail. Take it out first." : null;
}

/** The messages of the team Voice is open in, or null in a person's own workspace. */
export async function openSayTeam(collab: Pick<MiniCollab, "scope" | "room">, now: () => number = Date.now): Promise<SayTeam | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me || !isPerson(me)) return null;
  const options: CollabRoomOptions = { scope: "team", presenceMs: 0, notifySetConfirmation: true, maxEntryBytes: MESSAGE_ENTRY_MOST, validate: messageEntryProblem };
  const room = await collab.room<unknown, never>(MESSAGES_ROOM, options);
  if (room.scope.key !== scope.key) { room.close(); throw new Error("Voice is in another workspace now."); }
  const by = plain(scope.self?.name, 80) || "A teammate", noun = scope.kind === "project" ? "project" : "workspace";
  const attempt = async (write: () => Promise<unknown>): Promise<void> => { try { await write(); } catch (e) { throw said(e, noun); } };

  // A press that still waits for its answer says itself what went wrong. Any other write of mine that is refused had waited for a connection.
  const awaited = new Set<string>(), dealt = new Set<string>(), kept: Unsent[] = [], listeners = new Set<(u: Unsent) => void>();
  const write = async (id: string, value: unknown) => { awaited.add(id); try { await attempt(() => room.update(id, value)); } finally { awaited.delete(id); } };
  const refused = (id: string, value: unknown) => {
    const k = parseMessageKey(id), once = `${id} ${JSON.stringify(value)}`;
    if (k?.writer !== me || dealt.has(once) || messageEntryProblem(id, value)) return;
    dealt.add(once);
    if (awaited.has(id)) return;
    const v = value as { text: unknown; to?: unknown };
    const u: Unsent = k.kind === "t" ? { text: plain(v.text, MESSAGE_MOST), to: plain(v.to, TO_MOST) } : { answers: k.message, text: plain(v.text, ANSWER_MOST) };
    if (listeners.size) for (const f of listeners) f(u); else kept.push(u);
  };
  room.subscribe("conflict", (e) => refused(e.id, e.mine));
  const takeUnsent = () => {
    const writes = room.unsent();
    for (const w of writes) if (w.op === "set") refused(w.id, w.value);
    if (writes.length) void room.discardUnsent(writes).catch(() => { /* asked again the next time it opens */ });
  };
  room.subscribe("unsent", takeUnsent);
  takeUnsent();
  const drop = (ids: string[]) => (ids.length ? room.batch(ids.map((id) => ({ op: "del" as const, id }))) : Promise.resolve());
  const may = (problem: string | null) => { if (problem) throw new Error(problem); };
  return {
    key: scope.key, name: plain(scope.label.project || scope.label.workspace, 80) || "your team", noun, me: by,
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    status: () => room.status,
    list: () => readTeamMessages(room.status === "live" ? room.entries().map(({ pending: _, ...e }) => e) : room.entries(), { id: me, name: by }, now()),
    async send(id, m) {
      const text = m.text.trim(), to = m.to.trim();
      may(wordsProblem([text, to], MESSAGE_MOST));
      const key = messageKey(me, id);
      await write(key, { v: 1, by, text: plain(text, MESSAGE_MOST), ...(to ? { to: plain(to, TO_MOST) } : {}) });
      // Room for the next one. It was sent either way, so a clean-up that fails waits for the next.
      if (room.status === "live") await drop(oldMessages(room.entries(), me)).catch(() => {});
      return key;
    },
    async takeBack(message) {
      if (parseMessageKey(message)?.kind === "t" && parseMessageKey(message)?.writer === me) await attempt(() => drop(withAnswers(room.entries().map((e) => e.id), message)));
    },
    async answer(message, text) {
      may(wordsProblem([text.trim()], ANSWER_MOST));
      const words = plain(text, ANSWER_MOST);
      if (words) await write(replyKey(message, me), { v: 1, by, text: words });
    },
    async removeAnswer(answer) { const k = parseMessageKey(answer); if (k?.kind === "r" && k.writer === me) await attempt(() => room.remove(answer)); },
    onChange(f) { const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    onUnsent(f) { listeners.add(f); for (const u of kept.splice(0)) f(u); return () => { listeners.delete(f); }; },
    close: () => room.close(),
  };
}

/** Why the workspace did not take it, for the screen. */
const said = (e: unknown, noun: string): Error => {
  switch (String((e as { collabCode?: unknown } | null)?.collabCode ?? "")) {
    case "collab_forbidden": return new Error(`You can read these messages, but not add to them. Ask someone who manages the ${noun}.`);
    case "collab_too_large": return new Error("There is no room left for this. Take back an older message first.");
    case "collab_conflict": return new Error("Someone changed this at the same moment. Look at it and try again.");
    default: return new Error("That did not go through. Check your connection and try again.");
  }
};
