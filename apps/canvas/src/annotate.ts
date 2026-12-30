// Comments to the Agent (Labs, `labsAnnotate`, off by default): a comment pinned on one shape goes to the Agent now,
// waits in a private numbered queue, or rides along as context in the Agent's chat. The pure rules live here: which key
// does what, what a shape is called, the words and the hand-off params the Agent gets (apps/agent/src/core/launch.ts),
// and the queue kept in this person's `storage.kv`, never in the board's shared rooms. The view is AnnotateLayer.tsx.
import { MORE_KINDS, MORE_SHAPES } from "./moreShapes";
import { kindName } from "./kinds";
import { SHAPE_KINDS, isShapeId, textOf, type KnownShape, type Rect, type ShapeId, type ShapeKind } from "./model";
import { cutText } from "./textLayout";

/** The Canvas app's own Labs switch (manifest setting `labsAnnotate`): only an explicit `true` turns it on. */
export const annotateLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsAnnotate === true;

export const MAX_ANNOTATION = 2000;
export const MAX_QUEUE = 20;
const MAX_LABEL = 40;
/** The Agent bounds what a hand-off brings (launch.ts `MAX_PREFILL`, `MAX_ATTACHMENT_TEXT`, a 60 character chip). */
const MAX_PROMPT = 20_000, MAX_ATTACHMENT = 40_000, MAX_TITLE = 60;

export type Action = "now" | "queue" | "chat";

/** Enter sends now, ⌘/Ctrl+Enter queues, ⇧⌘/⇧Ctrl+Enter adds to the Agent's chat; Shift+Enter alone is a new line. */
export function keyAction(e: { key: string; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; isComposing?: boolean }): Action | null {
  // An input method still composing uses Enter to pick its candidate: never a send.
  if (e.key !== "Enter" || e.isComposing || e.altKey) return null;
  const mod = !!(e.metaKey || e.ctrlKey);
  if (mod) return e.shiftKey ? "chat" : "queue";
  return e.shiftKey ? null : "now";
}

const NOUN: Partial<Record<ShapeKind, string>> = {
  rect: "rectangle", ellipse: "ellipse", text: "text", frame: "frame", diamond: "diamond", pill: "pill", hexagon: "hexagon",
  cylinder: "cylinder", sticky: "sticky note", table: "table", icon: "icon", sticker: "sticker", drawing: "drawing", connector: "connector",
  // The library's shapes go by their own names ("arrow right").
  ...Object.fromEntries(MORE_KINDS.map((k) => [k, MORE_SHAPES[k].name.toLowerCase()])),
};
/** The noun for a kind; a kind this build does not know is just "shape". */
const nounOf = (kind: string): string => (Object.hasOwn(NOUN, kind) ? NOUN[kind as ShapeKind] ?? "shape" : "shape");

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/**
 * What a comment calls its shape: its own text, else a frame's name, else its kind. A kind this build does not know has
 * no text it can vouch for, so it is called by its kind.
 */
export function shapeLabel(s: { kind: string; text?: unknown }, frameName?: string): string {
  const own = oneLine(textOf(s) ?? "");
  if (own) return clip(own, MAX_LABEL);
  if (s.kind === "frame" && frameName?.trim()) return clip(oneLine(frameName), MAX_LABEL);
  return kindName(s.kind);
}

/**
 * The shape a comment is about, as it was (or is) on the canvas: `rect` is in canvas units, rounded. `frame` names the frame
 * it sits in (not set for a frame itself or a shape on the open canvas), so the Agent knows which part of the board it is.
 */
export interface Target { shape: ShapeId; label: string; kind: ShapeKind; rect: Rect; text?: string; frame?: string }

export function target(id: ShapeId, s: Pick<KnownShape, "kind" | "text">, bounds: Rect, frameName?: string, inFrame?: string): Target {
  const text = cutText(textOf(s)?.trim() ?? "", MAX_ANNOTATION) || undefined;
  const frame = inFrame?.trim() ? clip(oneLine(inFrame), MAX_LABEL) : undefined;
  return {
    shape: id, label: shapeLabel(s, frameName), kind: s.kind,
    rect: { x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) },
    ...(text ? { text } : {}), ...(frame ? { frame } : {}),
  };
}

/** "the "Event heading" text", "Frame 2", "a rectangle": the shape as a sentence names it. */
export function targetPhrase(t: Pick<Target, "label" | "kind">): string {
  if (t.label === kindName(t.kind)) return `${t.kind === "ellipse" ? "an" : "a"} ${nounOf(t.kind)}`;
  if (t.kind === "frame" && /^Frame \d+$/.test(t.label)) return t.label;
  return `the "${t.label}" ${nounOf(t.kind)}`;
}

/** The shape's details for the Agent: what it is, where, how big, the frame it sits in, and the text it holds. */
export function shapeDetails(t: Target): string {
  const { x, y, w, h } = t.rect;
  const lines = [`${kindName(t.kind)} "${t.label}" at x ${x}, y ${y}, ${w} × ${h} (canvas units)`];
  if (t.frame) lines.push(`In ${t.frame}`);
  if (t.text) lines.push(`Text: ${t.text}`);
  return lines.join("\n");
}

