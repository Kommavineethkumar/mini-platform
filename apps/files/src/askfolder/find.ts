// Ask this folder (Labs): the passages of a folder that bear on a question, best first. Pure. Every word is weighed by how rare it
// is in the folder (the usual BM25), so a name counts for more than a word that is everywhere.
import { hintsOf, match, readQuestion, tokens, fold, type Query, type Term } from "./words";
import { plainText, type Shape, type Unit } from "./split";

export interface Doc { path: string; name: string; shape: Shape; lines: number; mtime: number; units: Unit[]; /** Each unit's text, headings and name, folded. */ folded: string[] }

/** A run of an excerpt; `hit` runs are the words of the question. */
export interface Bit { text: string; hit: boolean }
export interface Passage {
  id: string;
  path: string;
  name: string;
  shape: Shape;
  from: number;
  to: number;
  /** Lines in the whole file. */
  lines: number;
  head?: string;
  /** Exactly what would go to the Agent. */
  text: string;
  probe: string[];
  /** Of a table: how many of its rows are here. */
  rows?: { shown: number; all: number };
  bits: Bit[];
}
export interface Finding {
  passages: Passage[];
  /** Words of the question that no file here has, as the person wrote them. */
  missing: string[];
  /** The question holds no word to look for. */
  empty: boolean;
}

export const FIND = { passages: 8, perFile: 2, rows: 6, few: 4, chars: 7000, excerpt: 210 };
const K = 1.2, B = 0.6;

export const makeDoc = (path: string, mtime: number, made: { shape: Shape; units: Unit[]; lines: number }): Doc => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return { path, name, mtime, ...made, folded: made.units.map((u) => fold(`${u.text}\n${u.trail ?? ""}`)) };
};

interface Hit { doc: Doc; unit: Unit; at: number; score: number; share: number }

/** How often each term is said: in the text itself, and in what stands over it (its headings, or a table's column names). */
function weigh(query: Query, unit: Unit, table: boolean): { said: number[]; above: number[] } {
  const count = (from: string, worth: number) => {
    const counts = query.terms.map(() => 0);
    if (from) for (const t of tokens(from)) query.terms.forEach((term, i) => { const m = match(term, t, query); if (m) counts[i] = (counts[i] ?? 0) + m * worth; });
    return counts;
  };
  // Every row of a table is under the same names, so they say little about one row.
  return { said: count(table ? unit.probe?.join(" ") ?? unit.text : unit.text, 1), above: count(unit.trail ?? "", table ? 0.25 : 1.5) };
}

