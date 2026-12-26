// "@" in the launcher's field: "Summarise @bud" lists the person's own things of that name, and a picked one goes with the
// question. Pure: where an "@" is being typed, what may be offered for it, how a picked thing stands in the words ("@Budget"),
// and what is said of it before anything is sent. What it holds is read only when the person asks (mentionRun.ts). The state is
// in useMention.ts, and what shows in MentionParts.tsx.
import type { ActionInfo } from "@mini/types";
import type { CrossHit, CrossKind } from "../../state/crossSearch";
import { fold } from "../../state/words";
import { titleMatch, type PaletteItem } from "../../state/rank";
import { named } from "./hitActions";
import { sendSource } from "./sendContent";

/** What "@" finds, by the word said for it. */
const KIND_WORDS: Partial<Record<CrossKind, string>> = { note: "Note", file: "File", recent: "File", task: "Task", event: "Event", tab: "Tab", bookmark: "Bookmark", chat: "Chat" };
/** Pages that "@" does not list by themselves, but that a person may have picked. */
const PAGE_WORDS: Partial<Record<CrossKind, string>> = { history: "Page", teampage: "Page" };
export const MENTION_KINDS: ReadonlySet<CrossKind> = new Set(Object.keys(KIND_WORDS) as CrossKind[]);
/** Things that go with one question. The Agent takes six attachments, and "Continue in the Agent" adds the answer to them. */
export const MENTIONS_MAX = 5;
const ROWS_MAX = 7, LABEL_MAX = 40, QUERY_MAX = 60;
/** Letters before the apps are asked; before that, only what was opened lately is offered. */
export const MENTION_LETTERS = 2;

/** A thing in the question, and how it stands in the words. */
export interface Mention { hit: CrossHit; label: string }
export const kindOf = (h: Pick<CrossHit, "kind">): string => KIND_WORDS[h.kind] ?? PAGE_WORDS[h.kind] ?? "Thing";
export const nameOf = (m: Mention): string => m.label.slice(1);

// ---------------------------------------------------------------- the words