const AGENT = { app: "dev.mini.agent", view: "panel", slot: "sidebar-panel" } as const;
export interface TextAttachment { kind: "text"; title: string; text: string }
/** A picture of the board around the shapes (boardPicture.ts), in the shape the Agent's launch takes. */
export interface ImageAttachment { kind: "image"; title: string; mediaType: "image/png"; data: string }
export interface Picture { mediaType: "image/png"; data: string }
/** The Agent takes a handed-over picture of up to 4 MB (launch.ts `MAX_LAUNCH_IMAGE_B64`). */
export const MAX_PICTURE_B64 = Math.ceil((4 * 1024 * 1024) / 3) * 4;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/**
 * `mini.ui.openView` options for the Agent's panel in the sidebar (as Voice opens it), so the canvas keeps its pane.
 * No `mode`: a hand-off runs in whatever mode the person chose for the Agent.
 */
export interface AgentLaunch {
  app: "dev.mini.agent"; view: "panel"; slot: "sidebar-panel";
  /** The shapes' details first, then the picture and overflow comments when present. */
  params: { source: "canvas"; attachments: [TextAttachment, ...(TextAttachment | ImageAttachment)[]]; prompt?: string; send?: true };
}

const attachment = (title: string, text: string): TextAttachment => ({ kind: "text", title: clip(title, MAX_TITLE), text: cutText(text, MAX_ATTACHMENT) });
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A picture fit to hand over: plain base64 PNG within the Agent's limit, or nothing (and the hand-off goes without it). */
export function pictureAttachment(title: string, p: Picture | null | undefined): ImageAttachment | null {
  if (p?.mediaType !== "image/png" || !p.data || p.data.length > MAX_PICTURE_B64 || !BASE64.test(p.data)) return null;
  return { kind: "image", title: clip(title, MAX_TITLE), mediaType: "image/png", data: p.data };
}

const PICTURE_ONE = "The picture shows this part of the board, with the shape outlined.";
const PICTURE_MANY = "The picture shows this part of the board, with each shape outlined and marked with its number.";

/** The details, then the picture when there is one, with a line in the details that says what the picture marks. */
function withPicture(details: TextAttachment, image: ImageAttachment | null, marks: string): [TextAttachment] | [TextAttachment, ImageAttachment] {
  return image ? [{ ...details, text: cutText(`${details.text}\n\n${marks}`, MAX_ATTACHMENT) }, image] : [details];
}

/** Send one comment now: the comment, phrased with its shape, sent at once with the shape's details and a picture of it attached. */
export function launchNow(t: Target, comment: string, picture?: Picture | null): AgentLaunch {
  const prompt = cutText(`On my canvas, about ${targetPhrase(t)}: ${comment.trim()}`, MAX_PROMPT);
  const image = pictureAttachment(`Canvas picture · ${t.label}`, picture);
  return { ...AGENT, params: { prompt, send: true, source: "canvas", attachments: withPicture(attachment(`Canvas · ${t.label}`, shapeDetails(t)), image, PICTURE_ONE) } };
}


/**
 * Add one comment to the Agent's chat as context: no `prompt` and no `send`, so what the person is typing to the Agent stays
 * theirs. The title carries the start of the comment, because the Agent folds two chips with the same title into one.
 */
export function launchChat(t: Target, comment: string, picture?: Picture | null): AgentLaunch {
  const text = `Comment on my canvas, about ${targetPhrase(t)}: ${comment.trim()}\n\n${shapeDetails(t)}`;
  const image = pictureAttachment(`Canvas picture · ${t.label}: ${oneLine(comment)}`, picture);
  return { ...AGENT, params: { source: "canvas", attachments: withPicture(attachment(`Canvas · ${t.label}: ${oneLine(comment)}`, text), image, PICTURE_ONE) } };
}

/**
 * Several queued comments as one message: a numbered list, with every shape's details in one attachment and, when there is
 * one, a picture whose marks carry the same numbers as the list.
 */
export function launchQueued(items: readonly Pick<Annotation, "text" | "label" | "kind" | "rect" | "shape" | "shapeText" | "frame">[], picture?: Picture | null): AgentLaunch {
  const ts = items.map((a) => ({ t: { shape: a.shape, label: a.label, kind: a.kind, rect: a.rect, ...(a.shapeText ? { text: a.shapeText } : {}), ...(a.frame ? { frame: a.frame } : {}) }, text: a.text.trim() }));
  const lines = ts.map(({ t, text }, i) => `${i + 1}. ${sentence(`about ${targetPhrase(t)}`)}: ${text}`);
  const header = "Comments on my canvas:";
  let prompt = [header, ...lines].join("\n");
  let remaining: TextAttachment | undefined;
  if (prompt.length > MAX_PROMPT) {
    const more = "\nRead the rest of the numbered comments in the Canvas · remaining comments attachment.";
    let fit = 0;
    prompt = header;
    while (fit < lines.length && prompt.length + 1 + (lines[fit] as string).length + more.length <= MAX_PROMPT) {
      prompt += `\n${lines[fit++]}`;
    }
    prompt += more;
    // A bounded Canvas queue fits the remainder in one attachment once the prompt has taken the first whole comments.
    remaining = attachment("Canvas · remaining comments", lines.slice(fit).join("\n"));
  }
  const details = ts.map(({ t }, i) => `${i + 1}. ${shapeDetails(t).replace(/\n/g, "\n   ")}`).join("\n");
  const n = ts.length;
  const image = pictureAttachment(`Canvas picture · ${n} ${n === 1 ? "shape" : "shapes"}`, picture);
  const attachments: AgentLaunch["params"]["attachments"] = withPicture(
    attachment(`Canvas · ${n} ${n === 1 ? "shape" : "shapes"}`, `The shapes these comments are about, in order:\n\n${details}`),
    image, n === 1 ? PICTURE_ONE : PICTURE_MANY,
  );
  if (remaining) attachments.push(remaining);
  return {
    ...AGENT,
    params: {
      prompt, send: true, source: "canvas",
      attachments,
    },
  };
}

