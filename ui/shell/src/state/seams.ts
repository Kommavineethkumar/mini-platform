// Living seams (docs/design/mini-vision/shell.html#living-seams, BUILD.md row 10), the pure model: a session log of what
// crossed from one pane to another. An entry names where it came from and where it went (the app, and the pane's layout
// item when the shell knows it), how it crossed and what kind of thing it was. It never holds what was moved: no text,
// no address, no file name. The log is capped, and `seamPairs` folds it into one row per pair of panes for the drawn
// seam. The session store that fills it behind the lab switch is seamsSession.ts.
import { parseSeamLanding, parseSeamPlace, type SeamPlace } from "@mini/types/seam";

/**
 * How a thing crossed: pasted, dropped, sent with an intent (share, open with, ask the Agent), carried by a patch cable,
 * moved by the Agent itself (round thirty-one: it called an action of the app in the other pane, seamsAgent.ts), or quoted
 * with its source on the person's press in the Lasso card (round thirty-seven, seamQuote.ts).
 */
export type SeamKind = "paste" | "drop" | "share" | "cable" | "agent" | "quote";
/**
 * What kind of thing crossed. Only the kind is kept, never the thing. The Agent's own crossings are a `change` it made in the
 * other pane's app (an action that writes on this device) or a `read` it took out of it (an action that only reads). A
 * `carry` (round forty-three, seamsAgent.ts) runs between two app panes: in one run the Agent read from the app of one pane
 * and then changed the app of another. It names what the Agent did on each side, never that anything in particular moved.
 */
export type SeamContent = "text" | "link" | "file" | "image" | "change" | "read" | "carry";
/** How the person let an Agent crossing run: a yes they gave to that one call, or a rule they set. */
export type SeamApproval = "once" | "rule";

/** One side of a seam: an app, and the pane (layout item id) when the shell knows which one. */
export interface SeamEnd { app: string; item?: string }

/**
 * One crossing. `place` is where in the source app it was lifted, when that app said (`mini.seam.place`, ids only, checked by
 * `parseSeamPlace`): the app's own view params, handed back only to that pane on the person's "Go to where it came from".
 */
export interface Seam {
  from: SeamEnd; to: SeamEnd; kind: SeamKind; content: SeamContent; at: number; place?: SeamPlace;
  /**
   * Where the receiving app put it, when that app said it can take it back out (`seam.crossed` `landing`, a token, ids only).
   * The ledger offers Undo for it; only the person's press sends the receiving pane `seam.undo { landing }`.
   */
  landing?: string;
  /** The receiving app took it back out on the person's Undo. */
  undone?: true;
  /**
   * The source app's token for what was lifted (`seam.lifted` `source`, ids only), when it can tell that it changed there since.
   * `changed` is set when it said so (`seam.changed`) and cleared once the person took the change.
   */
  source?: string;
  changed?: true;
  /** An Agent crossing only: the id of the action it called in the other pane's app (an id, never its input or output). */
  action?: string;
  /** An Agent crossing only: how the person let it run, when they did (a yes to that call, or a rule they set). */
  approval?: SeamApproval;
  /** A `carry` only: the id of the action the Agent read with in the app it came from (`action` is the change it then made). */
  readAction?: string;
  /**
   * A `cable` crossing only: the id Patch cables gave that crossing in its own list (cablesStore.ts), an id and never the words.
   * The ledger offers Undo for it while that list still holds it as landed; the press goes through the cable's own Undo.
   */
  cable?: string;
}

/** One pair of panes, either way round: `a` and `b` in a fixed order, and how often each way. */
export interface SeamPair {
  key: string;
  a: SeamEnd;
  b: SeamEnd;
  /** Crossings both ways. */
  count: number;
  aToB: number;
  bToA: number;
  /** When the latest crossing happened (ms since the epoch). */
  lastAt: number;
  kinds: Partial<Record<SeamKind, number>>;
  contents: Partial<Record<SeamContent, number>>;
}

