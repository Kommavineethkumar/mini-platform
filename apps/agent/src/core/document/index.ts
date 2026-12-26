// A document from facts in several apps, as a note (docs/design/agent-documents.md): written once, and read again later. The
// chat's own loop and the worker (an agent outside, Notes' own button) both go through here, each with its own way to read an
// app and to save the note. No model takes part in anything below: values are copied or worked out by ./work.ts.
import { DOCUMENT_REFRESH } from "./names";
import { figuresIn, sameFigure, worthChecking } from "../figures";
import type { ActionInfo, KvStore } from "../types";
import { documentAsk, type DocumentAsk, type Fact, type FactRead, MOST_READS, readKey, SLOT } from "./ask";
import { type Places, placesOf, type Where } from "./places";
import { readText } from "./show";
import { again, type Again, type AppName, fill, type Tell, type Written } from "./text";
import { type Answers, readsOf, type Trouble, workOut, type Worked } from "./work";

export const NOTE_CREATE = "notes.create.v1", NOTE_APPEND = "notes.append.v1", NOTE_UPDATE = "notes.update.v1", NOTE_GET = "notes.get.v1";

export * from "./names";
export type { Again } from "./text";

/** What the Agent keeps of a document, by its note: how each fact is read, and how it was last written. Never in the note. */
export interface DocumentRecord {
  v: 1;
  note: string;
  title: string;
  at: number;
  tz: number;
  facts: Fact[];
  written: Record<string, Written>;
  /** The person was in the chat and asked for it: their own press later is theirs to read the same again. */
  asked?: true;
}
const keyOf = (note: string) => `document.v1:${note}`, INDEX = "document.v1", MOST_DOCUMENTS = 200;
const NOTE_ID = /^[A-Za-z0-9_-]{1,100}$/;

export async function readRecord(store: KvStore, note: unknown): Promise<DocumentRecord | undefined> {
  if (typeof note !== "string" || !NOTE_ID.test(note)) return undefined;
  const r = await store.get<DocumentRecord>(keyOf(note));
  return r?.v === 1 && Array.isArray(r.facts) ? r : undefined;
}

export async function saveRecord(store: KvStore, record: DocumentRecord): Promise<void> {
  if (!NOTE_ID.test(record.note)) return;
  await store.set(keyOf(record.note), record);
  const all = await store.get<string[]>(INDEX), had = Array.isArray(all) ? all : [];
  if (had.at(-1) === record.note) return;
  const list = [...had.filter((id) => id !== record.note), record.note];
  // The ones nobody wrote or updated for longest are let go of; their notes stay as they are.
  for (const id of list.splice(0, Math.max(0, list.length - MOST_DOCUMENTS))) await store.delete?.(keyOf(id));
  await store.set(INDEX, list);
}

export interface Reader {
  /** The actions there are for this caller. */
  actions: readonly ActionInfo[];
  read(action: ActionInfo, input: Record<string, unknown>): Promise<{ output: unknown } | { why: string }>;
  now: number;
  tz: number;
  /** The workspace or project it works in, for a link to something a team shares. */
  where?: Where;
}

/** Only an action that changes nothing can be a source, and never the Agent's own: what it said once is no fact. */
function sourceAction(actions: readonly ActionInfo[], read: FactRead): ActionInfo | { why: string } {
  const a = actions.find((x) => x.id === read.action);
  if (!a) return { why: `there is no action ${read.action} here. Use the exact id of one that reads.` };
  if (a.sideEffect !== "none") return { why: `${a.id} changes something, so it can't be a source. Use an action that only reads.` };
  if (a.appId === "dev.mini.agent") return { why: `${a.id} is the Agent's own, so it can't be a source.` };
  return a;
}

async function answersFor(facts: readonly Fact[], r: Reader): Promise<Answers> {
  const out = new Map<string, { output: unknown } | { why: string }>();
  for (const read of readsOf(facts).slice(0, MOST_READS)) {
    const a = sourceAction(r.actions, read);
    out.set(readKey(read), "why" in a ? a : await r.read(a, read.input));
  }
  return out;
}

