// Finding an emoji: by any of its words, and the ones that fit a note's title. Pure, over the list in emojiData.ts.
import { EMOJI_GROUPS } from "./emojiData";

export interface Emoji { emoji: string; name: string; words: readonly string[] }
export interface EmojiGroup { name: string; list: readonly Emoji[] }

const wordsIn = (s: string): string[] => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];

let made: EmojiGroup[] | undefined;
export function emojiGroups(): readonly EmojiGroup[] {
  made ??= EMOJI_GROUPS.map((g) => ({
    name: g.name,
    list: g.rows.split("\n").map((row) => {
      const at = row.indexOf(" "), [name = "", more = ""] = row.slice(at + 1).split("|");
      return { emoji: row.slice(0, at), name, words: [...wordsIn(name), ...more.split(" ").filter(Boolean)] };
    }),
  }));
  return made;
}

/** The emoji every word of `query` begins a word of, best first: its own name, then a whole word, then the start of one. */
export function findEmoji(query: string, most = 120): Emoji[] {
  const asked = wordsIn(query);
  if (!asked.length) {
    // An emoji that was pasted into the box is found as itself.
    const pasted = query.trim();
    return pasted ? emojiGroups().flatMap((g) => g.list.filter((e) => e.emoji.replaceAll("\ufe0f", "") === pasted.replaceAll("\ufe0f", ""))).slice(0, most) : [];
  }
  const found: { e: Emoji; score: number }[] = [], whole = asked.join(" ");
  for (const g of emojiGroups()) for (const e of g.list) {
    let score = 0;
    for (const a of asked) {
      const at = e.words.indexOf(a), start = at >= 0 ? at : e.words.findIndex((w) => w.startsWith(a));
      if (start < 0) { score = -1; break; }
      score += (at >= 0 ? 20 : 10) - Math.min(8, start);
    }
    if (score >= 0) found.push({ e, score: score + (e.name.toLowerCase() === whole ? 100 : 0) });
  }
  return found.sort((a, b) => b.score - a.score).slice(0, most).map((f) => f.e);
}

/** What notes are most often about, for the top of the picker. */
const OFTEN = "📝 📌 💡 ✅ 📅 🎯 ⭐️ 📚 🏠 💼 💰 📊 🧠 💬 🛠️ 🎓 ✈️ 🍳 🛒 🌱 🏃 🎵 🎬 📷 🎂 ❤️ 🐾".split(" ");
export function oftenUsed(): Emoji[] {
  const all = new Map(emojiGroups().flatMap((g) => g.list.map((e) => [e.emoji.replaceAll("\ufe0f", ""), e])));
  return OFTEN.flatMap((e) => all.get(e.replaceAll("\ufe0f", "")) ?? []);
}

/** Words that say nothing about what a note is. */
const PLAIN = new Set("the and for with from this that new note notes our your my are was has not all out off one two get how what when who why about into over list day week".split(" "));
/** The emoji whose words are in a note's title, a few for each word, for the top of the picker. One that is called so comes before one
 *  that only has to do with it: a garden is a house with a garden, and then a bug. */
export function forTitle(title: string, most: number): Emoji[] {
  const each = [...new Set(wordsIn(title))].filter((w) => w.length > 2 && !PLAIN.has(w)).slice(0, 8).map((w) => {
    const one = w.endsWith("s") && w.length > 4 ? w.slice(0, -1) : w;
    return emojiGroups().flatMap((g) => (g.name === "Flags" ? [] : g.list)).map((e) => { const at = e.words.findIndex((x) => x === w || x === one); return { e, at, own: at < wordsIn(e.name).length }; })
      .filter((x) => x.at >= 0).sort((a, b) => Number(b.own) - Number(a.own) || a.at - b.at).map((x) => x.e);
  });
  const out: Emoji[] = [];
  for (let i = 0; out.length < most && each.some((l) => l.length > i); i++) for (const l of each) { const e = l[i]; if (e && !out.includes(e) && out.length < most) out.push(e); }
  return out;
}
