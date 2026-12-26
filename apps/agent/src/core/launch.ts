// What other views hand to the Agent when they open it (or message an open one): a prompt to prefill and context to attach.
//
//   B4  Browser:   { prompt, page?: { url, title, text } }
//   SA8 Terminal:  { prefill, attachments: [{ kind: "terminal", label, text }], source: "terminal" }
//   Palette:       { prompt, source: "palette" }  (and the live `palette.ask` command with { text })
//   Cable:         { prefill, source: "cable" }  (a patch cable the person plugged in; never sent, whatever else it says)
//   Customs:       { prefill, source: "customs", crossing, from?, fresh? }  (the shell, after the person's press on its
//                  `room.ask` card; never sent, and a view already open starts a new chat for it so nothing from the chat
//                  on screen goes with it; `crossing` is used once, `fresh` starts an empty chat; core/customs-arrival.ts)
//   Circle it:     { prefill, source: "ink" }  (the shell, after the person's press of "Ask the Agent about this" on a block
//                  they looped with a pen; the block quoted as their draft question, never sent, whatever else it says)
//   Living seams:  { prefill, source: "seam" }  (the shell, after the person's press of "Quote into Agent" on the Lasso card;
//                  the quote with its source line as a draft, never sent, whatever else it says)
//   Projects:      { attachments, source: "project" }  (labs; the shell, after the person's press of "New chat" inside a project;
//                  a view already open starts a new chat for it, with the project as a chip, never sent)
//   Tide:          { conversationId, prefill, source: "tide" }  (the shell, after the person's press of "Write in its chat"
//                  on a lapsed request whose run had ended; the line they would have told the run, as a draft in that
//                  run's chat, never sent, whatever else it says)
//   Elsewhere:     { prefill, attachments?, source: "elsewhere", crossing, data: { project } }  (the Agent itself, after the person's
//                  press on a place under "Ask in another project…"; the words of their own message, in a new chat with a
//                  draft of its own, never sent; `crossing` is used once, and `project` is the one they picked, "" for a
//                  workspace; core/askElsewhere.ts)
//   Agents:        { conversationId, agents: "1", agentRun?, agentId? }  (the side panel's sub-agent strip and its
//                  "sub-agents used" card; only the view moves: that chat's inspector opens on its Agents tab, at the
//                  run's list or at one sub-agent of it; `parseAgentsLaunch`)
//
// An attachment (and `page`) may say where its words came from in `from`, a `SourceRef` (docs/design/sources.md): it stays with
// the message as a source of the answer. It may say `private: true` for what only the person can see. A sender can only add that
// mark: nothing it sends takes it off a chip that has it.
//
//   Ask about these: { attachments, askedIn, source: "sources" }  (Notes and Canvas, `askSources` of the SDK: the sources gathered
//                  there, each with `from` and `part`; a new chat, never sent, answered from them alone; core/askSet.ts)
//
// One convention: `prefill` (alias `prompt`, `text`) fills the composer and is NOT sent; `attachments` (and `page`, which is
// one page attachment) show as chips and go to the model as context with the next message. `send: true` sends right away,
// and so does `source: "palette"`, where the person already pressed Enter. Everything here is untrusted input from another
// app: strings are bounded, unknown kinds become "text", and anything malformed is dropped rather than thrown.
import { ASKED_PARTS, parseAskedIn, parseIntentBack, parseSource, sourceOfView, type AskedIn, type SourceRef } from "@mini/sdk";
import { CROSSING_ID, crossingOf, type Crossing } from "./customs-arrival";
import { COMMIT_MESSAGE } from "./commitMessage";
import type { ControlValue, HarnessStart } from "./harness/types";
import type { TaskWords } from "./harness/pick";
import { readTaskWords } from "./harness/board";
import { MAX_PROVENANCE_EXCERPT, type ContextAttachment, type Mode, type RanCommand, type ReplyTo } from "./types";
import { normalizedImageType } from "./vision";

export const MAX_PREFILL = 20_000;
export const MAX_ATTACHMENT_TEXT = 40_000;
export const MAX_ATTACHMENTS = 6;
const MAX_LABEL = 60;
/** A handed-over picture, as base64 characters: 4 MB of image, the same ceiling as one attached in the composer. */
export const MAX_LAUNCH_IMAGE_B64 = Math.ceil((4 * 1024 * 1024) / 3) * 4;

