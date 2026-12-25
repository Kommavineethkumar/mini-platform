// Whether a teammate already shared a chat about what a person is typing. It goes by the names and notes on the shared list, on this
// device: what is typed goes nowhere, and no copy is read to find out. docs/design/agent-shared-chats.md
import { wordsIn } from "../memory/text";
import type { SharedChat } from "./shared";

/** Words that say nothing of what a chat is about. In other languages the ones a team's chats have in common are found by counting. */
const PLAIN = new Set(("about after again all also and any are ask been before between both but can check could did does done explain find fix for from get give had has have help her here him his how "
  + "into its just know let like list look make may more most much need new not now off one our out over please put say see she should show some take tell than that the their them then there these they "
  + "this those too use using want was way were what when where which while who why will with work would write yes you your").split(" "));
/** From this many shared chats on, a word that a third of them hold says nothing either. */
const COUNTED = 6;
/** So many words must be the same, and so much of the chat's own name. */
const SAME = 2, OF_NAME = 0.6;

/** "invoices" and "invoice", "running" and "run" are one word here. */
const root = (word: string): string => {
  const short = word.replace(/(?:ies|ing|ed|es|s|e|y)$/, "");
  return short.length < 3 ? word : short.replace(/([bdfgklmnprt])\1$/, "$1");
};
/** What the words are about, each once. */
export const topicOf = (text: string): Set<string> => new Set(wordsIn(text.normalize("NFKC").toLocaleLowerCase().replace(/['’]s\b|['’]/g, ""))
  .filter((w) => (w.length > 2 || /\p{N}/u.test(w)) && !PLAIN.has(w)).map(root));

/** Long enough to look at. A command is not a question. */
export const worthLooking = (text: string): boolean => !/^\s*[/!]/.test(text) && topicOf(text.slice(0, 2000)).size >= SAME;

/** The teammate's shared chat that is most plainly about the same thing. Undefined when none is: a wrong hint is worse than no hint. */
export function askedBefore(text: string, chats: readonly SharedChat[], me: string | undefined): SharedChat | undefined {
  if (!worthLooking(text)) return undefined;
  const typed = topicOf(text.slice(0, 2000)), named = chats.map((chat) => ({ chat, name: topicOf(chat.title), note: topicOf(chat.note ?? "") }));
  const held = new Map<string, number>();
  for (const { name } of named) for (const w of name) held.set(w, (held.get(w) ?? 0) + 1);
  const telling = (w: string) => chats.length < COUNTED || (held.get(w) ?? 0) * 3 <= chats.length;
  let best: { chat: SharedChat; score: number } | undefined;
  for (const { chat, name, note } of named) {
    if (chat.by.id === me) continue;
    const own = [...name].filter(telling), same = own.filter((w) => typed.has(w));
    if (same.length < SAME || same.length < own.length * OF_NAME) continue;
    const score = same.length * 10 + [...note].filter((w) => typed.has(w) && !name.has(w)).length;
    if (!best || score > best.score || (score === best.score && chat.updatedAt > best.chat.updatedAt)) best = { chat, score };
  }
  return best?.chat;
}