export function find(docs: readonly Doc[], question: string, before?: { question: string; passages: readonly string[] }): Finding {
  const query = readQuestion(question, before?.question);
  if (!query.terms.length) return { passages: [], missing: [], empty: true };
  const hints = query.terms.map(hintsOf);
  const seen = query.terms.map(() => 0), met = query.terms.map(() => false);
  const raw: { doc: Doc; unit: Unit; at: number; counts: number[]; own: boolean }[] = [];
  let units = 0, size = 0;
  for (const doc of docs) {
    const name = tokens(doc.path.replace(/[_\-./]+/g, " "));
    const named = query.terms.map((term) => name.some((t) => match(term, t, query) >= 0.7) ? 0.8 : 0);
    named.forEach((n, i) => { if (n) met[i] = true; });
    doc.units.forEach((unit, at) => {
      units++; size += unit.text.length;
      const folded = doc.folded[at] ?? "";
      const possible = named.some((n) => n > 0) || hints.some((of) => of.some((hint) => folded.includes(hint)));
      if (!possible) return;
      const { said, above } = weigh(query, unit, doc.shape === "table");
      const own = said.some((n) => n > 0) || above.some((n) => n > 0);
      // A file that is only named after it is worth one look, at its start.
      if (!own && at > 0) return;
      const counts = said.map((n, i) => n + (above[i] ?? 0) + (named[i] ?? 0));
      if (counts.every((n) => !n)) return;
      counts.forEach((n, i) => { if (n) { seen[i] = (seen[i] ?? 0) + 1; met[i] = true; } });
      raw.push({ doc, unit, at, counts, own });
    });
  }
  const owned = new Set(raw.filter((r) => r.own).map((r) => r.doc));
  const missing = query.terms.filter((term, i) => term.weight === 1 && !met[i]).map((term) => term.said);
  if (!raw.length) return { passages: [], missing, empty: false };
  const average = size / units;
  const rare = query.terms.map((term, i) => term.weight * Math.log(1 + (units - (seen[i] ?? 0) + 0.5) / ((seen[i] ?? 0) + 0.5)));
  const all = rare.reduce((sum, r, i) => sum + (seen[i] ? r : 0), 0);
  const kept = new Set(before?.passages ?? []);
  const hits: Hit[] = raw.filter((r) => r.own || !owned.has(r.doc)).map(({ doc, unit, at, counts }) => {
    let score = 0, has = 0;
    counts.forEach((n, i) => {
      if (!n) return;
      score += (rare[i] ?? 0) * (n * (K + 1)) / (n + K * (1 - B + B * unit.text.length / average));
      has += rare[i] ?? 0;
    });
    const share = all ? has / all : 1;
    score *= 0.35 + 0.65 * share;
    if (query.wants.date && /\d{4}|\d{1,2}[/:]\d{1,2}|\d{1,2}(st|nd|rd|th)?\s\p{L}{3}/u.test(unit.text)) score *= 1.15;
    if (query.wants.amount && /\d/.test(unit.text)) score *= 1.15;
    // What the last answer stood on is most likely what a follow-up is about.
    if (query.leans && kept.has(doc.path)) score *= 1.4;
    return { doc, unit, at, score, share };
  });
  hits.sort((a, b) => b.score - a.score || (a.doc.path < b.doc.path ? -1 : a.doc.path > b.doc.path ? 1 : a.at - b.at));
  return { passages: choose(hits, query), missing, empty: false };
}

function choose(hits: readonly Hit[], query: Query): Passage[] {
  const top = hits[0];
  if (!top) return [];
  // Close to the best one. When only a few are, some weaker ones come along: a person sees at a glance that they do not fit.
  const near = hits.filter((h) => h.score >= top.score * 0.22 && h.share >= Math.min(0.3, top.share));
  const worth = near.length >= FIND.few ? near : [...near, ...hits.filter((h) => !near.includes(h) && h.score >= top.score * 0.08)].slice(0, FIND.few);
  const files = new Set(worth.map((h) => h.doc.path)).size;
  const perFile = files <= 2 ? FIND.perFile + 1 : FIND.perFile;
  const out: Passage[] = [], used = new Map<string, number>(), texts = new Set<string>();
  let chars = 0;
  for (const hit of worth) {
    if (out.length >= FIND.passages) break;
    const { doc, unit } = hit, n = used.get(doc.path) ?? 0;
    const table = doc.shape === "table";
    if (table ? n > 0 : n >= perFile) continue;
    // A table is one passage: its best rows, in the order they stand in the file.
    const rows = table ? hits.filter((h) => h.doc === doc && h.score >= hit.score * 0.6).slice(0, FIND.rows).sort((a, b) => a.at - b.at).map((h) => h.unit) : [unit];
    const text = rows.map((r) => r.text).join("\n"), same = fold(text).replace(/\s+/g, " ");
    // The same words kept in two files say nothing more the second time.
    if (texts.has(same) || (out.length && chars + text.length > FIND.chars)) continue;
    texts.add(same); chars += text.length; used.set(doc.path, n + 1);
    const first = rows[0] ?? unit, last = rows[rows.length - 1] ?? unit;
    out.push({
      id: `${doc.path}\n${first.from}:${hit.at}`, path: doc.path, name: doc.name, shape: doc.shape, from: first.from, to: last.to, lines: doc.lines, text,
      ...(unit.head && !table ? { head: unit.head } : {}), ...(table ? { rows: { shown: rows.length, all: doc.units.length } } : {}),
      probe: rows.flatMap((r) => r.probe ?? r.text.split("\n")), bits: excerpt(table ? rows.map((r) => r.text.replace(/\s+/g, " ")).join("\n") : plainText(text), query),
    });
  }
  return out;
}

