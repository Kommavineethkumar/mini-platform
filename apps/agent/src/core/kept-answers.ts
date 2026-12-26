// Kept answers: answers the person marked from their ⋯ menu to find again under Kept in the chat list. Only where each answer
// is and its first words are kept here; the answer itself stays in its chat. Pure, no imports.

/** Where a kept answer is, and its first words. */
export interface KeptAnswer {
  /** The chat it is in. */
  chat: string;
  /** Its item in that chat. */
  item: string;
  /** Its first words, on one line. */
  text: string;
  /** When it was kept, in epoch milliseconds. */
  at: number;
}

export const MAX_KEPT_ANSWERS = 200;
const TEXT_MAX = 160;

/** The first words of an answer on one line, cut at a word. */
export function keptWords(plain: string): string {
  const line = plain.replace(/\s+/g, " ").trim();
  if (line.length <= TEXT_MAX) return line;
  const cut = line.slice(0, TEXT_MAX);
  const at = cut.lastIndexOf(" ");
  return `${cut.slice(0, at > TEXT_MAX / 2 ? at : TEXT_MAX)}…`;
}

const same = (a: Pick<KeptAnswer, "chat" | "item">, b: Pick<KeptAnswer, "chat" | "item">) => a.chat === b.chat && a.item === b.item;

/** The kept answers as stored: anything that is not one is left out. */
export function readKeptAnswers(raw: unknown): KeptAnswer[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((k): k is KeptAnswer => typeof k === "object" && k !== null && typeof k.chat === "string" && typeof k.item === "string" && typeof k.text === "string" && typeof k.at === "number");
}

export const isKept = (list: readonly KeptAnswer[], chat: string, item: string): boolean => list.some((k) => same(k, { chat, item }));

/** The list with `k` in it, newest first. One kept already stays as it is. */
export function keepAnswer(list: readonly KeptAnswer[], k: KeptAnswer): KeptAnswer[] {
  if (list.some((x) => same(x, k))) return [...list];
  if (list.length >= MAX_KEPT_ANSWERS) throw new Error(`You can keep up to ${MAX_KEPT_ANSWERS} answers. Remove one first.`);
  return [...list, k].sort((a, b) => b.at - a.at);
}

export const dropAnswer = (list: readonly KeptAnswer[], k: Pick<KeptAnswer, "chat" | "item">): KeptAnswer[] => list.filter((x) => !same(x, k));

/** A deleted chat takes its kept answers with it. */
export const dropChatAnswers = (list: readonly KeptAnswer[], chat: string): KeptAnswer[] => list.filter((k) => k.chat !== chat);

/** The kept answers whose words, or whose chat's name, hold what was typed. */
export function findKept<T extends { text: string; title: string }>(list: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  return q ? list.filter((k) => `${k.text}\n${k.title}`.toLowerCase().includes(q)) : [...list];
}
