// Who to ask about what in a workspace or project (docs/design/project-starters.md, "Who to ask"): what the list may hold, and how it
// is searched and told. Pure. The shell reads and writes it in state/whoToAskStore.ts, an agent's tools read it in
// apps/platform/src/teamKnows.ts.
//
// The list is one entry of the place's core room `starters`, `who-to-ask`. Any teammate's Mini can write the room, so each part is
// checked, cut, and drawn as text.
import type { CoreEntry } from "./coreRoom";

export const ASK_ID = "who-to-ask";
export const TOPICS_MAX = 30;
export const TOPIC_MAX = 60;
export const NOTE_MAX = 120;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

export interface Topic { id: string; /** "Billing". */ topic: string; /** More words it is found by: "Invoices, the company card". */ note?: string; who: { id: string; name: string } }
export interface AskList { topics: Topic[]; by: { id: string; name: string }; at: number; seq: number; value: unknown }
/** A row being written: the person may not be chosen yet. */
export type Draft = Omit<Topic, "who"> & { who?: Topic["who"] };

/** Topics as they may be kept: each with a person, no two under one id. */
export function cleanTopics(raw: readonly unknown[]): Topic[] {
  const seen = new Set<string>();
  return raw.flatMap((t): Topic[] => {
    if (!isObj(t) || !isObj(t.who) || typeof t.id !== "string" || !ID.test(t.id) || seen.has(t.id) || typeof t.who.id !== "string" || !ID.test(t.who.id)) return [];
    const topic = line(t.topic, TOPIC_MAX), note = line(t.note, NOTE_MAX);
    if (!topic) return [];
    seen.add(t.id);
    return [{ id: t.id, topic, ...(note ? { note } : {}), who: { id: t.who.id, name: line(t.who.name, 60) || "A teammate" } }];
  }).slice(0, TOPICS_MAX);
}
export function parseAsk(e: CoreEntry): AskList | null {
  if (e.id !== ASK_ID || !isObj(e.value) || e.value.v !== 1 || !Array.isArray(e.value.topics)) return null;
  const topics = cleanTopics(e.value.topics);
  return topics.length ? { topics, by: { id: e.by, name: line(e.value.byName, 60) || "A teammate" }, at: e.at, seq: e.seq, value: e.value } : null;
}
export const askValue = (topics: readonly Topic[], byName: string): Record<string, unknown> => ({ v: 1, topics: cleanTopics(topics), byName });

/** What still has to be said before the rows can be kept: the first row that is half written, in words. */
export function unfinished(rows: readonly Draft[]): { id: string; says: string } | null {
  for (const r of rows) {
    const topic = line(r.topic, TOPIC_MAX);
    if (topic && !r.who) return { id: r.id, says: `Choose who to ask about ${topic}.` };
    if (!topic && (r.who || line(r.note, NOTE_MAX))) return { id: r.id, says: r.who ? `Say what to ask ${r.who.name} about.` : "Say what this is about." };
  }
  return null;
}
/** Would saving change nothing? */
export const sameTopics = (a: readonly unknown[], b: readonly unknown[]): boolean => JSON.stringify(cleanTopics(a)) === JSON.stringify(cleanTopics(b));

const fold = (s: string): string => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const wordsOf = (s: string): string[] => fold(s).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
/** By name, as they are read. */
export const inOrder = (topics: readonly Topic[]): Topic[] => [...topics].sort((a, b) => a.topic.localeCompare(b.topic) || a.who.name.localeCompare(b.who.name));
/** Topics in which every word asked for begins a word: of the topic, of what else it covers, or of the person's name. */
export function findTopics(topics: readonly Topic[], q: string): Topic[] {
  const asked = wordsOf(q);
  return topics.filter((t) => { const has = wordsOf(`${t.topic} ${t.note ?? ""} ${t.who.name}`); return asked.every((w) => has.some((h) => h.startsWith(w))); });
}
export const topicWords = (t: Topic): string[] => [...new Set(wordsOf(`${t.topic} ${t.note ?? ""} ${t.who.name}`))];
export const topicsOf = (topics: readonly Topic[], who: string): Topic[] => topics.filter((t) => t.who.id === who);
/** "Billing", "Billing and Hiring", "Billing, Hiring and 2 more". Empty for none. */
export function aboutWords(topics: readonly Topic[]): string {
  const [a, b, ...more] = inOrder(topics).map((t) => t.topic);
  return !a ? "" : !b ? a : more.length ? `${a}, ${b} and ${more.length} more` : `${a} and ${b}`;
}
