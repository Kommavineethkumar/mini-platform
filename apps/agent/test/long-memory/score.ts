// LongMemEval (Wu et al., 2024; the cleaned "s" set), scored as its authors score retrieval: each question comes with about
// 48 earlier chats, and the search should bring back the ones that hold the answer. No model is called: this measures
// Mini's own look back at earlier chats (core/recall.ts). The data is not in the repository; README.md says where to get it.
import { recallSearch } from "../../src/core/recall";
import { AgentStore, MemoryKv } from "../../src/core/store";
import type { Conversation } from "../../src/core/types";

export interface Question {
  question_id: string; question_type: string; question: string;
  answer_session_ids: string[]; haystack_session_ids: string[]; haystack_dates: string[];
  haystack_sessions: { role: "user" | "assistant"; content: string }[][];
}

/** Questions with an answer to find (the ones ending in _abs have none), split in half within each type of question. */
export function halves(all: readonly Question[]): { tuning: Question[]; heldBack: Question[] } {
  const seen = new Map<string, number>(), tuning: Question[] = [], heldBack: Question[] = [];
  for (const q of all.filter((x) => !x.question_id.endsWith("_abs"))) {
    const n = seen.get(q.question_type) ?? 0;
    seen.set(q.question_type, n + 1);
    (n % 2 ? heldBack : tuning).push(q);
  }
  return { tuning, heldBack };
}

/** "2023/05/30 (Tue) 23:40" */
const at = (d: string) => Date.parse(`${d.slice(0, 10).replaceAll("/", "-")}T${d.slice(-5)}:00Z`);

export interface Found { q: Question; ids: string[]; ms: number }
/** What Mini brings back for one question, best first, from a store that holds that question's chats and nothing else. */
export async function look(q: Question, limit = 10): Promise<Found> {
  const store = new AgentStore(new MemoryKv());
  for (const [i, turns] of q.haystack_sessions.entries()) {
    const id = `s${i}`, t = at(q.haystack_dates[i]);
    await store.saveConversation({ id, title: turns[0]?.content.slice(0, 60) ?? id, createdAt: t, updatedAt: t, items: [], history: turns.map((m) => ({ role: m.role, content: m.content })) } as unknown as Conversation);
  }
  const t0 = performance.now();
  const hits = await recallSearch(store, { query: q.question, limit });
  return { q, ids: hits.map((h) => q.haystack_session_ids[Number(h.id.slice(1))]), ms: performance.now() - t0 };
}

const share = (n: number, of: number) => (of ? Math.round((1000 * n) / of) / 10 : 0);
/** `any`: at least one chat with the answer is among the first k. `all`: every one is. */
export function tally(found: readonly Found[], k: number): { any: number; all: number } {
  const top = (f: Found) => new Set(f.ids.slice(0, k));
  return {
    any: share(found.filter((f) => f.q.answer_session_ids.some((id) => top(f).has(id))).length, found.length),
    all: share(found.filter((f) => f.q.answer_session_ids.every((id) => top(f).has(id))).length, found.length),
  };
}
