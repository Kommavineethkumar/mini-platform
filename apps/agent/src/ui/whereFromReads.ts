// What a run read, gathered from what is stored with it, for "Where does this come from?" (core/whereFrom.ts looks through it).
// A step keeps a long result's start only, and the whole text in the store (`outputRef`, up to 256 KB); a message's attachments
// are in the chat's history. So this takes each from where it is whole, and says when only a part, or nothing, was kept. Only
// results that came back from somewhere count: what the run wrote itself (a note it made, a file it saved) would find the
// answer in the answer. Nothing is opened, fetched or asked for again.
import { parseSource, sourceKey, sourceLabel, type SourceRef } from "@mini/sdk";
import { runWasPrivate } from "../core/run-card";
import type { Conversation, KvStore, Run, Step } from "../core/types";
import type { ReadText } from "../core/whereFrom";
import { linesOf, linesOfText } from "./agents/trace";
import { readName } from "./agents/story";
import { stepFamily } from "./run/model";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : undefined);
const str = (v: unknown): string => (typeof v === "string" && v.trim() ? v : "");
const rows = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(rec).filter((r): r is Rec => !!r) : []);

const NOT_READING: ReadonlySet<string> = new Set(["edit", "page", "escalate", "subagent", "question", "plan", "review"]);

/** A step whose result is something the run got back from a page, a file, a note or a program. */
export function isReadStep(s: Step): boolean {
  return s.kind === "tool" && s.status === "ok" && !s.error && !s.virtual && !s.simulated && !s.blocked && !s.unsettled && !s.customs && !s.diff &&
    !/^agent\./.test(s.action ?? "") && !NOT_READING.has(stepFamily(s)) && (!s.risk || s.risk === "read" || stepFamily(s) === "command") &&
    s.output !== undefined && s.output !== null;
}

/** The runs a run started, whose reads its answer rests on too. */
const helpersOf = (run: Pick<Run, "steps">): string[] => run.steps.flatMap((s) => [s.subRunId, ...(s.children ?? []).map((c) => c.subRunId)]).filter((id): id is string => !!id);

/** Whether there may be something to look through: a finished answer whose run, helpers or message brought text with it. */
export const hasReads = (run: Run): boolean => run.steps.some(isReadStep) || helpersOf(run).length > 0 || run.sources.some((s) => s.attached || s.how === "read");

// ---------------------------------------------------------------- one result

/** A record from the first part of its JSON: open words, lists and records are closed where it stops. Undefined when that does not read. */
export function parseCut(json: string): unknown {
  const open: string[] = [];
  let inText = false, last = 0, closers = "";
  for (let i = 0; i < json.length; i++) {
    const ch = json[i];
    if (inText) { if (ch === "\\") i++; else if (ch === '"') inText = false; continue; }
    if (ch === '"') inText = true;
    else if (ch === "{") open.push("}");
    else if (ch === "[") open.push("]");
    else if (ch === "}" || ch === "]") open.pop();
    else if (ch === ",") { last = i; closers = [...open].reverse().join(""); }
  }
  const end = [...open].reverse().join("");
  const tries = [inText ? `${json.replace(/\\(?:u[\da-fA-F]{0,3})?$/, "")}"${end}` : json + end, json.slice(0, last) + closers];
  for (const t of tries) try { return JSON.parse(t); } catch { /* the next, shorter one */ }
  return undefined;
}