const tellOf = (r: Reader, places: Places): Tell => ({
  places,
  read: readText(r.now, r.tz),
  app: (id): AppName => { const a = r.actions.find((x) => x.id === id); return { id: a?.appId ?? id.split(".")[0] ?? "", name: a?.appName || (id.split(".")[0] ?? "") }; },
});

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
/** "24 December", "Dec 24th": a day is a figure too, though the number alone is small. */
const DAY = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}(?![a-z])|\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])`, "gi");
/** Figures the words hold that are neither a fact nor in what the person wrote: the model typed them, so nobody can check them. */
export function typedFigures(words: string, said: string): string[] {
  const typed: string[] = [], known = figuresIn(said);
  const text = words.replace(SLOT, " ").replace(/^\s*\d{1,3}[.)]\s/gm, " ").replace(DAY, (all, a?: string, b?: string) => {
    if (!new RegExp(`(^|\\D)0?${Number(a ?? b)}(\\D|$)`).test(said)) typed.push(all.trim().replace(/\.$/, ""));
    return " ";
  });
  for (const f of figuresIn(text)) if (worthChecking(f) && !known.some((k) => sameFigure(f, k) || sameFigure(k, f))) typed.push(f.text);
  return [...new Set(typed)];
}

/** A document ready to be saved, or what has to be mended first. Nothing is written when anything is wrong. */
export interface Prepared {
  ask: DocumentAsk;
  /** The one call that saves it. */
  save: { action: typeof NOTE_CREATE | typeof NOTE_APPEND; input: Record<string, unknown> };
  worked: Map<string, Worked>;
  /** What to keep once the note has an id. */
  record(note: string): DocumentRecord;
}

const mend = (what: string, lines: string): { error: string } => ({ error: `Nothing was written. ${what}\n${lines}` });

export async function prepareDocument(input: unknown, r: Reader, o: { said: string; before?: DocumentRecord; asked?: boolean }): Promise<Prepared | { error: string }> {
  const ask = documentAsk(input);
  if ("error" in ask) return mend("Mend this and call it again:", ask.error);
  const clash = o.before && ask.facts.find((f) => o.before?.facts.some((g) => g.name === f.name));
  if (clash) return mend("Mend this and call it again:", `- ${clash.name}: that document already has a fact with this name. Give it another one.`);
  const typed = typedFigures(`${ask.title}\n${ask.text}`, o.said);
  if (typed.length) return mend("These figures are typed into the text, so nobody could see where they come from:", `- ${typed.slice(0, 12).join(", ")}\nMake each one a fact ({{name}}), or leave it out. Figures the person wrote themselves may stay.`);
  const { worked, troubles } = workOut(ask.facts, await answersFor(ask.facts, r), { tz: r.tz, strict: true });
  if (troubles.length) return mend("These facts could not be had:", troubles.map((t) => `- ${t.name}: ${t.why}`).join("\n"));
  // The title is put above the text, so a text that starts with it again loses that line.
  const first = /^\s*#{1,2}[ \t]+(.+?)[ \t]*(?:\r?\n)+/.exec(ask.text), text = !ask.id && first?.[1] === ask.title ? ask.text.slice(first[0].length) : ask.text;
  const { body, sources, written } = fill(text, ask.facts, worked, tellOf(r, await placesOf(worked, r.actions, r.read, r.where)));
  const end = sources.length ? `\n\n${sources.join("\n")}` : "";
  const save: Prepared["save"] = ask.id
    ? { action: NOTE_APPEND, input: { id: ask.id, text: `${body}${end}`, ...(ask.heading ? { heading: ask.heading } : {}) } }
    : { action: NOTE_CREATE, input: { text: `# ${ask.title}\n\n${body}${end}` } };
  return {
    ask, save, worked,
    record: (note) => ({
      v: 1, note, title: ask.title || o.before?.title || "", at: r.now, tz: r.tz,
      facts: [...(o.before?.facts ?? []), ...ask.facts], written: { ...o.before?.written, ...Object.fromEntries(written) }, ...(o.asked ? { asked: true as const } : {}),
    }),
  };
}

/** A document's text with its facts read again. Nothing is saved here. */
export async function refreshed(record: DocumentRecord, text: string, r: Reader): Promise<{ next: Again; record: DocumentRecord; troubles: Trouble[] }> {
  // A fact the person took out of the text is not read again.
  const there = new Set(record.facts.filter((f) => text.includes(`[^${f.name}]`)).map((f) => f.name)), need = new Set(there);
  for (const f of [...record.facts].reverse()) if (need.has(f.name) && f.kind === "of") for (const n of f.of) need.add(n);
  const facts = record.facts.filter((f) => need.has(f.name));
  const { worked, troubles } = workOut(facts, await answersFor(facts, r), { tz: r.tz });
  const next = again(text, record.facts, new Map(Object.entries(record.written)), worked, tellOf(r, await placesOf(worked, r.actions, r.read, r.where)));
  const left = new Set(next.written.keys());
  return {
    next, troubles: troubles.filter((t) => there.has(t.name)),
    record: { ...record, at: r.now, tz: r.tz, facts: record.facts.filter((f) => left.has(f.name) || facts.includes(f)), written: Object.fromEntries(next.written) },
  };
}

const shortly = (s: string, most = 80) => (s.length > most ? `${s.slice(0, most - 1)}…` : s);

/** What the model hears after a write: the values as they stand in the note, so that its answer says the same. */
export function writtenWords(note: string, p: Prepared): string {
  const lines = p.ask.facts.map((f) => { const w = p.worked.get(f.name); return `- ${f.name}: ${w?.block ? `${w.block.kind}, ${w.how}` : shortly(w?.text ?? "")} (${shortly(w?.how ?? "", 120)})`; });
  return `Saved as a note (id ${note})${p.ask.title ? `: “${p.ask.title}”` : ""}. Every fact has its source under the text. To read them all again later, use ${DOCUMENT_REFRESH} with this id. The facts as they stand there:\n${lines.join("\n")}`;
}

export interface FactsAnswer { changed: Again["changed"]; kept: string[]; troubles: Trouble[]; facts: number }
export function refreshedWords(a: FactsAnswer): string {
  const { changed, kept, troubles, facts } = a;
  return [
    changed.length ? `${changed.length} of ${facts} facts changed:\n${changed.map((c) => `- ${c.name}: ${shortly(c.from)} is now ${shortly(c.to)}`).join("\n")}` : `All ${facts} facts were read again and none changed.`,
    kept.length ? `Left as the person wrote them: ${kept.join(", ")}.` : "",
    troubles.length ? `Could not be read, so they stand as they were:\n${troubles.map((t) => `- ${t.name}: ${shortly(t.why, 200)}`).join("\n")}` : "",
    "The person's own words were not touched.",
  ].filter(Boolean).join("\n");
}