// ---- the queue: private to this person, one per board, kept on this device

export interface Annotation {
  id: string;
  /** Its pin's number: 1, 2, 3 in the order they were queued, renumbered when one leaves. */
  n: number;
  shape: ShapeId;
  label: string;
  kind: ShapeKind;
  rect: Rect;
  /** The comment. */
  text: string;
  /** The shape's own text when it was queued. */
  shapeText?: string;
  /** The frame the shape sat in when it was queued. */
  frame?: string;
  created: number;
  checked: boolean;
}

/** Where a board's queue is kept: one key per board (the room's scope) and person, in this workspace's `storage.kv`. */
export const queueKey = (board: string, person: string, copyRoom?: string) =>
  `canvas-annotate:v1:${JSON.stringify(copyRoom ? [board, person, copyRoom] : [board, person])}`;

export const renumber = (q: readonly Annotation[]): Annotation[] => q.map((a, i) => (a.n === i + 1 ? a : { ...a, n: i + 1 }));

/** Queue a comment, checked. `null` when the queue is full (MAX_QUEUE) or the comment is empty. */
export function enqueue(q: readonly Annotation[], t: Target, text: string, id: string, created: number): Annotation[] | null {
  const body = cutText(text.trim(), MAX_ANNOTATION);
  if (!body || q.length >= MAX_QUEUE) return null;
  const a: Annotation = {
    id, n: q.length + 1, shape: t.shape, label: t.label, kind: t.kind, rect: t.rect, text: body,
    ...(t.text ? { shapeText: t.text } : {}), ...(t.frame ? { frame: t.frame } : {}), created, checked: true,
  };
  return renumber([...q, a]);
}

export const toggle = (q: readonly Annotation[], id: string): Annotation[] => q.map((a) => (a.id === id ? { ...a, checked: !a.checked } : a));
export const removeIds = (q: readonly Annotation[], ids: readonly string[]): Annotation[] => renumber(q.filter((a) => !ids.includes(a.id)));

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const isRect = (r: unknown): r is Rect => !!r && typeof r === "object" && ["x", "y", "w", "h"].every((k) => finite((r as Record<string, unknown>)[k]));

/** One stored annotation, or `null` when anything about it is off. */
function readAnnotation(v: unknown): Annotation | null {
  if (!v || typeof v !== "object") return null;
  const a = v as Record<string, unknown>;
  if (typeof a.id !== "string" || !a.id || a.id.length > 64 || !isShapeId(a.shape) || !SHAPE_KINDS.includes(a.kind as ShapeKind)) return null;
  if (typeof a.label !== "string" || !a.label.trim() || a.label.length > MAX_LABEL + 1 || !isRect(a.rect) || !finite(a.created)) return null;
  if (typeof a.text !== "string" || !a.text.trim() || a.text.length > MAX_ANNOTATION) return null;
  if (a.shapeText !== undefined && (typeof a.shapeText !== "string" || a.shapeText.length > MAX_ANNOTATION)) return null;
  const { x, y, w, h } = a.rect;
  const frame = typeof a.frame === "string" && a.frame.trim() && a.frame.length <= MAX_LABEL + 1 ? a.frame : undefined;
  return {
    id: a.id, n: 0, shape: a.shape, label: a.label, kind: a.kind as ShapeKind, rect: { x, y, w, h }, text: a.text,
    ...(typeof a.shapeText === "string" && a.shapeText ? { shapeText: a.shapeText } : {}), ...(frame ? { frame } : {}),
    created: a.created, checked: a.checked !== false,
  };
}

/** The queue as stored (`{v: 1, items}`): malformed entries and repeated ids are dropped, at most MAX_QUEUE kept, numbered again. */
export function readQueue(raw: unknown): Annotation[] {
  if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 1) return [];
  const items = (raw as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const out: Annotation[] = [], seen = new Set<string>();
  for (const v of items) {
    const a = readAnnotation(v);
    if (!a || seen.has(a.id)) continue;
    seen.add(a.id);
    out.push(a);
    if (out.length >= MAX_QUEUE) break;
  }
  return renumber(out);
}

export const storedQueue = (q: readonly Annotation[]) => ({ v: 1 as const, items: q });