/** The part of a passage where most of the question is, with its words marked. */
export function excerpt(text: string, query: Query, room = FIND.excerpt): Bit[] {
  const hits = tokens(text).flatMap((t) => {
    let best: { term: Term; m: number } | undefined;
    for (const term of query.terms) { const m = match(term, t, query); if (m > (best?.m ?? 0)) best = { term, m }; }
    return best && (best.term.weight === 1 || query.leans) ? [{ at: t.at, end: t.end, key: best.term.key, worth: best.m * best.term.weight }] : [];
  });
  let from = 0;
  if (text.length > room) {
    let most = -1;
    hits.forEach((h, i) => {
      const inside = hits.slice(i).filter((x) => x.end <= h.at + room - 30), keys = new Map(inside.map((x) => [x.key, x.worth]));
      const worth = [...keys.values()].reduce((a, b) => a + b, 0) + inside.length * 0.01;
      if (worth > most) { most = worth; from = h.at; }
    });
    // Begin at the start of the sentence when it is near, else a few words before the first mark.
    const lead = text.slice(Math.max(0, from - 90), from), stop = Math.max(lead.lastIndexOf(". "), lead.lastIndexOf(" · "));
    from = from <= 90 ? 0 : stop >= 0 ? from - lead.length + stop + (lead[stop] === "." ? 2 : 3) : Math.max(0, text.indexOf(" ", from - 30) + 1);
    from = Math.min(from, hits.length ? Math.max(0, text.length - 40) : 0);
  }
  let to = Math.min(text.length, from + room);
  if (to < text.length) to = Math.max(from + room / 2, text.lastIndexOf(" ", to));
  const out: Bit[] = [];
  const push = (part: string, hit: boolean) => { if (!part) return; const last = out[out.length - 1]; if (last && last.hit === hit) last.text += part; else out.push({ text: part, hit }); };
  const flow = (part: string) => part.replace(/ · /g, "\u00a0· ");
  if (from > 0) push("… ", false);
  let at = from;
  for (const h of hits) {
    if (h.at < at || h.end > to) continue;
    push(flow(text.slice(at, h.at)), false); push(text.slice(h.at, h.end), true);
    at = h.end;
  }
  push(flow(text.slice(at, to)), false);
  if (to < text.length) push(" …", false);
  return out;
}

const ASKS = /^(what|who|how|when|where|why|which)\s+(is|are|was|were|do|does|did|can|will|has|have|to|much|many|goes|comes|pays|brings)\b/i;
/** A heading that reads well after "about": "Ending the lease", "Rent and deposit", "Repairs". */
const TOPIC = /^\p{L}+ing\b|\sand\s|\p{L}{3}s$/u;
const DULL = /^(notes|contents|references|links|details|others|to|week|day|step|part|chapter)\b/i;
/** Up to three questions this folder can surely say something about: headings of the files changed last, one of each. */
export function starters(docs: readonly Doc[], most = 3): string[] {
  const out: string[] = [];
  for (const doc of [...docs].filter((d) => d.shape === "text").sort((a, b) => b.mtime - a.mtime || (a.path < b.path ? -1 : 1))) {
    for (const head of new Set(doc.units.map((u) => u.head ?? ""))) {
      if (head.length < 6 || head.length > 34 || /[?:!"“”<>{}[\]&/]|\d/.test(head)) continue;
      const topic = !/^(what|who|how|when|where|why|which)\b/i.test(head) && TOPIC.test(head) && !DULL.test(head);
      if (!topic && !ASKS.test(head)) continue;
      const said = topic ? `What does it say about ${/\s\p{Lu}/u.test(head) ? head : (head[0] ?? "").toLowerCase() + head.slice(1)}?` : `${head}?`;
      if (out.includes(said)) continue;
      out.push(said);
      break;
    }
    if (out.length >= most) break;
  }
  return out;
}
