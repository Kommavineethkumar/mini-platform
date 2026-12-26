// A task from the Board begins with one of the person's setups (./pick.ts). Only how to work comes along: a setup's model, mode,
// limits and apps are the person's own press, so words that somebody else put into a task can never loosen what the Agent may do.
import { readSetups, SETUPS_KEY, type Setup } from "../setups";
import type { AgentStore } from "../store";
import { K } from "../store";
import type { KvStore } from "../types";
import { withOwn } from "./builtin";
import { readKept } from "./kept";
import { isMine, pickSetup, type Picked, type TaskWords } from "./pick";
import { changeWork } from "./work";

/** A setup with nothing in it but how to work. */
export const onlyWork = ({ id, name, work }: Setup): Setup => ({ id, name, ...(work ? { work } : {}) });
export const isOnlyWork = (s: Setup): boolean => !!s.work && Object.keys(s).every((k) => k === "id" || k === "name" || k === "work");

const text = (x: unknown, max: number): string => (typeof x === "string" ? x.slice(0, max) : "");
/** The words of a task as another app sent them. */
export function readTaskWords(x: unknown): TaskWords | undefined {
  const r = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {}, title = text(r.title, 300).trim();
  const labels = Array.isArray(r.labels) ? r.labels.map((l) => text(l, 60).trim()).filter(Boolean).slice(0, 20) : [], notes = text(r.notes, 4000);
  return title ? { title, ...(labels.length ? { labels } : {}), ...(notes ? { notes } : {}) } : undefined;
}

/** The setup for a task, or none: only one the person made or has used, and only with a clear winner. */
export async function setupForTask(kv: Pick<KvStore, "get">, task: TaskWords): Promise<Picked | undefined> {
  const all = withOwn(readSetups(await kv.get<unknown>(SETUPS_KEY))).filter((s) => s.work), mine = new Set<string>();
  for (const s of all) if (!s.work?.own || isMine(s, readKept(await kv.get<unknown>(K.harnessKept(s.id))))) mine.add(s.id);
  const p = pickSetup(task, all, (id) => mine.has(id));
  return p && { setup: onlyWork(p.setup), why: p.why };
}

/** Before a bot's run on a task: the owner's setup that fits it now, on the chat of that task. */
export async function fitTaskChat(store: AgentStore, chat: string, task: TaskWords | undefined, now: number): Promise<void> {
  const p = task && (await setupForTask(store.kv, task).catch(() => undefined));
  await store.withBotLock(chat, () => store.modifyConversation(chat, (c) => {
    if (p ? JSON.stringify(c.setup) === JSON.stringify(p.setup) : !c.setup) return false;
    if (p) c.setup = p.setup; else delete c.setup;
    return undefined;
  }), true);
  if (p) await changeWork(store.kv, chat, p.setup.id, now, (w) => (w.picked === p.why ? w : { ...w, picked: p.why }));
}