export interface Launch {
  prefill: string;
  attachments: ContextAttachment[];
  /** PDFs handed over as they are (`{kind: "file", mediaType: "application/pdf", data}`): the view reads their words and attaches those. */
  pdfs?: { name: string; data: string }[];
  send: boolean;
  source?: string;
  /** RC4: a mode the hand-off asks for. It can only make the run stricter than the person's mode (see `stricterMode`). */
  mode?: Mode;
  /** A Recipes hand-off names the recipe it runs. */
  recipe?: string;
  /** Customs (labs): the shell's crossing to this Room, once per press (core/customs-arrival.ts). */
  crossing?: Crossing;
  /** `ask.agent` for a chat that began here: its id, or `NEW_CHAT` for one of its own. The chat is looked up before it is used. */
  chat?: string;
  /** "Ask in another project…": the once-only id it came with, and the project the person picked ("" for a workspace). */
  elsewhere?: Elsewhere;
  /** "Ask about these": where the attached sources were gathered (core/askSet.ts). */
  askedIn?: AskedIn;
  /** The Board's task this is about: its words pick one of the person's setups (core/harness/board.ts), and do nothing else. */
  task?: TaskWords;
  /** An app's page starts work by the setup it brought: `app` as the host named the sender, with what was filled in there (core/harness/app.ts). */
  setupOf?: { app: string; start: HarnessStart; canvas?: boolean; openCanvas?: boolean };
  /** A setup of the person's, by its card on their board: the new chat starts with it, and nothing is sent. Only from Canvas, as the host named it. */
  bySetup?: string;
}
export interface Elsewhere { id: string; project: string }

export const NEW_CHAT = "new";

const LAUNCH_MODES: Mode[] = ["read", "ask", "full"];
const RANK: Record<Mode, number> = { read: 0, ask: 1, full: 2 };

/** The stricter of the person's mode and the mode a hand-off asked for. A hand-off can never make a run looser (RC4). */
export function stricterMode(base: Mode, asked: Mode | undefined): Mode {
  return asked && RANK[asked] < RANK[base] ? asked : base;
}

const KINDS: ContextAttachment["kind"][] = ["page", "terminal", "file", "text"];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

function label(raw: unknown, fallback: string): string {
  const t = str(raw).replace(/\s+/g, " ").trim();
  return (t || fallback).slice(0, MAX_LABEL);
}

/** Where a hand-off came from, kept for display: an http(s)/file URL only, and the start of the excerpt the person chose. */
function provenance(url: string, body: string): Pick<ContextAttachment, "url" | "excerpt"> {
  let safe: string | undefined;
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:" || u.protocol === "file:") safe = u.href;
  } catch {
    // not a URL: no source shown
  }
  if (!safe) return {};
  const excerpt = body.trim().slice(0, MAX_PROVENANCE_EXCERPT);
  return { url: safe, ...(excerpt ? { excerpt } : {}) };
}

/**
 * Where the words came from (docs/design/sources.md): what the sender says in `from`, read with `parseSource`, else the web
 * address they came with. An address with no words beside it was not read, so it is no source yet.
 */
function placeOf(v: Record<string, unknown>, body: string): Pick<ContextAttachment, "from"> {
  const from = parseSource(v.from) ?? (body.trim() ? parseSource({ kind: "page", url: v.url, title: v.title ?? v.label }) : null);
  return from ? { from } : {};
}

/** The sender's word that only the person can see it. Anything but `true` says nothing. */
const privateOf = (v: Record<string, unknown>): Pick<ContextAttachment, "private"> => (v.private === true ? { private: true } : {});

