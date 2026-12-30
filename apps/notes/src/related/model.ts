// "Notes that belong together" (labs): which other notes share unusual words or tags with the open one, and what they share.
// A wrong suggestion is worse than none, so it takes several shared words that few other notes hold, and at least one of
// them must be what a note is about (in its title, a name, or said more than once in both). No view, no imports.

/** `strong`: what the note is about, or a name in it. `about`: the first of these. */
export interface Word { shown: string; strong: boolean; about: boolean }
/** What is kept of a note: its words with how they are shown, and which of them carry it. */
export interface Digest {
  title: string;
  words: ReadonlyMap<string, Word>;
  tags: readonly string[];
  /** The titles it links to, lower-cased. */
  links: ReadonlySet<string>;
}
export interface Known { id: string; updatedAt: number; digest: Digest }
export interface Related { id: string; title: string; why: string }

/** Read of each note, at most: a very long one says what it is about before this. */
const READ = 20_000;
export const MOST = 3;

// Words that say nothing about what a note is about: English's small words, and what notes and plans are made of.
const COMMON = new Set(`about above across actually after again against almost along already also although always among another anyone anything around away back
because been before began begin being below best better between both bring brought call came cannot come comes coming could date days didn does doesn doing done down
during each early either else email end enough even evening every everyone everything exactly example extra feel feels first five follow following found four from full gave
general getting give given gives goes going gone good great half hand happen hard have haven having hear help helped helps here high hold home hour hours however idea ideas
important including inside instead into item items itself just keep kept kind knew know known knows large last late later least leave left less like line list little live long longer
look looked looking looks lots made main make makes making many matter maybe mean means might mind minute minutes month months more morning most move much must name names
near nearly need needed needs never next nice night nobody none note notes nothing number often once ones only open order other others otherwise ourselves over
page part people perhaps place plan plans please point possible probably problem question questions quick quickly quite rather read ready real really reason right said same
saying says second seem seems seen send sent several shall should show shows side simple since small some someone something sometimes soon start started starts still stop such
sure take taken takes taking talk tell than thank thanks that their them themselves then there these they thing things think this those though thought three through time times
title today together told tomorrow tonight took toward towards tried true trying turn under until update upon used useful user uses using usually very wait want wanted wants
week weekend weekly weeks well went were what whatever when where whether which while whole whom whose will with within without word words work worked working works would write
writing written wrote year years yesterday yours yourself your
monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december
action actions agenda attendees check checklist decision decisions draft follow-up journal meeting meetings minutes owner summary task tasks text todo to-do topic status
https http html source sources passage passages`.split(/\s+/));

const WORD = /\p{L}[\p{L}\p{M}\p{N}]*(?:[-'’]\p{L}[\p{L}\p{M}\p{N}]*)*/gu;

/** One word for "supplier", "Suppliers" and "supplier's". */
export function rootOf(word: string): string {
  const w = word.normalize("NFC").toLowerCase().replace(/['’]s?$/, "").replace(/['’]/g, "'");
  if (w.length > 5 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  return w.length > 4 && w.endsWith("s") && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w;
}

/** The note without what is not its words: code, addresses, link and to-do marks, tags. */
const plain = (text: string): string => text.slice(0, READ)
  .replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\s*\1[^\n]*$|(?![\s\S]))/gm, "\n")
  .replace(/`[^`\n]*`/g, " ")
  // Of the line that says where a passage is from, what it is called: not its folder, its file or the app it came through.
  .replace(/^(?:>\s*)?— Source: ([^\n]*)$/gm, (_, said: string) => said.split(" · ").filter((part, i) => i === 0 && !/\.\w{2,5}(?:, |$)/.test(part)).join(""))
  .replace(/!?\[([^\]\n]*)\]\((?:<[^>\n]*>|[^)\n]*)\)/g, "$1")
  .replace(/\[\[[^\]\n]*\]\]/g, " . ")
  .replace(/\b(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/gi, " ")
  .replace(/(^|\s)#\p{L}[\p{L}\p{M}\p{N}_/-]*/gu, "$1 ");

export function digestOf(note: { title: string; text: string; tags: readonly string[]; links: readonly string[] }): Digest {
  const found = new Map<string, { shown: string; count: number; name: boolean; low: boolean; title: boolean }>();
  const text = plain(note.text);
  const start = Math.max(0, text.search(/\S/)), eol = text.indexOf("\n", start), titleEnd = eol < 0 ? text.length : eol;
  WORD.lastIndex = 0;
  for (let m = WORD.exec(text); m; m = WORD.exec(text)) {
    const word = m[0], root = rootOf(word);
    if (root.length < 4 || COMMON.has(root) || COMMON.has(word.toLowerCase())) continue;
    const first = word.charAt(0), capital = first !== first.toLowerCase();
    // A capital says "a name" only where the sentence did not ask for one.
    const before = text.slice(Math.max(0, m.index - 3), m.index), inside = /[\p{L}\p{N},;)] $/u.test(before);
    const at = found.get(root) ?? { shown: word, count: 0, name: false, low: false, title: false };
    at.count++;
    if (m.index < titleEnd) at.title = true;
    else if (capital && inside) at.name = true;
    if (!capital && !at.low) { at.low = true; at.shown = word; }
    found.set(root, at);
  }
  return {
    title: note.title,
    words: new Map([...found].map(([root, w]) => {
      const about = w.title || w.count > 1;
      return [root, { shown: w.shown.replace(/['’]s$/, ""), strong: about || (w.name && !w.low), about }];
    })),
    tags: note.tags, links: new Set(note.links.map((l) => l.trim().toLowerCase())),
  };
}

const sameTitle = (a: string) => a.trim().toLowerCase();

/** "Both mention: supplier, Lisbon", "Both tagged #launch", or the two in one line. */
export function whyWords(words: readonly string[], tags: readonly string[]): string {
  const said = words.slice(0, 3).join(", "), tagged = tags.slice(0, 2).map((t) => `#${t}`).join(" ");
  if (!tagged) return `Both mention: ${said}`;
  return said ? `Both tagged ${tagged} and mention: ${said}` : `Both tagged ${tagged}`;
}