/** A step's result, from where it is kept whole when it is kept anywhere. */
async function resultOf(step: Step, kv: Pick<KvStore, "get"> | undefined): Promise<{ value: unknown; whole: boolean }> {
  if (step.outputRef?.startsWith("out:") && kv) {
    const doc = rec(await kv.get<unknown>(step.outputRef).catch(() => undefined));
    if (typeof doc?.text === "string") {
      const text = doc.text;
      let value: unknown = text;
      if (/^\s*[[{]/.test(text)) try { value = JSON.parse(text); } catch { value = parseCut(text) ?? text; }
      return { value, whole: doc.truncated !== true };
    }
  }
  const short = rec(step.output);
  if (short?._truncated === true && typeof short.preview === "string") return { value: parseCut(short.preview) ?? short, whole: false };
  // The record says there was more than it holds, and the rest is gone.
  return { value: step.output, whole: !step.outputRef };
}

const fromHtml = (s: string): string => (/^\s*<(?:!doctype|html)/i.test(s)
  ? s.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<\/?(?:p|div|li|br|h\d|tr|section|article)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  : s);

/** The texts in one step's result, each with the place it opens at. */
export function textsOf(step: Step, value: unknown, whole: boolean): ReadText[] {
  const out: ReadText[] = [];
  const o = rec(value), asked = rec(step.input) ?? {}, action = step.action ?? "";
  const add = (text: unknown, ref: SourceRef | null, name: string, more: Partial<ReadText> = {}) => {
    if (str(text)) out.push({ name: ref ? sourceLabel(ref) : name, text: fromHtml(text as string), whole, ...(ref ? { ref } : {}), ...more });
  };
  if (o && action.startsWith("reader.")) {
    const pdf = (page?: unknown) => parseSource({ kind: "document", path: str(o.path) || asked.path, title: o.title, page });
    const name = str(o.title) || str(o.name) || "A PDF";
    for (const p of [...rows(o.pages), ...rows(o.hits)]) add(p.text ?? p.snippet, pdf(p.page), name);
    add(o.selection, pdf(o.page), name);
    add(o.pageText, pdf(o.page), name);
    if (action.startsWith("reader.cite")) add(asked.quote, pdf(o.page ?? asked.page), name);
    return out;
  }
  if (o && action.startsWith("notes.")) {
    for (const n of [...(rec(o.note) ? [rec(o.note) as Rec] : []), ...rows(o.notes)]) add(str(n.text) || n.snippet, parseSource({ kind: "note", id: n.id, title: n.title }), str(n.title) || "A note");
    if (out.length) return out;
  }
  const page = (url: unknown, title: unknown) => parseSource({ kind: "page", url, title });
  if (o && /(^|\.)search\b/.test(action) && Array.isArray(o.results)) {
    for (const r of rows(o.results)) add([str(r.title), str(r.snippet) || str(r.text)].filter(Boolean).join("\n"), page(r.url, r.title), str(r.title) || "A search result", { found: true });
    return out;
  }
  const url = str(o?.url) || str(asked.url), path = str(asked.path) || str(asked.file);
  const main = typeof value === "string" ? value : (str(o?.text) || str(o?.body) || str(o?.content) || str(o?.markdown));
  const place = url ? page(url, o?.title) : null;
  const file = !place && path ? { file: path } : {};
  if (main) add(main, place, readName(step), file);
  // A record with no text of its own: its fields as lines, so a row of a table stays one passage.
  else add((typeof value === "string" ? linesOfText(value) : linesOf(value)).join("\n"), place, readName(step), file);
  return out;
}

// ---------------------------------------------------------------- what the message brought

/** The text of a message as the model had it. */
const said = (content: unknown): string => (typeof content === "string" ? content : rows(content).map((b) => (b.type === "text" ? str(b.text) : "")).join("\n\n"));

/** The attachments of the message a run answers. Their text is in the chat's history, until older messages were summarised. */
export function attachedReads(conv: Pick<Conversation, "items" | "history"> | undefined, runId: string): ReadText[] {
  const items = conv?.items ?? [];
  const at = items.findIndex((it) => it.kind === "run" && it.runId === runId);
  const ask = items.slice(0, Math.max(0, at)).reverse().find((it) => it.kind === "user");
  if (ask?.kind !== "user" || !ask.attachments?.length) return [];
  const label = (s: string) => s.replace(/["<>]/g, "'");
  const messages = (conv?.history ?? []).filter((m) => m.role === "user").map((m) => said(m.content)).filter((t) => t.includes("<context ") && t.trimEnd().endsWith(ask.text.trim())).reverse();
  return ask.attachments.flatMap((a): ReadText[] => {
    if (a.kind === "skill" || (a.kind === "image" && !a.from)) return [];
    const ref = parseSource(a.from) ?? (a.kind === "page" ? parseSource({ kind: "page", url: a.url, title: a.label }) : null);
    const head = `<context kind="${a.kind}" label="${label(a.label)}"`;
    const base = { name: ref ? sourceLabel(ref) : a.label, ...(ref ? { ref } : {}) };
    for (const m of messages) {
      const from = m.indexOf(head), body = from < 0 ? -1 : m.indexOf(">\n", from), end = m.indexOf("\n</context>", body);
      if (body < 0 || end < 0) continue;
      let text = m.slice(body + 2, end);
      // Mini's own words round it: the notice that it is data, then the line that names its place.
      const notice = /^(?:Warning from Mini's|This content came from )[^\n]*\n---\n/.exec(text);
      if (notice) text = text.slice(notice[0].length);
      return [{ ...base, text: text.replace(/^(?:URL|PDF): [^\n]*\n\n/, ""), whole: true }];
    }
    return [{ ...base, text: str(a.excerpt), whole: false }];
  });
}

// ---------------------------------------------------------------- all of it

export interface Gathered {
  reads: ReadText[];
  /** The run used a private tab: its pages are never opened or handed on from here. */
  wasPrivate: boolean;
  /** An outside assistant did work of its own, which Mini holds no text of. */
  elsewhere: boolean;
}

interface From { conv?: Pick<Conversation, "items" | "history"> | undefined; kv?: Pick<KvStore, "get"> | undefined; getRun: (id: string) => Promise<Run | undefined> }

const MAX_HELPERS = 40;

/** Everything a run, and the helpers it started, had in front of it. */
export async function gatherReads(run: Run, from: From): Promise<Gathered> {
  const runs: Run[] = [run];
  const seen = new Set([run.id]);
  let gone = false;
  for (let i = 0; i < runs.length && runs.length < MAX_HELPERS; i++) {
    const fresh = helpersOf(runs[i] as Run).filter((id) => !seen.has(id) && !!seen.add(id));
    for (const r of await Promise.all(fresh.map((id) => from.getRun(id).catch(() => undefined)))) if (r) runs.push(r); else gone = true;
  }
  const wasPrivate = runs.some(runWasPrivate);
  const steps = runs.flatMap((r) => r.steps);
  const results = await Promise.all(steps.filter(isReadStep).map(async (s) => { const { value, whole } = await resultOf(s, from.kv); return textsOf(s, value, whole); }));
  const reads = [...attachedReads(from.conv, run.id), ...results.flat()];
  if (gone) reads.push({ name: "A helper's work", text: "", whole: false });
  return {
    reads: wasPrivate ? reads.map(({ ref: _ref, ...r }) => r) : reads,
    wasPrivate, elsewhere: steps.some((s) => s.kind === "agent"),
  };
}

/** The reads by place, each once: a PDF's pages are one PDF. */
export function placesOf(reads: readonly ReadText[]): { read: ReadText; whole: boolean }[] {
  const out = new Map<string, { read: ReadText; whole: boolean }>();
  for (const r of reads) {
    const key = r.ref ? sourceKey(r.ref) : `${r.file ?? ""}:${r.name}`;
    const had = out.get(key);
    if (!had) {
      const ref = r.ref?.kind === "document" ? parseSource({ ...r.ref, page: undefined }) : undefined;
      out.set(key, { read: ref ? { ...r, ref, name: sourceLabel(ref) } : r, whole: r.whole });
    } else {
      had.whole &&= r.whole;
      if (had.read.found && !r.found) had.read = r;
    }
  }
  return [...out.values()];
}
