// Chats out of the files that ChatGPT, Claude and Mini itself give a person. A file is untrusted: it is read as a stream with caps,
// only what was said is taken, as text, and tool steps, files, pictures and hidden notes are counted and left behind.
//
// ChatGPT's export is a ZIP with conversations.json, or conversations-000.json and on for a long history: a list where each chat
// has a `mapping` of messages that name their parent, and `current_node`, the last message of the thread that was on screen.
// Claude's is a ZIP with conversations.json: a list with `chat_messages` in order. Neither is documented field by field; the shapes
// here are written from memory of real exports, so everything is optional and what does not fit is left out, not guessed.
// Mini's own export carries the same words in conversations.json beside its Markdown files, marked `mini`. One chat that was saved as a
// web page or as Markdown is read back too (takeout/readBack.ts).
import { openBigZip, type BigZipLimits } from "@mini/bring/bigZip";
import { jsonItems } from "@mini/bring/jsonItems";
import { FileRefusal } from "@mini/bring/text";
import { broughtHistory, type BroughtChat, type BroughtFrom, type SaidThere } from "./brought";
import { sha256Hex } from "@mini/sdk/sha256";
import { chatInMarkdown, chatInPage } from "./takeout/readBack";
import type { Conversation } from "./types";

const MB = 1024 * 1024;
/** The ZIP may be large because of pictures, which are never read; the chats inside it may take 200 MB packed. */
export const FILE_LIMITS: BigZipLimits = { file: 4096 * MB, packed: 200 * MB, total: 1536 * MB, entries: 65_000 };
/** The largest one chat may be in the file, with everything Mini leaves out of it. */
export const RAW_CHAT_MAX = 48 * MB;
/** What Mini keeps of one chat. One saved chat may take 1 MB in all, and it still has to grow when the person goes on with it. */
export const CHAT_BYTES_MAX = 300_000;
const TURN_CHARS_MAX = 60_000;
export const CHATS_IN_FILE_MAX = 20_000;
/** What one import may add in all. */
export const IMPORT_BYTES_MAX = 60 * MB;

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const word = (v: unknown): string => (typeof v === "string" ? v : "");

/** A moment as ChatGPT (seconds) or Claude (a date in words) writes it, in milliseconds; none when it is no sensible date. */
function moment(v: unknown): number | undefined {
  const ms = typeof v === "number" ? v * 1000 : typeof v === "string" ? Date.parse(v) : Number.NaN;
  return ms > 946_684_800_000 && ms < 4_102_444_800_000 ? Math.round(ms) : undefined;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters, marks that turn text around, and halves of a character are what this removes.
const NEVER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069\ufeff]|[\ud800-\udfff]/gu;
/** The marks ChatGPT leaves where a source was shown: they mean nothing without the page they point at. */
const CITED = /\ue200[^\ue200\ue201]{0,400}\ue201|【\d+†[^】]{0,200}】/g;
const clean = (text: string): string => text.replace(/\r\n?/g, "\n").replace(NEVER, "").trim();
const titleOf = (raw: unknown, turns: readonly SaidThere[]): string => {
  const line = (s: string): string => clean(s.slice(0, 1000)).replace(/\s+/g, " ").trim();
  const own = line(word(raw)) || line(turns.find((t) => t.who === "you")?.text ?? turns[0]?.text ?? "");
  const short = Array.from(own).slice(0, 100).join("").trim();
  return short || "Chat without a name";
};

/** One chat out of a file, ready to keep. */
export interface ReadChat {
  /** The same chat gives the same key each time, so it is not brought in twice. */
  key: string;
  from: BroughtFrom;
  title: string;
  startedAt: number;
  lastAt: number;
  turns: SaidThere[];
  earlier: number;
  left: number;
  bytes: number;
}

/** The part of a chat Mini keeps: long messages are cut, and when it is still too much the oldest go. */
function keepNewest(turns: SaidThere[]): { turns: SaidThere[]; earlier: number; bytes: number } {
  const utf8 = new TextEncoder(), kept: SaidThere[] = [];
  let bytes = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (!t) continue;
    const text = t.text.length > TURN_CHARS_MAX ? `${clean(t.text.slice(0, TURN_CHARS_MAX))}…` : t.text;
    const size = utf8.encode(JSON.stringify(text)).length + 40;
    if (bytes + size > CHAT_BYTES_MAX && kept.length) break;
    bytes += size;
    kept.push(text === t.text ? t : { ...t, text });
  }
  return { turns: kept.reverse(), earlier: turns.length - kept.length, bytes };
}