/** A picture another view hands over (Lasso's captured area): a known image type and plain base64 within the size limit, or nothing. */
function imageOf(v: Record<string, unknown>): ContextAttachment | undefined {
  const mediaType = normalizedImageType(str(v.mediaType));
  const data = str(v.data);
  if (!mediaType || !data || data.length > MAX_LAUNCH_IMAGE_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return undefined;
  return { kind: "image", label: label(str(v.title) || v.label, "Image"), text: "", mediaType, data, ...placeOf(v, ""), ...privateOf(v) };
}

/** A PDF another view hands over ("Add from a receipt"): plain base64 within the size limit, or nothing. */
function pdfOf(v: unknown): { name: string; data: string } | undefined {
  if (!isRecord(v) || v.kind !== "file" || v.mediaType !== "application/pdf") return undefined;
  const data = str(v.data);
  return data && data.length <= MAX_LAUNCH_IMAGE_B64 && /^[A-Za-z0-9+/]+={0,2}$/.test(data) ? { name: label(str(v.title) || v.label, "PDF"), data } : undefined;
}

const MAX_COMMAND = 2000, MAX_FOLDER = 4096;
/** Characters that end a line, do something at a prompt, or that a person could not see. */
const UNSEEN = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

/**
 * The command a terminal attachment is about: one line, the folder it ran in and the session's id, each checked, any other field
 * dropped. A command that is not one plain line is dropped whole; it is shown to the person and put at a prompt only on their press.
 */
export function ranOf(v: unknown): RanCommand | undefined {
  if (!isRecord(v)) return undefined;
  const command = str(v.command).trim(), cwd = str(v.cwd), session = str(v.session);
  if (!command || command.length > MAX_COMMAND || UNSEEN.test(command)) return undefined;
  return {
    command,
    ...(cwd && cwd.length <= MAX_FOLDER && !UNSEEN.test(cwd) ? { cwd } : {}),
    ...(AGENT_REF.test(session) ? { session } : {}),
  };
}

/**
 * What the sender of an `ask.agent` can take back: `reply: { intent, ref? }` of its data, with the sender the host stamped. Only the
 * intents known here; it stays with what came along, so an answer is offered back only in the chat that got it.
 */
export function replyOf(v: unknown, from: unknown): ReplyTo | undefined {
  if (!isRecord(v) || v.intent !== COMMIT_MESSAGE || typeof from !== "string" || !/^[A-Za-z0-9._-]{1,128}$/.test(from)) return undefined;
  const ref = str(v.ref);
  return { app: from, intent: COMMIT_MESSAGE, ...(AGENT_REF.test(ref) ? { ref } : {}) };
}

function attachmentOf(v: unknown): ContextAttachment | undefined {
  if (!isRecord(v)) return undefined;
  if (v.kind === "image") return imageOf(v);
  const body = str(v.text), url = str(v.url);
  const text = url ? `URL: ${url}${body ? `\n\n${body}` : ""}` : body;
  if (!text.trim()) return undefined;
  const kind = KINDS.includes(v.kind as ContextAttachment["kind"]) ? (v.kind as ContextAttachment["kind"]) : "text";
  const fallback = kind === "page" ? "This page" : kind === "terminal" ? "Terminal output" : kind === "file" ? "File" : "Context";
  const ran = kind === "terminal" ? ranOf(v.ran) : undefined;
  const part = ASKED_PARTS.find((x) => x === v.part);
  return { kind, label: label(str(v.title) || v.label, fallback), text: text.slice(0, MAX_ATTACHMENT_TEXT), ...provenance(url, body), ...placeOf(v, body), ...privateOf(v), ...(ran ? { ran } : {}), ...(part ? { part } : {}) };
}

/** `{url, title, text}` from the Browser as one page attachment. The URL leads the text so the model can cite it. */
function pageAttachment(v: unknown): ContextAttachment | undefined {
  if (!isRecord(v)) return undefined;
  const url = str(v.url);
  const title = str(v.title).trim();
  const body = str(v.text);
  if (!body.trim() && !url) return undefined;
  const head = [title ? `Title: ${title}` : "", url ? `URL: ${url}` : ""].filter(Boolean).join("\n");
  return {
    kind: "page",
    label: label(title, hostOf(url) || "This page"),
    text: (head ? `${head}\n\n${body}` : body).slice(0, MAX_ATTACHMENT_TEXT),
    ...provenance(url, body),
    ...placeOf(v, body),
    ...privateOf(v),
  };
}

/** Where shared words came from, as the sender said it: a source of its own, or the page or PDF named beside the words. */
const sharedFrom = (d: Record<string, unknown>): SourceRef | null =>
  parseSource(d.from) ?? parseSource({ kind: "page", url: d.url, title: d.sourceTitle ?? d.title }) ?? parseSource({ kind: "document", path: d.path, page: d.page, title: d.sourceTitle });

/** The thing the sender says to open again (`data.back`), as a source. `app` is the sender as the host named it, never as the data does. */
function backFrom(app: unknown, d: Record<string, unknown>): SourceRef | null {
  const back = parseIntentBack(d.back);
  return back ? sourceOfView(app, back.params, { title: d.title }) : null;
}

/** The app whose own box takes a question to the Agent: what is typed there and sent with Ask is asked, as from the palette. */
const ASKS = "dev.mini.dashboard";

/**
 * Intents (CONTRACT § 3.8) arrive as `{intent, data, from}`. `ask.agent` `{prompt, attachments?: [{kind, title, text?, url?}]}`
 * (and `chat`, one of the Agent's own ids it gave with a command, or "new") is the same hand-off in the intent's words (attachments with only a URL become a line naming it) and waits for the person to send it, except a question they already asked in the
 * Dashboard's box (`asked`, taken only when the host says the Dashboard sent it); `share.url` and
 * `share.text` attach the page or text and leave the question to the person.
 */
function fromIntent(p: Record<string, unknown>): Record<string, unknown> {
  if (typeof p.intent !== "string" || !isRecord(p.data)) return p;
  const d = p.data;
  // "Ask the Agent about it": a shared page or text becomes context; the person writes the question.
  if (p.intent === "share.url") return { page: { url: str(d.url), title: str(d.title), text: str(d.excerpt) }, source: "intent" };
  if (p.intent === "share.text") return { attachments: [{ kind: "text", label: str(d.title) || "Shared text", text: str(d.text), url: d.url, from: sharedFrom(d) ?? backFrom(p.from, d) }], source: "intent" };
  if (p.intent !== "ask.agent") return p;
  // One way back for the whole hand-off: it is the source of each thing that names none of its own.
  const from = backFrom(p.from, d), byCard = p.from === "dev.mini.canvas" && typeof d.bySetup === "string" && AGENT_REF.test(d.bySetup);
  const byApp = d.setup === true && typeof p.from === "string" && AGENT_REF.test(p.from);
  const openCanvas = byApp && d.openCanvas === true, canvas = byApp && (d.canvas === true || openCanvas);
  const chat = typeof d.chat === "string" && AGENT_REF.test(d.chat) ? d.chat : byApp && !openCanvas ? NEW_CHAT : undefined;
  const attachments = from && Array.isArray(d.attachments) ? d.attachments.map((a) => (isRecord(a) && !a.from && !a.url ? { ...a, from } : a)) : d.attachments;
  return {
    prompt: (byCard || byApp) && d.blank === true ? "" : str(d.prompt),
    attachments,
    source: "intent",
    replies: replyOf(d.reply, p.from),
    ...(byApp ? { setupOf: { app: p.from as string, start: startOf(d), ...(canvas ? { canvas: true } : {}), ...(openCanvas ? { openCanvas: true } : {}) } } : {}),
    ...(byCard ? { bySetup: d.bySetup } : {}),
    ...(chat ? { chat } : {}),
    ...(d.asked === true && p.from === ASKS ? { send: true } : {}),
  };
}

/** The boxes, time, controls and stage stops an app's page gives with its start. Which ones exist is the setup's to say. */
function startOf(d: Record<string, unknown>): HarnessStart {
  const fill = isRecord(d.fill) ? Object.fromEntries(Object.entries(d.fill).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1].trim()).slice(0, 12).map(([k, v]) => [k.slice(0, 40), v.slice(0, 4000)])) : {};
  const controls: Record<string, ControlValue> = {};
  if (isRecord(d.controls)) {
    for (const [k, v] of Object.entries(d.controls).slice(0, 12)) {
      const id = k.slice(0, 40);
      if (!id) continue;
      if (typeof v === "boolean") controls[id] = v;
      else if (typeof v === "number" && Number.isFinite(v)) controls[id] = v;
      else if (typeof v === "string" && v.trim()) controls[id] = v.trim().slice(0, 40);
    }
  }
  const stops = Array.isArray(d.stops) ? d.stops.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 8).map((x) => x.trim().slice(0, 40)) : [];
  return {
    ...(Object.keys(fill).length ? { fill } : {}),
    ...(d.minutes === null || (typeof d.minutes === "number" && d.minutes >= 0) ? { minutes: d.minutes as number | null } : {}),
    ...(Object.keys(controls).length ? { controls } : {}),
    ...(stops.length ? { stops } : {}),
  };
}

