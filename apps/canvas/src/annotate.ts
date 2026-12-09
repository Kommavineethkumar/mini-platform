// Comments to the Agent (Labs, `labsAnnotate`, off by default): a comment pinned on one shape goes to the Agent now,
// waits in a private numbered queue, or rides along as context in the Agent's chat. The pure rules live here: which key
// does what, what a shape is called, the words and the hand-off params the Agent gets (apps/agent/src/core/launch.ts),
// and the queue kept in this person's `storage.kv`, never in the board's shared rooms. The view is AnnotateLayer.tsx.
import { SHAPE_KINDS, isShapeId, type Rect, type Shape, type ShapeId, type ShapeKind } from "./model";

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

const KIND_NAME: Record<ShapeKind, string> = { rect: "Rectangle", ellipse: "Ellipse", text: "Text", frame: "Frame" };
const NOUN: Record<ShapeKind, string> = { rect: "rectangle", ellipse: "ellipse", text: "text", frame: "frame" };

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** What a comment calls its shape: its own text, else a frame's name, else its kind. */
export function shapeLabel(s: Pick<Shape, "kind" | "text">, frameName?: string): string {
  const own = oneLine(s.text ?? "");
  if (own) return clip(own, MAX_LABEL);
  if (s.kind === "frame" && frameName?.trim()) return clip(oneLine(frameName), MAX_LABEL);
  return KIND_NAME[s.kind];
}

/** The shape a comment is about, as it was (or is) on the canvas: `rect` is in canvas units, rounded. */
export interface Target { shape: ShapeId; label: string; kind: ShapeKind; rect: Rect; text?: string }

export function target(id: ShapeId, s: Pick<Shape, "kind" | "text">, bounds: Rect, frameName?: string): Target {
  const text = s.text?.trim() ? s.text.trim().slice(0, MAX_ANNOTATION) : undefined;
  return {
    shape: id, label: shapeLabel(s, frameName), kind: s.kind,
    rect: { x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) },
    ...(text ? { text } : {}),
  };
}

/** "the "Event heading" text", "Frame 2", "a rectangle": the shape as a sentence names it. */
export function targetPhrase(t: Pick<Target, "label" | "kind">): string {
  if (t.label === KIND_NAME[t.kind]) return `${t.kind === "ellipse" ? "an" : "a"} ${NOUN[t.kind]}`;
  if (t.kind === "frame" && /^Frame \d+$/.test(t.label)) return t.label;
  return `the "${t.label}" ${NOUN[t.kind]}`;
}

/** The shape's details for the Agent: what it is, where, how big, and the text it holds. */
export function shapeDetails(t: Target): string {
  const { x, y, w, h } = t.rect;
  const lines = [`${KIND_NAME[t.kind]} "${t.label}" at x ${x}, y ${y}, ${w} × ${h} (canvas units)`];
  if (t.text) lines.push(`Text: ${t.text}`);
  return lines.join("\n");
}

const AGENT = { app: "dev.mini.agent", view: "panel", slot: "sidebar-panel" } as const;
export interface TextAttachment { kind: "text"; title: string; text: string }
/**
 * `mini.ui.openView` options for the Agent's panel in the sidebar (as Voice opens it), so the canvas keeps its pane.
 * No `mode`: a hand-off runs in whatever mode the person chose for the Agent.
 */
export interface AgentLaunch {
  app: "dev.mini.agent"; view: "panel"; slot: "sidebar-panel";
  params: { source: "canvas"; attachments: TextAttachment[]; prompt?: string; send?: true };
}

const attachment = (title: string, text: string): TextAttachment => ({ kind: "text", title: clip(title, MAX_TITLE), text: text.slice(0, MAX_ATTACHMENT) });
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Send one comment now: the comment, phrased with its shape, sent at once with the shape's details attached. */
export function launchNow(t: Target, comment: string): AgentLaunch {
  const prompt = `On my canvas, about ${targetPhrase(t)}: ${comment.trim()}`.slice(0, MAX_PROMPT);
  return { ...AGENT, params: { prompt, send: true, source: "canvas", attachments: [attachment(`Canvas · ${t.label}`, shapeDetails(t))] } };
}

/**
 * Add one comment to the Agent's chat as context: no `prompt` and no `send`, so what the person is typing to the Agent stays
 * theirs. The title carries the start of the comment, because the Agent folds two chips with the same title into one.
 */
export function launchChat(t: Target, comment: string): AgentLaunch {
  const text = `Comment on my canvas, about ${targetPhrase(t)}: ${comment.trim()}\n\n${shapeDetails(t)}`;
  return { ...AGENT, params: { source: "canvas", attachments: [attachment(`Canvas · ${t.label}: ${oneLine(comment)}`, text)] } };
}

/** Several queued comments as one message: a numbered list, with every shape's details in one attachment. */
export function launchQueued(items: readonly Pick<Annotation, "text" | "label" | "kind" | "rect" | "shape" | "shapeText">[]): AgentLaunch {
  const ts = items.map((a) => ({ t: { shape: a.shape, label: a.label, kind: a.kind, rect: a.rect, ...(a.shapeText ? { text: a.shapeText } : {}) }, text: a.text.trim() }));
  const prompt = ["Comments on my canvas:", ...ts.map(({ t, text }, i) => `${i + 1}. ${sentence(`about ${targetPhrase(t)}`)}: ${text}`)].join("\n").slice(0, MAX_PROMPT);
  const details = ts.map(({ t }, i) => `${i + 1}. ${shapeDetails(t).replace(/\n/g, "\n   ")}`).join("\n");
  const n = ts.length;
  return {
    ...AGENT,
    params: { prompt, send: true, source: "canvas", attachments: [attachment(`Canvas · ${n} ${n === 1 ? "shape" : "shapes"}`, `The shapes these comments are about, in order:\n\n${details}`)] },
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
  created: number;
  checked: boolean;
}

/** Where a board's queue is kept: one key per board (the room's scope) and person, in this workspace's `storage.kv`. */
export const queueKey = (board: string, person: string) => `canvas-annotate:v1:${JSON.stringify([board, person])}`;

export const renumber = (q: readonly Annotation[]): Annotation[] => q.map((a, i) => (a.n === i + 1 ? a : { ...a, n: i + 1 }));

/** Queue a comment, checked. `null` when the queue is full (MAX_QUEUE) or the comment is empty. */
export function enqueue(q: readonly Annotation[], t: Target, text: string, id: string, created: number): Annotation[] | null {
  const body = text.trim().slice(0, MAX_ANNOTATION);
  if (!body || q.length >= MAX_QUEUE) return null;
  const a: Annotation = { id, n: q.length + 1, shape: t.shape, label: t.label, kind: t.kind, rect: t.rect, text: body, ...(t.text ? { shapeText: t.text } : {}), created, checked: true };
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
  return {
    id: a.id, n: 0, shape: a.shape, label: a.label, kind: a.kind as ShapeKind, rect: { x, y, w, h }, text: a.text,
    ...(typeof a.shapeText === "string" && a.shapeText ? { shapeText: a.shapeText } : {}),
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