/** What ChatGPT keeps under one message: its words if it was said to or by the person, and how much beside words it held. */
function fromChatGpt(node: Rec): { said?: SaidThere; left: number } {
  const m = rec(node.message), content = rec(m?.content), role = word(rec(m?.author)?.role);
  if (!m || !content) return { left: 0 };
  const type = word(content.content_type), hidden = rec(m.metadata)?.is_visually_hidden_from_conversation === true;
  if (hidden || role === "system" || type === "thoughts" || type === "reasoning_recap" || type.endsWith("_editable_context")) return { left: 0 };
  const to = word(m.recipient);
  if ((role !== "user" && role !== "assistant") || (to && to !== "all") || (type !== "text" && type !== "multimodal_text")) return { left: 1 };
  let left = 0;
  const words: string[] = [];
  for (const part of list(content.parts)) {
    const spoken = rec(part);
    if (typeof part === "string") words.push(part);
    // Words that were spoken come as text beside their sound.
    else if (word(spoken?.content_type) === "audio_transcription") words.push(word(spoken?.text));
    else if (spoken && !/audio/.test(word(spoken.content_type))) left++;
  }
  left += list(rec(m.metadata)?.attachments).filter((a) => !/^image\//.test(word(rec(a)?.mime_type))).length;
  const text = clean(words.join("\n\n").replace(CITED, "")), at = moment(m.create_time);
  return { ...(text ? { said: { who: role === "user" ? "you" : "them", text, ...(at ? { at } : {}) } } : {}), left };
}

function readChatGpt(raw: Rec): { turns: SaidThere[]; left: number } {
  const mapping = rec(raw.mapping) ?? {};
  const nodeAt = (id: unknown): Rec | undefined => (typeof id === "string" && Object.hasOwn(mapping, id) ? rec(mapping[id]) : undefined);
  let at = raw.current_node;
  if (!nodeAt(at)) {
    // No last message is named: the newest one that nothing answers.
    let best = -1;
    for (const id of Object.keys(mapping)) {
      const n = nodeAt(id), when = Number(rec(n?.message)?.create_time) || 0;
      if (n && !list(n.children).some((c) => nodeAt(c)) && when > best) { best = when; at = id; }
    }
  }
  const turns: SaidThere[] = [], seen = new Set<unknown>();
  let left = 0;
  for (let node = nodeAt(at); node && !seen.has(at); node = nodeAt(at)) {
    seen.add(at);
    const one = fromChatGpt(node);
    if (one.said) turns.push(one.said);
    left += one.left;
    at = node.parent;
  }
  return { turns: turns.reverse(), left };
}

function readClaude(raw: Rec): { turns: SaidThere[]; left: number } {
  const turns: SaidThere[] = [];
  let left = 0;
  for (const v of list(raw.chat_messages)) {
    const m = rec(v), who = word(m?.sender);
    if (!m || (who !== "human" && who !== "assistant")) continue;
    const blocks = list(m.content).map(rec);
    const words = blocks.filter((b) => word(b?.type) === "text").map((b) => word(b?.text));
    left += blocks.filter((b) => /^tool_|^image$|^document$/.test(word(b?.type)) && word(b?.type) !== "tool_result").length + list(m.attachments).length + list(m.files).length;
    // An older export has only `text`. A newer one puts "This block is not supported" there for each tool step.
    const text = clean(words.length ? words.join("\n\n") : blocks.length ? "" : word(m.text)), at = moment(m.created_at);
    if (text) turns.push({ who: who === "human" ? "you" : "them", text, ...(at ? { at } : {}) });
  }
  return { turns, left };
}

/** A chat out of one thing in the list, `empty` when nothing was said in it, or undefined when it is no chat. */
export function readChat(value: unknown, now: number): ReadChat | "empty" | undefined {
  const raw = rec(value);
  if (!raw) return undefined;
  const claude = Array.isArray(raw.chat_messages), gpt = !claude && !!rec(raw.mapping);
  if (!claude && !gpt) return undefined;
  const from: BroughtFrom = claude ? (raw.mini === 1 ? "Mini" : "Claude") : "ChatGPT";
  const { turns, left } = claude ? readClaude(raw) : readChatGpt(raw);
  if (!turns.length) return "empty";
  const said = turns.flatMap((t) => (t.at ? [t.at] : []));
  const first = moment(raw.create_time ?? raw.created_at) ?? said[0] ?? now, last = said.at(-1) ?? moment(raw.update_time ?? raw.updated_at) ?? first;
  const id = word(raw.uuid) || word(raw.conversation_id) || word(raw.id) || JSON.stringify([raw.title ?? raw.name, first, turns[0]?.text.slice(0, 200)]);
  const kept = keepNewest(turns);
  return { key: sha256Hex(`${from}:${id}`).slice(0, 24), from, title: titleOf(raw.title ?? raw.name, turns), startedAt: Math.min(first, now), lastAt: Math.min(last, now), left, ...kept };
}

/** One chat that was saved from here as a web page or as Markdown (takeout/), as the list the other exports are. */
async function savedChat(file: Blob): Promise<Blob | undefined> {
  if (file.size > RAW_CHAT_MAX) return undefined;
  const start = (await file.slice(0, 400).text()).replace(/^\ufeff/, "").trimStart();
  const chat = /^<!doctype html/i.test(start) ? chatInPage(await file.text()) : start.startsWith("# ") ? chatInMarkdown(await file.text()) : undefined;
  return chat && new Blob([JSON.stringify([chat])]);
}

/** Where the chats are in what the person chose. Made again for each reading, so the limits count from nothing each time. */
async function* streams(files: readonly Blob[]): AsyncGenerator<ReadableStream<Uint8Array>> {
  let found = 0;
  for (const file of files) {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (head[0] !== 0x50 || head[1] !== 0x4b) {
      const saved = await savedChat(file);
      if (saved) { found++; yield saved.stream() as ReadableStream<Uint8Array>; continue; }
      if (file.size > FILE_LIMITS.total) throw new FileRefusal("This file is larger than Mini can read.", "too-big");
      found++;
      yield file.stream() as ReadableStream<Uint8Array>;
      continue;
    }
    for (const e of await openBigZip(file, FILE_LIMITS)) {
      if (!/^conversations(?:-\d+)?\.json$/i.test(e.name)) continue;
      found++;
      yield e.stream();
    }
  }
  if (!found) throw new FileRefusal("There are no chats in this file. Choose the ZIP that ChatGPT or Claude made for you.", "not-text");
}

export interface FoundChat { key: string; from: BroughtFrom; title: string; lastAt: number; count: number; bytes: number }
export interface ScannedFile {
  chats: FoundChat[];
  /** Left out: nothing said in them, larger than the limit, not readable. */
  empty: number;
  tooBig: number;
  unreadable: number;
  /** Among the chats: files and steps that do not come along, and chats whose oldest part does not fit. */
  left: number;
  shortened: number;
}

/** Goes through the files once and says what is in them. Only names, dates and counts are kept. */
export async function scanChats(files: readonly Blob[], now: number, tell?: (found: number) => void): Promise<ScannedFile> {
  const out: ScannedFile = { chats: [], empty: 0, tooBig: 0, unreadable: 0, left: 0, shortened: 0 }, seen = new Set<string>();
  for await (const stream of streams(files)) {
    for await (const item of jsonItems(stream, RAW_CHAT_MAX)) {
      if (!("value" in item)) { if (item.skipped === "too-big") out.tooBig++; else out.unreadable++; continue; }
      const c = readChat(item.value, now);
      if (c === "empty") out.empty++;
      else if (!c) out.unreadable++;
      else if (!seen.has(c.key)) {
        if (seen.size >= CHATS_IN_FILE_MAX) throw new FileRefusal(`This file has more than ${CHATS_IN_FILE_MAX.toLocaleString("en")} chats in it, so it was not opened.`, "too-many");
        seen.add(c.key);
        out.chats.push({ key: c.key, from: c.from, title: c.title, lastAt: c.lastAt, count: c.turns.length + c.earlier, bytes: c.bytes });
        out.left += c.left;
        if (c.earlier) out.shortened++;
        if (out.chats.length % 50 === 0) tell?.(out.chats.length);
      }
    }
  }
  if (!out.chats.length && out.unreadable) throw new FileRefusal("There are no chats Mini can read in this file. Choose the ZIP that ChatGPT or Claude made for you.", "not-text");
  out.chats.sort((a, b) => b.lastAt - a.lastAt);
  return out;
}

/** Reads the files again for the chats that were ticked. */
export async function* pickedChats(files: readonly Blob[], keys: ReadonlySet<string>, now: number): AsyncGenerator<ReadChat> {
  const rest = new Set(keys);
  for await (const stream of streams(files)) {
    for await (const item of jsonItems(stream, RAW_CHAT_MAX)) {
      const c = "value" in item ? readChat(item.value, now) : undefined;
      if (c && c !== "empty" && rest.delete(c.key)) yield c;
      if (!rest.size) return;
    }
  }
}

const dayWords = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

/**
 * A chat as Mini keeps it. In the list it stands at the day it was last used there. How long Mini keeps it counts from when it was
 * saved (the host's clean-up goes by the time of the last write), so it does not go at the next clean-up.
 */
export function asConversation(c: ReadChat, id: string, now: number): Conversation {
  const brought: BroughtChat = { from: c.from, at: now, title: c.title, turns: c.turns, ...(c.earlier ? { earlier: c.earlier } : {}), ...(c.left ? { left: c.left } : {}) };
  return {
    id, title: c.title, titleSet: true, createdAt: c.startedAt, updatedAt: c.lastAt, seenAt: now,
    items: [{ kind: "note", id: `${id}-in`, text: `Brought in from ${c.from === "Mini" ? "a Mini file" : c.from} on ${dayWords(now)}`, at: now }],
    history: broughtHistory(brought), brought,
  };
}