/** Hand-offs that are only ever a draft for the person to read and send: `send` is ignored for these. */
export const DRAFT_ONLY: ReadonlySet<string> = new Set(["customs", "cable", "ink", "seam", "tide", "project", "elsewhere"]);

function elsewhereOf(p: Record<string, unknown>, prefill: string): Elsewhere | undefined {
  if (p.source !== "elsewhere" || !prefill.trim() || typeof p.crossing !== "string" || !CROSSING_ID.test(p.crossing)) return undefined;
  const project = isRecord(p.data) ? str(p.data.project) : "";
  return { id: p.crossing, project: AGENT_REF.test(project) ? project : "" };
}

/** Read the launch hand-off from view params (or a `view.params` command). Never throws. */
export function parseLaunch(params: unknown): Launch {
  const p = fromIntent(isRecord(params) ? params : {});
  const prefill = (str(p.prefill) || str(p.prompt) || str(p.text)).slice(0, MAX_PREFILL);
  const attachments: ContextAttachment[] = [];
  const pdfs = Array.isArray(p.attachments) ? p.attachments.map(pdfOf).filter((x) => !!x).slice(0, MAX_ATTACHMENTS) : [];
  // Set by `fromIntent` alone: params that say it themselves are no hand-off of an app.
  const reply = p !== params ? (p.replies as ReplyTo | undefined) : undefined;
  const page = pageAttachment(p.page);
  if (page) attachments.push(page);
  if (Array.isArray(p.attachments)) {
    for (const raw of p.attachments) {
      const a = attachmentOf(raw);
      if (a) attachments.push(reply ? { ...a, reply } : a);
    }
  }
  const source = typeof p.source === "string" && p.source ? p.source.slice(0, 32) : undefined;
  const mode = LAUNCH_MODES.includes(p.mode as Mode) ? (p.mode as Mode) : undefined;
  const recipe = typeof p.recipe === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(p.recipe) ? p.recipe : undefined;
  // Customs (labs): a question the person took to another Room arrives as a draft only, whatever else the params say; so
  // does what a patch cable carried (labs, core/cable.ts) and a block the person circled with a pen (Circle it, labs).
  // Sources gathered elsewhere come with no question, so there is nothing to send yet.
  const askedIn = attachments.length ? parseAskedIn(p.askedIn) : null;
  // What came as a PDF is still to be read, so the message waits for the person.
  const send = !askedIn && !pdfs.length && !DRAFT_ONLY.has(source ?? "") && (p.send === true || (source === "palette" && !!prefill.trim()));
  // Customs, round fifty-nine: a fresh start carries nothing at all, whatever else the params say.
  const crossing = crossingOf(p, prefill), elsewhere = elsewhereOf(p, prefill);
  if (crossing?.fresh) return { prefill: "", attachments: [], send: false, source, crossing };
  // Only the intent names a chat of its own; it stays a draft there.
  const chat = source === "intent" && typeof p.chat === "string" && AGENT_REF.test(p.chat) ? p.chat : undefined;
  // Set by `fromIntent` alone, as `replies` is: the host names the sender there.
  const setupOf = p !== params ? (p.setupOf as Launch["setupOf"]) : undefined, bySetup = p !== params ? (p.bySetup as string | undefined) : undefined;
  const task = source === "teamboard" ? readTaskWords(p.task) : undefined;
  const taken = attachments.slice(0, MAX_ATTACHMENTS).map(({ part, ...a }) => (askedIn ? { ...a, askedIn, ...(part ? { part } : {}) } : a));
  return { prefill, attachments: taken, ...(pdfs.length ? { pdfs } : {}), send: send && !chat && !bySetup, ...(askedIn ? { askedIn } : {}), source, ...(chat ? { chat } : {}), ...(task ? { task } : {}), ...(setupOf ? { setupOf } : {}), ...(bySetup ? { bySetup } : {}), ...(mode ? { mode } : {}), ...(recipe ? { recipe } : {}), ...(crossing ? { crossing } : {}), ...(elsewhere ? { elsewhere } : {}) };
}

