// Labs · Stream: Echoes. A companion reads the whole stream with the Notes reads it has, so its reply often points back at
// something written before ("you planned the launch for Friday on Monday"). Stream turns those pointers into links to the real
// entries, and under the earlier entry it shows that it came up again. An echo is only ever drawn for a note that exists in the
// stream: the words on it are the note's own, never the model's account of it, so a companion cannot put words in your mouth.
// Pure: finding the echoes in a reply's text (an id in double brackets, a bare note id, or a quotation that appears word for
// word in another entry), tidying the text they are taken out of, and the backlinks each entry gets.

/** The most echoes one reply shows. */
export const MAX_ECHOES = 3;
/** The shortest quotation (letters and spaces, once tidied) that is matched against other entries. */
export const QUOTE_MIN = 24;
/** The longest excerpt of an echoed entry's text. */
export const EXCERPT_MAX = 90;

/** What an echo is matched against: an entry's id, its text and when it was written. */
export interface EchoSource {
  id: string;
  body: string;
  createdAt: number;
}

/** Where a reply points back: the earlier entry, and how it was found. */
export interface Echo {
  noteId: string;
  how: "ref" | "id" | "quote";
}

const REF = /\[\[\s*(n_[a-z0-9]{1,60})\s*\]\]/g;
const BARE_ID = /(^|[^\w/[])(n_[a-z0-9]{1,60})(?![\w/\]])/g;
const QUOTED = /["“”«»]([^"“”«»\n]{8,600})["“”«»]/g;
const BLOCKQUOTE = /^\s*>\s?(.+)$/gm;

/** Text as compared: lower case, no quotation marks, whitespace collapsed. */
const fold = (s: string) => s.toLowerCase().replace(/[“”"'‘’`*_]/g, "").replace(/\s+/g, " ").trim();

/** Each entry's text as compared, worked out once per entries map, which is never changed once built (a view draws many replies against the same notes). */
const folded = new WeakMap<ReadonlyMap<string, EchoSource>, { e: EchoSource; body: string }[]>();
function foldedOf(entries: ReadonlyMap<string, EchoSource>): { e: EchoSource; body: string }[] {
  let out = folded.get(entries);
  if (!out) {
    out = [...entries.values()].map((e) => ({ e, body: fold(e.body) }));
    folded.set(entries, out);
  }
  return out;
}

/** The pieces of a quotation worth matching: an ellipsis (… or ...) splits it, and only pieces of `QUOTE_MIN` or more count. */
function quotePieces(q: string): string[] {
  return q.split(/…|\.{3,}/).map(fold).map((s) => s.replace(/^[,;:.\s-]+|[,;:\s-]+$/g, "")).filter((s) => s.length >= QUOTE_MIN);
}

/**
 * The echoes in a reply's text, at most `max`, each note once, in the order they appear. `self` is the entry the reply is
 * under (never an echo of itself). Ids count only when the note is in `entries`; a quotation counts when it is found word for
 * word in exactly the earliest-before-`self` entry that has it (or, with none before, the earliest one).
 */
export function echoesIn(text: string, entries: ReadonlyMap<string, EchoSource>, self: string, max = MAX_ECHOES): Echo[] {
  const found: { noteId: string; how: Echo["how"]; pos: number }[] = [];
  const add = (noteId: string, how: Echo["how"], pos: number) => {
    if (noteId === self || !entries.has(noteId) || found.some((f) => f.noteId === noteId)) return;
    found.push({ noteId, how, pos });
  };
  for (const m of text.matchAll(REF)) add(m[1] ?? "", "ref", m.index ?? 0);
  for (const m of text.matchAll(BARE_ID)) add(m[2] ?? "", "id", (m.index ?? 0) + (m[1]?.length ?? 0));
  const quotes: { q: string; pos: number }[] = [];
  for (const m of text.matchAll(QUOTED)) quotes.push({ q: m[1] ?? "", pos: m.index ?? 0 });
  for (const m of text.matchAll(BLOCKQUOTE)) quotes.push({ q: m[1] ?? "", pos: m.index ?? 0 });
  if (quotes.length) {
    const selfAt = entries.get(self)?.createdAt ?? Number.POSITIVE_INFINITY;
    const others = foldedOf(entries).filter((o) => o.e.id !== self);
    for (const { q, pos } of quotes) {
      for (const piece of quotePieces(q)) {
        const has = others.filter((o) => o.body.includes(piece)).map((o) => o.e);
        if (!has.length) continue;
        const before = has.filter((e) => e.createdAt <= selfAt).sort((a, b) => b.createdAt - a.createdAt);
        const pick = before[0] ?? [...has].sort((a, b) => a.createdAt - b.createdAt)[0];
        if (pick) {
          add(pick.id, "quote", pos);
          break;
        }
      }
    }
  }
  return found.sort((a, b) => a.pos - b.pos).slice(0, max).map(({ noteId, how }) => ({ noteId, how }));
}

/**
 * A reply's text as shown: every `[[n_…]]` taken out (an id the stream does not know points nowhere, so it goes too), and a bare
 * note id taken out when the stream knows it (its echo link says the same, better). Then the spaces and stray punctuation the
 * ids leave behind are tidied.
 */
export function echoText(text: string, known: (noteId: string) => boolean): string {
  const out = text
    .replace(REF, "")
    .replace(BARE_ID, (all, lead: string, id: string) => (known(id) ? lead : all))
    .replace(/\(\s*(?:,\s*)*\)/g, "")
    .replace(/[ \t]+([.,;:!?)])/g, "$1")
    .replace(/\(\s+/g, "(")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+$/gm, "");
  return out.trim();
}

/** A short excerpt of an entry's text for an echo link: the first lines, one line, at most `EXCERPT_MAX`. */
export function excerpt(body: string, max = EXCERPT_MAX): string {
  const one = body.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/** One reply, as backlinks need it. */
export interface EchoReply {
  noteId: string;
  botId: string;
  botName: string;
  text: string;
  at: number;
}

/** Under an earlier entry: which later entry it came up under, by which companion, and when. */
export interface Backlink {
  fromNoteId: string;
  botId: string;
  botName: string;
  at: number;
}

/**
 * The backlinks of every entry: for each echo in each reply, the earlier entry gets a link to the entry the reply is under. One
 * per (earlier entry, later entry, companion), oldest first.
 */
export function backlinks(replies: readonly EchoReply[], entries: ReadonlyMap<string, EchoSource>): Map<string, Backlink[]> {
  const out = new Map<string, Backlink[]>();
  for (const r of [...replies].sort((a, b) => a.at - b.at)) {
    if (!entries.has(r.noteId)) continue;
    for (const echo of echoesIn(r.text, entries, r.noteId)) {
      const list = out.get(echo.noteId) ?? [];
      if (list.some((b) => b.fromNoteId === r.noteId && b.botId === r.botId)) continue;
      list.push({ fromNoteId: r.noteId, botId: r.botId, botName: r.botName, at: r.at });
      out.set(echo.noteId, list);
    }
  }
  return out;
}
