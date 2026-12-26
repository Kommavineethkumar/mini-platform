// A chat as something to take out of the Agent: who said what, in order, with what a person may add to it (what each run did, its
// sources, the names of attached files). Only what is picked and shown is in a document, so every format made from it, and the part
// Mini reads back, holds the same words and nothing else. Pure.
import { fileTitle } from "@mini/bring/text";
import { speaker } from "../brought";
import { chatExportDate, closeOpenFence, replyText } from "../chat-export";
import { runWasPrivate } from "../run-card";
import { keptSources, sourceMarkdown } from "../sources";
import type { Conversation, Run, Step } from "../types";
import { type Hiding, privacyOf } from "./hide";
import { plainWords } from "./words";

export interface DocStep { text: string; ok: boolean }
export interface DocTurn {
  id: string;
  who: "you" | "agent";
  /** Who said it, as the document names them. */
  name: string;
  /** Yours as typed, an answer as Markdown. */
  text: string;
  at?: number;
  steps: DocStep[];
  /** What the answer read, each as Markdown. */
  sources: string[];
  /** Names of what was attached. Never what is in it. */
  attached: string[];
}
export interface ChatDoc { /** The chat's own id. It stays on this device. */ id: string; title: string; day: string; startedAt: number; lastAt: number; turns: DocTurn[]; /** An answer is still being written, and is not in it. */ writing: boolean; /** Answers that are no longer saved, and so not in it. */ missing: number; /** Part of it came from a private tab or a Room. */ secret: boolean }

type Runs = Readonly<Record<string, Run | undefined>>;
const line = (s: string, max: number): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
const HOW: Partial<Record<Step["status"], string>> = { error: "did not work", denied: "not allowed", stopped: "stopped", waiting: "waiting" };

/** Everything in a chat that could go. */
export function chatDocument(conv: Conversation, runs: Runs): ChatDoc {
  const title = line(conv.title, 200) || "Chat", agent = conv.bot ? title : "Agent", turns: DocTurn[] = [];
  let writing = false, secret = false, missing = 0;
  for (const [i, t] of (conv.brought?.turns ?? []).entries()) {
    turns.push({ id: `brought-${i}`, who: t.who === "you" ? "you" : "agent", name: conv.brought ? speaker(conv.brought, t.who) : "You", text: closeOpenFence(t.text), ...(t.at ? { at: t.at } : {}), steps: [], sources: [], attached: [] });
  }
  for (const it of conv.items) {
    if (it.kind === "user") {
      const attached = (it.attachments ?? []).map((a) => (a.private ? "Something private" : line(a.label, 120)));
      if (it.text.trim() || attached.length) turns.push({ id: it.id, who: "you", name: "You", text: closeOpenFence(it.text.trim()), at: it.at, steps: [], sources: [], attached });
    } else if (it.kind === "run") {
      const run = runs[it.runId];
      if (!run) { missing++; continue; }
      if (run.status === "running" || run.status === "waiting") { writing = true; continue; }
      const text = closeOpenFence(replyText(run));
      const steps = run.steps.filter((s) => s.kind === "tool").map((s): DocStep => ({ text: `${line(s.title, 160)}${HOW[s.status] ? ` (${HOW[s.status]})` : ""}`, ok: s.status === "ok" }));
      if (!text && !steps.length) continue;
      if (runWasPrivate(run)) secret = true;
      const sources = keptSources(run, runWasPrivate).map(sourceMarkdown).filter((s): s is string => !!s);
      turns.push({ id: it.id, who: "agent", name: agent, text, at: run.endedAt ?? it.at, steps, sources: [...new Set(sources)], attached: [] });
    }
  }
  return { id: conv.id, title, day: chatExportDate(conv), startedAt: conv.createdAt, lastAt: conv.updatedAt, turns, writing, missing, secret };
}

export type Pick = { kind: "all" } | { kind: "range"; from: string; to: string } | { kind: "some"; ids: ReadonlySet<string> };
/** The turns a pick names, in the chat's order. A range works whichever end is named first. */
export function pickedTurns(turns: readonly DocTurn[], pick: Pick): DocTurn[] {
  if (pick.kind === "all") return [...turns];
  if (pick.kind === "some") return turns.filter((t) => pick.ids.has(t.id));
  const a = turns.findIndex((t) => t.id === pick.from), b = turns.findIndex((t) => t.id === pick.to);
  return a < 0 || b < 0 ? [] : turns.slice(Math.min(a, b), Math.max(a, b) + 1);
}
/** One answer with what was asked for it: every message of the person's own right before it. */
export function answerWithQuestion(turns: readonly DocTurn[], id: string): string[] {
  const at = turns.findIndex((t) => t.id === id);
  let first = at;
  if (turns[at]?.who === "agent") while (first > 0 && turns[first - 1]?.who === "you") first--;
  return at < 0 ? [] : turns.slice(first, at + 1).map((t) => t.id);
}