/** A run id or a sub-agent's id as view params may carry it: printable, with no spaces, and bounded. */
const AGENT_REF = /^[\x21-\x7e]{1,200}$/;

/** What `agents: "1"` asks the chat view to show: the Agents list (of `runId`, when named) or the sub-agent `id` of that run. */
export interface AgentsLaunch { runId?: string; id?: string }

/**
 * Read the Agents hand-off from view params: `agents: "1"`, with `agentRun` (the run whose sub-agents to list) and
 * `agentId` (one of them, which needs `agentRun`). All flat strings. Undefined when it is not asked for, or when any of
 * it is malformed: a hand-off is not half taken. Never throws.
 */
export function parseAgentsLaunch(params: unknown): AgentsLaunch | undefined {
  if (!isRecord(params) || params.agents !== "1") return undefined;
  const { agentRun, agentId } = params;
  if (agentRun !== undefined && !(typeof agentRun === "string" && AGENT_REF.test(agentRun))) return undefined;
  if (agentId !== undefined && !(typeof agentId === "string" && AGENT_REF.test(agentId) && agentRun !== undefined)) return undefined;
  return { ...(agentRun !== undefined ? { runId: agentRun } : {}), ...(agentId !== undefined ? { id: agentId } : {}) };
}

/** The view params that open a chat on its Agents tab (`parseAgentsLaunch` reads them back). */
export function agentsLaunchParams(conversationId: string, runId?: string, id?: string): Record<string, string> {
  return { conversationId, agents: "1", ...(runId ? { agentRun: runId, ...(id ? { agentId: id } : {}) } : {}) };
}