/** The most entries the session keeps; the oldest go first. */
export const SEAM_CAP = 200;

const KINDS: readonly string[] = ["paste", "drop", "share", "cable", "agent", "quote"];
const CONTENTS: readonly string[] = ["text", "link", "file", "image", "change", "read", "carry"];
/** An action id as a manifest declares it ("notes.update.v1"): letters, digits, dots, dashes and underscores only. */
const ACTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;
/** Only the Agent's own crossings carry these two contents, and they carry nothing else. */
const AGENT_CONTENTS: readonly string[] = ["change", "read", "carry"];
const ID_MAX = 200;

const idOk = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= ID_MAX;

/** A clean copy of an end, or null when it names no app. */
export function seamEnd(raw: unknown): SeamEnd | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!idOk(r.app)) return null;
  return idOk(r.item) ? { app: r.app, item: r.item } : { app: r.app };
}

/** A stable key for an end: its app and pane. */
export const endKey = (e: SeamEnd): string => `${e.app}#${e.item ?? ""}`;

/** The key of the pair `x`–`y`, the same either way round. */
export function pairKey(x: SeamEnd, y: SeamEnd): string {
  const kx = endKey(x), ky = endKey(y);
  return kx <= ky ? `${kx}|${ky}` : `${ky}|${kx}`;
}

/**
 * A log entry from its parts, or null when a part is missing or wrong, or when both ends are the same pane (nothing crossed).
 * Fields other than the five named (and a checked `place`) are not copied, so content passed by mistake never reaches the log.
 */
export function makeSeam(raw: { from: unknown; to: unknown; kind: unknown; content: unknown; place?: unknown; landing?: unknown; source?: unknown; action?: unknown; approval?: unknown; readAction?: unknown; cable?: unknown }, at: number): Seam | null {
  const from = seamEnd(raw.from), to = seamEnd(raw.to);
  if (!from || !to || endKey(from) === endKey(to)) return null;
  if (typeof raw.kind !== "string" || !KINDS.includes(raw.kind)) return null;
  if (typeof raw.content !== "string" || !CONTENTS.includes(raw.content)) return null;
  // The Agent's crossings are a change or a read, and a change or a read is only ever the Agent's.
  if ((raw.kind === "agent") !== AGENT_CONTENTS.includes(raw.content)) return null;
  if (!Number.isFinite(at)) return null;
  if (raw.kind === "agent") {
    const s: Seam = { from, to, kind: "agent", content: raw.content as SeamContent, at };
    if (typeof raw.action === "string" && ACTION_ID.test(raw.action)) s.action = raw.action;
    if (raw.approval === "once" || raw.approval === "rule") s.approval = raw.approval;
    if (raw.content === "carry" && typeof raw.readAction === "string" && ACTION_ID.test(raw.readAction)) s.readAction = raw.readAction;
    return s;
  }
  const place = raw.place === undefined ? null : parseSeamPlace(raw.place);
  // A landing only names a place in a pane the shell knows, for a paste or a drop the app reported, or a quote it took.
  const landing = to.item && (raw.kind === "paste" || raw.kind === "drop" || raw.kind === "quote") ? parseSeamLanding(raw.landing) : null;
  // A source only names a lift in a pane the shell knows, for a paste or a drop: it is what a change there is matched by.
  const source = from.item && (raw.kind === "paste" || raw.kind === "drop") ? parseSeamLanding(raw.source) : null;
  // A cable's crossing id names it in the cable's own list, only for a crossing into a pane the shell knows.
  const cable = to.item && raw.kind === "cable" ? parseSeamLanding(raw.cable) : null;
  const s: Seam = { from, to, kind: raw.kind as SeamKind, content: raw.content as SeamContent, at };
  if (place) s.place = place;
  if (cable) s.cable = cable;
  if (landing) s.landing = landing;
  if (source) s.source = source;
  return s;
}