export interface Show { steps: boolean; sources: boolean; attached: boolean; times: boolean }
export const SHOW_FIRST: Show = { steps: false, sources: true, attached: false, times: false };
export interface TakeOut { pick: Pick; show: Show; hiding: Hiding; /** What the document is called. */ title: string; /** What it calls the person. */ you: string }

/** Every piece of text in some turns that would be read by whoever gets it. */
export const textsOf = (turns: readonly DocTurn[], show: Show, title = ""): string[] =>
  [title, ...turns.flatMap((t) => [t.text, ...(show.steps ? t.steps.map((s) => s.text) : []), ...(show.sources ? t.sources : []), ...(show.attached ? t.attached : [])])];

/** The document as it goes: the picked turns, only what is shown of them, with what is private taken out. */
export function takeOut(doc: ChatDoc, o: TakeOut): ChatDoc {
  const picked = pickedTurns(doc.turns, o.pick), hide = privacyOf(textsOf(picked, o.show, o.title)).hide(o.hiding), you = line(o.you, 60) || "You";
  const turns = picked.map((t): DocTurn => ({
    ...t, name: t.who === "you" ? hide(you) : hide(t.name), text: hide(t.text),
    steps: o.show.steps ? t.steps.map((s) => ({ ...s, text: hide(s.text) })) : [], sources: o.show.sources ? t.sources.map(hide) : [], attached: o.show.attached ? t.attached.map(hide) : [],
  })).filter((t) => t.text || t.steps.length || t.attached.length);
  return { ...doc, title: hide(line(o.title, 200) || doc.title), turns };
}

export const messagesWord = (n: number): string => (n === 1 ? "1 message" : `${n.toLocaleString("en-US")} messages`);
export const timeWords = (at: number): string => new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The document as Markdown, in the shape "Export as Markdown" has always written, so Mini can read it back (readBack.ts). */
export function documentMarkdown(doc: ChatDoc, show: Said = {}): string {
  const parts = [`# ${doc.title}`];
  if (doc.day) parts.push(`_${doc.day}_`);
  for (const t of doc.turns) {
    const under = [
      show.times && t.at ? `_${timeWords(t.at)}_` : "",
      t.steps.length ? `<details><summary>${t.steps.length === 1 ? "1 step" : `${t.steps.length} steps`}</summary>\n\n${t.steps.map((s) => `- [${s.ok ? "x" : " "}] ${s.text}`).join("\n")}\n\n</details>` : "",
      t.text,
      t.attached.length ? `_Attached: ${t.attached.join(", ")}_` : "",
      t.sources.length ? `**Sources**\n\n${t.sources.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "",
    ].filter(Boolean);
    parts.push(`## ${t.name}\n\n${under.join("\n\n")}`);
  }
  return `${parts.join("\n\n")}\n`;
}
type Said = { times?: boolean };

/** The document as plain words, for a place where Markdown shows as symbols. */
export function documentText(doc: ChatDoc, show: Said = {}): string {
  const parts = [doc.title, ...(doc.day ? [doc.day] : [])];
  for (const t of doc.turns) {
    parts.push([
      `${t.name.toUpperCase()}${show.times && t.at ? `, ${timeWords(t.at)}` : ""}`,
      t.steps.map((s) => `${s.ok ? "✓" : "–"} ${s.text}`).join("\n"),
      t.who === "you" ? t.text : plainWords(t.text),
      t.attached.length ? `Attached: ${t.attached.join(", ")}` : "",
      t.sources.length ? `Sources\n${t.sources.map((s, i) => `${i + 1}. ${plainWords(s)}`).join("\n")}` : "",
    ].filter(Boolean).join("\n\n"));
  }
  return `${parts.join("\n\n")}\n`;
}

/** The document's name as a file's, without an ending. */
export const fileBase = (title: string): string => fileTitle(title, "Chat");