export interface Span { start: number; end: number; mention: Mention }
const OPENS = /[\s([{"'“‘«]/u, GOES_ON = /[\p{L}\p{N}_]/u;
const begins = (text: string, i: number) => text[i] === "@" && (i === 0 || OPENS.test(text[i - 1] ?? ""));

/** Where each picked thing stands in the words; the longest name wins, and one whose words were changed is nowhere. */
export function spansOf(text: string, picked: readonly Mention[]): Span[] {
  const out: Span[] = [];
  const longest = [...picked].sort((a, b) => b.label.length - a.label.length);
  for (let i = text.indexOf("@"); i >= 0; i = text.indexOf("@", i + 1)) {
    if (!begins(text, i)) continue;
    const mention = longest.find((m) => text.startsWith(m.label, i) && !GOES_ON.test(text[i + m.label.length] ?? ""));
    if (!mention) continue;
    out.push({ start: i, end: i + mention.label.length, mention });
    i += mention.label.length - 1;
  }
  return out;
}

/** The things the words still name, in the order they are named, each once. */
export const heldIn = (text: string, picked: readonly Mention[]): Mention[] => [...new Set(spansOf(text, picked).map((s) => s.mention))];

/** The "@" the caret is behind, and the letters after it. Null in an address (me@home), after a picked name, and with none. */
export function tokenAt(text: string, caret: number, picked: readonly Mention[]): { start: number; end: number; query: string } | null {
  const start = text.lastIndexOf("@", caret - 1);
  if (start < 0 || caret - start > QUERY_MAX || !begins(text, start) || spansOf(text, picked).some((s) => s.start === start)) return null;
  const query = text.slice(start + 1, caret);
  return /^\s/.test(query) ? null : { start, end: caret, query };
}

/** Whether anything is asked beside the names. */
export function asksSomething(text: string, picked: readonly Mention[]): boolean {
  let rest = text;
  for (const s of spansOf(text, picked).reverse()) rest = `${rest.slice(0, s.start)} ${rest.slice(s.end)}`;
  return /[\p{L}\p{N}]/u.test(rest);
}

const oneLine = (s: string) => s.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
/** "@Budget"; a second thing of that name says its kind, or its number. */
export function labelFor(hit: CrossHit, held: readonly Mention[]): string {
  const chars = [...(oneLine(hit.title) || "Untitled")];
  const name = `@${chars.length > LABEL_MAX ? `${chars.slice(0, LABEL_MAX - 1).join("").trimEnd()}…` : chars.join("")}`;
  const free = (l: string) => !held.some((m) => m.label === l);
  if (free(name)) return name;
  const byKind = `${name} (${kindOf(hit).toLowerCase()})`;
  if (free(byKind)) return byKind;
  let n = 2;
  while (!free(`${name} (${n})`)) n++;
  return `${name} (${n})`;
}

export interface Edit { text: string; caret: number }
/** The name in place of what was typed after "@", with a space to go on from. */
export function putIn(text: string, at: { start: number; end: number }, label: string): Edit {
  const rest = text.slice(at.end);
  return { text: `${text.slice(0, at.start)}${label}${/^\s/.test(rest) ? "" : " "}${rest}`, caret: at.start + label.length + 1 };
}
/** Without the name at `s`, and without the second of the two spaces that leaves. */
export function takeOut(text: string, s: Pick<Span, "start" | "end">): Edit {
  const before = text.slice(0, s.start), rest = text.slice(s.end);
  return { text: before + (/^$|\s$/.test(before) ? rest.replace(/^ /, "") : rest), caret: s.start };
}
/** Every place that names it. */
export function takeOff(text: string, m: Mention, picked: readonly Mention[]): string {
  let out = text;
  for (const s of spansOf(text, picked).filter((x) => x.mention === m).reverse()) out = takeOut(out, s).text;
  return out;
}

// ---------------------------------------------------------------- what is offered

/** One file is one thing, in Files or open in the Editor. */
const same = (h: CrossHit) => (h.kind === "file" || h.kind === "recent" ? `file:${h.ref}` : h.id);

/** How well `query` names it: 0 when its name does not begin with those letters, or have a word that does. */
function namedBy(query: string, title: string): number {
  if (!/\s/.test(query)) return titleMatch(query, title) >= 2 ? titleMatch(query, title) : 0;
  // Past a space it must be the name being written, or "@bud please" would go on offering Budget.
  const q = fold(query).replace(/\s+/g, " "), t = fold(oneLine(title));
  return t === q.trim() && q === q.trim() ? 3 : t.startsWith(q) || t.includes(` ${q}`) ? 2 : 0;
}

const mayGo = (h: CrossHit, actions: readonly ActionInfo[]): boolean => !h.facts?.private && !!sendSource({ id: h.id, kind: h.kind, title: h.title, data: h }, { typed: "", selection: null }, actions);

/** Several picked things as a question that names them ("@Budget @Plan "), up to the most that go with one; the others by what keeps them. */
export function mentionAll(hits: readonly CrossHit[], actions: readonly ActionInfo[]): { text: string; held: Mention[]; full: number; out: CrossHit[] } {
  const seen = new Set<string>(), held: Mention[] = [], out: CrossHit[] = [];
  let full = 0;
  for (const hit of hits) {
    if (!mayGo(hit, actions) || !(KIND_WORDS[hit.kind] ?? PAGE_WORDS[hit.kind])) { out.push(hit); continue; }
    if (seen.has(same(hit))) continue;
    seen.add(same(hit));
    if (held.length >= MENTIONS_MAX) full++; else held.push({ hit, label: labelFor(hit, held) });
  }
  return { text: held.map((m) => `${m.label} `).join(""), held, full, out };
}
/** What is said when not all of them went in. Nothing when they did. */
export function mentionAllSaid(r: { held: readonly Mention[]; full: number; out: readonly CrossHit[] }): string {
  const first = r.out[0];
  return [
    r.full ? `The first ${r.held.length} are in your question. At most ${MENTIONS_MAX} things go with one.` : "",
    first ? `${r.out.length === 1 ? named(first.title) : `${r.out.length} of them`} cannot go with a question.` : "",
  ].filter(Boolean).join(" ");
}

/** The things to offer for the letters after "@": named by them, that may be handed on, and not in the question yet. */
export function offered(query: string, found: readonly CrossHit[], held: readonly Mention[], actions: readonly ActionInfo[]): CrossHit[] {
  const seen = new Set(held.map((m) => same(m.hit)));
  const may = (h: CrossHit) => MENTION_KINDS.has(h.kind) && mayGo(h, actions);
  return found.map((h, i) => ({ h, i, n: query ? namedBy(query, h.title) : 1 }))
    .filter((x) => x.n > 0 && may(x.h)).sort((a, b) => b.n - a.n || a.i - b.i)
    .filter((x) => !seen.has(same(x.h)) && seen.add(same(x.h))).slice(0, ROWS_MAX).map((x) => x.h);
}

const PREFIX = "mention:";
export const ASK_ID = "agent:about";
/** A row to add, drawn as the launcher draws that thing. */
export const offerRow = (it: PaletteItem): PaletteItem => {
  const hit = it.data as CrossHit, word = kindOf(hit);
  return { id: `${PREFIX}${hit.id}`, kind: "view", title: it.title, sub: it.sub && it.sub !== word ? `${word} · ${it.sub}` : word, icon: it.icon, data: { mention: hit } };
};
export const offeredOf = (it: PaletteItem | null | undefined): CrossHit | null => (it?.id.startsWith(PREFIX) ? (it.data as { mention: CrossHit }).mention : null);

// ---------------------------------------------------------------- what is said before anything is sent

/** What of it goes to the model. The words of sendContent.ts `read`, for people. */
export function goesOf(h: Pick<CrossHit, "kind">): string {
  switch (h.kind) {
    case "note": return "Its text";
    case "file": case "recent": return "Its text. A long file, a picture or a PDF goes as its name and folder only";
    case "task": return "Its title, notes and due date";
    case "event": return "Its title, time and notes";
    case "tab": case "bookmark": case "history": case "teampage": return "Its title and address, not the page itself";
    case "chat": return "Mini's last answer in it";
    default: return "Its name";
  }
}
/** "“Budget”", "“Budget” and “Plan”", "“Budget” and 2 more". */
export function namesSaid(held: readonly Mention[]): string {
  const [a, b] = held.map((m) => `“${nameOf(m)}”`);
  return held.length > 2 ? `${a} and ${held.length - 1} more` : b ? `${a} and ${b}` : a ?? "";
}

const SENT: Partial<Record<string, [one: string, many: (n: number) => string]>> = {
  Note: ["a note's text", (n) => `the text of ${n} notes`], File: ["a file's text", (n) => `the text of ${n} files`], Task: ["a task", (n) => `${n} tasks`],
  Page: ["a page's address", (n) => `the addresses of ${n} pages`],
  Bookmark: ["a bookmark's address", (n) => `the addresses of ${n} bookmarks`], Event: ["an event", (n) => `${n} events`], Tab: ["a tab's address", (n) => `the addresses of ${n} tabs`], Chat: ["a chat's last answer", (n) => `the last answers of ${n} chats`],
};
/** "your question, a note's text and 2 tasks": said on the row too, since a small window has no room beside the list. */
export function sentSaid(held: readonly Mention[]): string {
  const count = new Map<string, number>();
  for (const m of held) count.set(kindOf(m.hit), (count.get(kindOf(m.hit)) ?? 0) + 1);
  const parts = ["your question", ...[...count].map(([k, n]) => (n === 1 ? SENT[k]?.[0] : SENT[k]?.[1](n)) ?? "something you added")];
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** The row that asks the Agent. With nothing asked yet, the Agent opens with the things in its message box. */
export function askRow(text: string, held: readonly Mention[]): PaletteItem {
  const q = text.trim(), asks = asksSomething(text, held);
  return asks
    ? { id: ASK_ID, kind: "agent", icon: "agent", title: "Ask the agent", sub: `Sends ${sentSaid(held)} to your AI model`, data: { text: q } }
    : { id: ASK_ID, kind: "agent", icon: "agent", title: `Write about ${namesSaid(held)} in the Agent`, sub: "Puts it in the Agent's message box. Nothing is sent yet", data: { text: q } };
}

// ---------------------------------------------------------------- what was read, on the press

/** One thing as it was read: a page's address, or words. */
export interface Given { name: string; kind: CrossKind; ref?: string; url?: string; text?: string }

const cutTo = (s: string, max: number) => (s.length > max ? `${s.slice(0, max).trimEnd()}\n\n(Only the start. The rest did not fit.)` : s);
/** What the Agent keeps of one attachment (apps/agent/src/core/launch.ts MAX_ATTACHMENT_TEXT), with room to say that it was cut. */
const AGENT_TEXT = 39_900;
/** What "Answer here" sends of one thing, and of all of them. */
export const ANSWER_TEXT = 20_000, ANSWER_ALL = 60_000;

/** As the Agent's attachments (its launch params). A note and a chat say where they are, so the message can open them again. */
export const attachmentsOf = (given: readonly Given[]): Record<string, unknown>[] => given.map((g) => (g.url
  ? { kind: "page", label: g.name, url: g.url }
  : { kind: g.kind === "file" || g.kind === "recent" ? "file" : "text", label: g.name, text: cutTo(g.text ?? "", AGENT_TEXT), ...((g.kind === "note" || g.kind === "chat") && g.ref ? { from: { kind: g.kind, id: g.ref, title: g.name } } : {}) }));

/** The question with what goes along quoted under it, for "Answer here". */
export function askWithThings(question: string, given: readonly Given[]): string {
  const each = Math.min(ANSWER_TEXT, Math.floor(ANSWER_ALL / Math.max(1, given.length)));
  const parts = given.map((g) => `Added: @${g.name} (${kindOf(g).toLowerCase()})\n${(g.url ? `Address: ${g.url}` : cutTo(g.text ?? "", each)).split("\n").map((l) => `> ${l}`).join("\n")}`);
  return [question.trim(), ...parts].join("\n\n");
}