/** True when the params carry something to act on (a prompt or context), so the Agent should start a fresh chat for it. */
export const hasLaunch = (l: Launch) => !!l.prefill.trim() || l.attachments.length > 0 || !!l.pdfs?.length || !!l.crossing || !!l.setupOf || !!l.bySetup;

/** Keep different captured passages, even from the same address. Identical replays keep their original position. What takes the place of a private chip is private too. */
export function mergeAttachments(cur: ContextAttachment[], add: ContextAttachment[]): ContextAttachment[] {
  const captured = (a: ContextAttachment) => (a.kind === "page" && !!a.url) || (a.kind !== "image" && !!a.from);
  const out = cur.filter((c) => captured(c) || !add.some((a) => !captured(a) && a.kind === c.kind && a.label === c.label));
  for (const a of add) {
    const same = captured(a) ? out.findIndex((b) => b.kind === a.kind && b.url === a.url && b.label === a.label && b.text === a.text && b.excerpt === a.excerpt) : -1;
    if (same >= 0) {
      // The same words again: the chip there stays, and takes the mark when only the new one has it.
      const had = out[same];
      if (had && a.private && !had.private) out[same] = { ...had, private: true };
      continue;
    }
    const was = !a.private && !captured(a) && cur.some((c) => c.private && !captured(c) && c.kind === a.kind && c.label === a.label);
    out.push(was ? { ...a, private: true } : a);
  }
  return out.slice(-MAX_ATTACHMENTS);
}

/** A short disambiguator for identically named page attachments; it is never used as identity. */
export function attachmentDisplayName(items: readonly ContextAttachment[], index: number, showSample = false): string {
  const a = items[index];
  if (!a) return "";
  if (a.kind !== "page" || !items.some((b, i) => i !== index && b.kind === "page" && b.label === a.label)) return a.label;
  const numbered = `${a.label} · ${index + 1}`;
  // Review/audit metadata gets a number, never raw source text. Only the local composer asks for a sample.
  if (!showSample) return numbered;
  const source = (a.excerpt || "").replace(/\s+/g, " ").trim();
  const sample = source.length > 42 ? `${source.slice(0, 42)}…` : source;
  return sample ? `${numbered}: ${sample}` : numbered;
}