/** `log` with `s` added at the end, keeping the latest `cap`. Never changes `log`. */
export function addSeam(log: readonly Seam[], s: Seam, cap = SEAM_CAP): Seam[] {
  const n = Math.max(1, Math.floor(cap));
  const next = [...log, s];
  return next.length > n ? next.slice(next.length - n) : next;
}

/** One row per pair of panes, the pair crossed most lately first. */
export function seamPairs(log: readonly Seam[]): SeamPair[] {
  const by = new Map<string, SeamPair>();
  for (const s of log) {
    const key = pairKey(s.from, s.to);
    const forward = endKey(s.from) <= endKey(s.to);
    let p = by.get(key);
    if (!p) {
      const [a, b] = forward ? [s.from, s.to] : [s.to, s.from];
      p = { key, a, b, count: 0, aToB: 0, bToA: 0, lastAt: s.at, kinds: {}, contents: {} };
      by.set(key, p);
    }
    p.count++;
    if (forward) p.aToB++; else p.bToA++;
    p.lastAt = Math.max(p.lastAt, s.at);
    p.kinds[s.kind] = (p.kinds[s.kind] ?? 0) + 1;
    p.contents[s.content] = (p.contents[s.content] ?? 0) + 1;
  }
  return [...by.values()].sort((x, y) => y.lastAt - x.lastAt || (x.key < y.key ? -1 : 1));
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const isImageType = (v: unknown): boolean => /^image\//i.test(str(v));
const FILE_EXT = /\.[A-Za-z0-9]{1,8}$/;

/**
 * What kind of thing an intent carries, read from its name and the shape of its data (never kept). A picture wins over a
 * file, a file over a link, and anything else is text.
 */
export function contentOfIntent(intent: string, data: Record<string, unknown>): SeamContent {
  const atts = Array.isArray(data.attachments) ? (data.attachments as unknown[]) : [];
  const attImage = atts.some((a) => !!a && typeof a === "object" && ((a as Record<string, unknown>).kind === "image" || isImageType((a as Record<string, unknown>).mediaType)));
  if (attImage || isImageType(data.mediaType) || isImageType(data.mime) || /(^|\.)image(\.|$)/.test(intent)) return "image";
  const url = str(data.url);
  if (intent.startsWith("share.file") || url.startsWith("file:") || str(data.path) !== "" || (str(data.name) !== "" && FILE_EXT.test(str(data.name)))) return "file";
  if (/^https?:/i.test(url)) return "link";
  return "text";
}

const COUNT_WORD: Record<SeamContent, [string, string]> = {
  text: ["piece of text", "pieces of text"], link: ["link", "links"], file: ["file", "files"], image: ["picture", "pictures"],
  change: ["change by the Agent", "changes by the Agent"], read: ["read by the Agent", "reads by the Agent"],
  carry: ["change by the Agent after a read", "changes by the Agent after a read"],
};

/** "3 links, 1 file": what crossed a pair, most first. */
export function contentsLine(p: Pick<SeamPair, "contents">): string {
  return (Object.entries(p.contents) as [SeamContent, number][])
    .filter(([, n]) => n > 0)
    .sort((x, y) => y[1] - x[1] || CONTENTS.indexOf(x[0]) - CONTENTS.indexOf(y[0]))
    .map(([c, n]) => `${n} ${COUNT_WORD[c][n === 1 ? 0 : 1]}`)
    .join(", ");
}

/** "Browser → Notes: 2 links": a pair in words, with an arrow each way something crossed. */
export function pairLine(p: SeamPair, nameOf: (app: string) => string): string {
  const a = nameOf(p.a.app), b = nameOf(p.b.app);
  const ends = p.aToB && p.bToA ? `${a} ↔ ${b}` : p.aToB ? `${a} → ${b}` : `${b} → ${a}`;
  return `${ends}: ${contentsLine(p)}`;
}