/** Up to three notes that clearly belong with the open one, best first; none when nothing is clear. */
export function relatedTo(id: string, digest: Digest, notes: readonly Known[]): Related[] {
  if (digest.title === "Untitled" || !digest.title.trim()) return [];
  const others = notes.filter((n) => n.id !== id), count = others.length + 1;
  // Unusual: in this note and few others. `rare` is what one such word counts for, the fewer the more; `bar`, what it takes
  // of each word on average, so a name that is in every fourth note (a teammate's) needs more beside it.
  const few = Math.max(2, Math.min(12, Math.ceil(count / 4)));
  const rare = (n: number) => Math.log(1 + count / n), bar = rare(Math.max(3, count * 0.15)) - 1e-9;
  const held = new Map<string, number>(), tagged = new Map<string, number>(), titles = new Map<string, number>();
  for (const { digest: d } of others) {
    titles.set(sameTitle(d.title), (titles.get(sameTitle(d.title)) ?? 0) + 1);
    for (const w of digest.words.keys()) if (d.words.has(w)) held.set(w, (held.get(w) ?? 1) + 1);
    for (const t of digest.tags) if (d.tags.includes(t)) tagged.set(t, (tagged.get(t) ?? 1) + 1);
  }
  const here = sameTitle(digest.title);
  const found: (Related & { score: number; updatedAt: number })[] = [];
  for (const { id: other, updatedAt, digest: d } of others) {
    const title = sameTitle(d.title);
    // Linked already, either way; or a title that a link could not say, or would say of two notes.
    if (title === "untitled" || title === here || (titles.get(title) ?? 0) > 1 || /[[\]|\n]/.test(d.title) || digest.links.has(title) || d.links.has(here)) continue;
    const words: { shown: string; score: number }[] = [];
    let strong = 0, all = 0, about = false;
    for (const [w, mine] of digest.words) {
      const theirs = d.words.get(w), n = held.get(w) ?? 0;
      if (!theirs || n > few) continue;
      const worth = rare(n), both = mine.strong && theirs.strong;
      all += worth;
      if (both) strong += worth;
      about ||= mine.about || theirs.about;
      words.push({ shown: mine.shown, score: worth * (both ? 2 : 1) });
    }
    const tags = digest.tags.filter((t) => d.tags.includes(t) && (tagged.get(t) ?? 0) <= few);
    // Two long notes share more words by chance than two short ones.
    const chance = Math.floor(Math.min(digest.words.size, d.words.size) / 80);
    // Two notes that only name the same people are not about the same thing.
    const clear = tags.length > 1 || (tags.length === 1 && all >= (1 + chance) * bar) || (about && strong >= (2 + chance) * bar) || (about && strong >= (1 + chance) * bar && all >= (3 + chance * 2) * bar);
    if (!clear) continue;
    words.sort((a, b) => b.score - a.score);
    const score = words.reduce((sum, w) => sum + w.score, 0) + tags.length * 4;
    found.push({ id: other, title: d.title, why: whyWords(words.map((w) => w.shown), tags), score, updatedAt });
  }
  found.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
  const best = found[0]?.score ?? 0;
  return found.filter((f) => f.score >= best / 3).slice(0, MOST).map(({ id: other, title, why }) => ({ id: other, title, why }));
}

/** `[[title]]` at the end of the note: beside the links already on its last line, else on a line of its own. */
export function linkAtEnd(text: string, title: string): { from: number; to: number; insert: string; selFrom: number; selTo: number } {
  const end = text.trimEnd().length, last = text.slice(text.lastIndexOf("\n", Math.max(0, end - 1)) + 1, end);
  const gap = !end ? "" : /^(?:\[\[[^\]\n]+\]\]\s*)+$/.test(last) ? " " : "\n\n";
  const insert = `${gap}[[${title}]]`;
  return { from: end, to: text.length, insert, selFrom: end + insert.length, selTo: end + insert.length };
}
