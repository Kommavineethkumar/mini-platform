// Save to Files (Labs, `labsOutAndBack`): a frame, a selection or the whole board kept in the workspace's files as a picture or as
// slides, and brought up to date later in the same file. This is the part without a screen or a host: what the board showed as one
// short fingerprint, how a kept file stands to it, the words for that, and the record for the book (copies.ts).
//
// The file is the board's, one way: nothing is read back from it. So the only question about it is whether it is still the very
// file Canvas wrote, by the revision Files gave then (`files.made.look.v1`). If it is not, it is never written over.
//
// A selection has no name of its own on the board, so nothing remembers it: it always makes a new file. One frame picked by hand is
// that frame.
import { copyOf, type BoardCopy } from "./copies";
import type { ExportScope } from "./exportScope";
import { scopeIds } from "./exportScope";
import { slidesIn } from "./slides";
import { attached, descendants, isConnector, isOpaque, type BoxShape, type Connector, type Doc, type ShapeId } from "./model";
import { cut } from "./handoff";
import type { Layout } from "./spatial";
import { notesOf } from "./speakerNotes";

export type FileKind = "picture" | "slides";
/** The most Files keeps of one file (`MAX_MADE_BYTES` there), asked here so that a larger one is not sent at all. */
export const MOST_BYTES = 10 * 1024 * 1024;
export const NAME_MAX = 100;

/** One frame picked by hand is that frame, so it is known again whichever way it was chosen. */
export function fileScope(doc: Doc, scope: ExportScope): ExportScope {
  const [only] = scope.kind === "selection" && scope.ids.length === 1 ? scope.ids : [];
  return only && doc.get(only)?.kind === "frame" ? { kind: "frame", id: only } : scope;
}
/** What a record of this scope is about: a frame, null for the board, or nothing at all for a selection. */
export const recordFrame = (scope: ExportScope): ShapeId | null | undefined => (scope.kind === "frame" ? scope.id : scope.kind === "board" ? null : undefined);

// ------------------------------------------------------------------ what the board showed

/** The fields of a shape that a picture or a slide shows. The rest (where it came from, the app it became) is not drawn into one. */
const BOX_FIELDS = ["kind", "x", "y", "w", "h", "rot", "fill", "stroke", "text", "mind", "clip", "notInApp", "card"] as const;
const LINE_FIELDS = ["route", "fromHead", "toHead", "stroke", "line", "text", "cable"] as const;
/** How a shape is drawn when it is not plain (drawStyle.ts). Counted only then, so a file kept from before there were styles is not taken for an old one. */
const STYLE_FIELDS = ["weight", "dash", "corners", "sheer", "shadow", "curve", "fromMark", "toMark"] as const;
const styled = (s: BoxShape | Connector): string => { const of = s as unknown as Record<string, unknown>, own = STYLE_FIELDS.flatMap((k) => (of[k] === undefined ? [] : [[k, of[k]]])); return own.length ? plain(own) : ""; };

/** JSON with its keys in one order: a shape read back from a room may hold them in another. Nothing-values are left out, as absent ones are. */
function plain(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(plain).join()}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().flatMap((k) => { const at = (v as Record<string, unknown>)[k]; return at === undefined || at === false || at === "" ? [] : [`${k}:${plain(at)}`]; }).join()}}`;
  return JSON.stringify(v) ?? "";
}
/** Two running sums over the letters: not a secret, only a short way to say "the same". */
class Sum {
  private a = 0x811c9dc5; private b = 0x9e3779b9;
  add(text: string): void {
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); this.a = Math.imul(this.a ^ c, 0x01000193); this.b = Math.imul(this.b ^ c, 0x85ebca6b); }
    this.a = Math.imul(this.a ^ 10, 0x01000193); this.b = Math.imul(this.b ^ 10, 0x85ebca6b);
  }
  get text(): string { return [this.a, this.b].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join(""); }
}
const near = (n: number): number => Math.round(n * 100) / 100 || 0;

/**
 * A short fingerprint of what a picture or slides of `scope` show: the shapes in it in the order they are painted, each with the
 * fields that show. It changes when one of them moves, is edited, recoloured, added, deleted or brought to the front, and not when
 * anything outside the scope does. A frame's own place on the board is not in its picture, so a frame moved with all it holds is the
 * same frame. Shapes are known by their place in the order and not by their ids, which no picture shows. Null: nothing to draw.
 */
export function drawnOf(layout: Layout, scope: ExportScope, kind: FileKind): string | null {
  const { doc, tree } = layout, sum = new Sum();
  let count = 0;
  const part = (ids: readonly ShapeId[], top: ShapeId | null) => {
    const shown = ids.filter((id) => doc.has(id) && !layout.hidden.has(id)), place = new Map(shown.map((id, n) => [id, n]));
    const from = top ? layout.transform(top) : undefined;
    for (const id of shown) {
      const s = doc.get(id), parent = tree.parents.get(id), under = parent && parent !== "root" ? place.get(parent) ?? "out" : "root";
      if (!s || isOpaque(s)) continue;
      if (isConnector(s)) {
        const ends = [s.from, s.to], inside = ends.every((e) => !attached(e) || place.has(e.shape));
        let way: unknown;
        if (inside) way = ends.map((e) => (attached(e) ? [place.get(e.shape), e.side] : [e.x, e.y]));
        // A line that leaves for a shape outside is not in a picture; a slide shows the part of it that lies over the frame.
        else if (kind === "slides" && from) way = layout.path(id)?.points.map((p) => [near(p.x - from[4]), near(p.y - from[5])]);
        if (!way) continue;
        sum.add(plain(["line", under, way, LINE_FIELDS.map((k) => s[k] ?? null)]) + styled(s));
      } else {
        const still = id === top;
        sum.add(plain([under, BOX_FIELDS.map((k) => (still && (k === "x" || k === "y") ? null : s[k] || null))]) + styled(s));
        // How the frames above it turn it or cut it shows, and where they stand does not.
        if (still && from && under !== "root") {
          const cut = layout.clipOf(id).length ? layout.visible(id) : null;
          sum.add(plain([from.slice(0, 4).map((n) => Math.round(n * 1e4) / 1e4), cut ? [near(cut.x - from[4]), near(cut.y - from[5]), near(cut.w), near(cut.h)] : null]));
        }
      }
      count++;
    }
  };
  if (kind === "slides") {
    for (const id of slidesIn(doc, tree, scope)) { sum.add("slide"); part([id, ...descendants(tree, id)], id); sum.add(notesOf(doc, id) ?? ""); }
  } else part(scopeIds(doc, tree, scope), scope.kind === "frame" ? scope.id : null);
  return count ? `1:${count}:${sum.text}` : null;
}

/** A see-through picture says so behind its fingerprint, so an update keeps what the person chose. */
const CLEAR = ":clear";
export const drawnWith = (drawn: string, clear: boolean): string => (clear ? drawn + CLEAR : drawn);
export const isClear = (drawn: string | undefined): boolean => !!drawn?.endsWith(CLEAR);

// ------------------------------------------------------------------ how a kept file stands

/** What Files says of a path: there or not, and the revision when it could tell one. */
export interface FileLook { exists: boolean; revision?: string }
export function readLook(answer: unknown): FileLook | null {
  const a = answer as { exists?: unknown; revision?: unknown } | null;
  if (!a || typeof a !== "object" || typeof a.exists !== "boolean") return null;
  return { exists: a.exists, ...(typeof a.revision === "string" ? { revision: a.revision } : {}) };
}
export interface FileKept { path: string; name: string; revision: string }
export function readKept(answer: unknown): FileKept | null {
  const a = answer as Partial<Record<keyof FileKept, unknown>> | null;
  const text = (v: unknown, max: number): v is string => typeof v === "string" && !!v && v.length <= max;
  return a && typeof a === "object" && text(a.path, 1024) && text(a.name, 300) && text(a.revision, 200) ? { path: a.path, name: a.name, revision: a.revision } : null;
}

export type Standing =
  /** Nothing kept yet. */
  | { is: "new" }
  /** The file shows the board as it is. */
  | { is: "same"; copy: BoardCopy }
  /** The board moved on; the file is still the one Canvas wrote. */
  | { is: "changed"; copy: BoardCopy }
  /** Someone changed the file: it is theirs now. */
  | { is: "theirs"; copy: BoardCopy }
  /** Nothing is at its path any more. */
  | { is: "gone"; copy: BoardCopy };

export function standingOf(copy: BoardCopy | undefined, drawn: string | null, look: FileLook | null): Standing {
  if (!copy) return { is: "new" };
  if (!look?.exists) return { is: "gone", copy };
  if (look.revision !== copy.stamp) return { is: "theirs", copy };
  return { is: drawn !== null && copy.drawn === drawn ? "same" : "changed", copy };
}

/** The kind to show first: the one last kept, else a picture. */
export function firstKind(copies: readonly BoardCopy[], scope: ExportScope, slides: number): FileKind {
  const frame = recordFrame(scope);
  if (frame === undefined || !slides) return "picture";
  const picture = copyOf(copies, frame, "picture"), deck = copyOf(copies, frame, "slides");
  return deck && (!picture || deck.at > picture.at) ? "slides" : "picture";
}

// ------------------------------------------------------------------ words

export const slidesWord = (n: number): string => `${n} ${n === 1 ? "slide" : "slides"}`;
export const ENDING: Record<FileKind, string> = { picture: ".png", slides: ".pptx" };
/** The name to start from: one line, no longer than a file name may be. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
export const startName = (name: string): string => name.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim().slice(0, NAME_MAX).trim();

/** The file's name as the dialog shows it: the ending of its kind once, also when it was typed. */
export const fileName = (name: string, kind: FileKind): string => `${name.trim().replace(/\.(png|pptx)$/i, "")}${ENDING[kind]}`;

/** Of what the file is: "board" or "frame". */
type Of = "board" | "frame" | "selection";
/** "2 hours ago", in a sentence. `ago` is the kit's own way to say a time. */
const when = (said: string): string => (/^(Just now|Yesterday)$/.test(said) ? said.toLowerCase() : / ago$/.test(said) ? said.replace(/ h ago$/, (h) => (said === "1 h ago" ? " hour ago" : h.replace("h", "hours"))) : `on ${said}`);
/** The kept file by its name: the bar shows the name of the new one by then. */
const named = (copy: BoardCopy): string => `“${cut(copy.title, 40)}”`;
export function standingWords(s: Standing, of: Of, ago: (ms: number) => string): string {
  switch (s.is) {
    case "new": return "";
    case "same": return `This is up to date. Saved ${when(ago(s.copy.at))}.`;
    case "changed": return `Saved ${when(ago(s.copy.at))}. The ${of} has changed since.`;
    case "theirs": return `${named(s.copy)} was changed after it was saved here, so it stays as it is. You can save a new one.`;
    case "gone": return `${named(s.copy)} was moved, renamed or deleted. You can save a new one.`;
  }
}
export const savedWords = (name: string, updated: boolean): string => (updated ? `${name} is up to date now` : `Saved to Files as ${name}`);
export const tooLargeWords = (kind: FileKind): string => (kind === "picture" ? "This picture is larger than 10 MB, the most Files can keep. Choose one frame or fewer shapes and try again." : "These slides are larger than 10 MB, the most Files can keep. Choose fewer frames and try again.");
export const BOARD_GONE = "This board is no longer open, so nothing was saved.";
export const NOTHING_HERE = "Nothing to save. Choose what to save and try again.";

const OLD_FILES = "This version of Files cannot keep a board yet. Update it in the Library, then try again.";

/** Why a call to Files did not work, as a sentence. `changed`: the file is not the one Canvas wrote, so look again. */
export function filesProblem(e: unknown, notHere = OLD_FILES): { why: string; changed?: true } {
  const { code, message = "", detail } = (e ?? {}) as { code?: string; message?: unknown; detail?: { reason?: string; detail?: { reason?: string } } }, said = typeof message === "string" ? message : "";
  // Two things are "not found": the action (a Files from before it had it) and the file.
  if (code === "not_found" && /^No installed app provides|is not an action of/.test(said)) return { why: notHere };
  if ((detail?.reason ?? detail?.detail?.reason) === "no_workspace_folder") return { why: "This workspace has no folder on this computer to save in. Choose one in Settings › Accounts › Workspaces." };
  if (code === "not_found" || code === "conflict") return { why: said || "The file changed. Try again.", changed: true };
  if (code === "denied_by_rule") return { why: "One of your rules blocks this. You can change it in Settings, under Trust." };
  if (code === "request_denied") return { why: "You said no, so nothing was saved." };
  if (code === "request_expired" || code === "timeout") return { why: "Nobody answered in time. Try again." };
  return { why: said.replace(/^(Error|worker_error):\s*/i, "").trim() || "Could not save to Files. Try again." };
}

/** The record of a file just written, for the book. Null for a selection, which nothing remembers. */
export function fileCopy(o: { id: string; board: string; workspace: string; scope: ExportScope; kind: FileKind; kept: FileKept; drawn: string; at: number }): BoardCopy | null {
  const frame = recordFrame(o.scope);
  return frame === undefined ? null : { id: o.id, board: o.board, workspace: o.workspace, frame, kind: o.kind, ref: o.kept.path, title: o.kept.name.slice(0, 200), at: o.at, stamp: o.kept.revision, lines: [], drawn: o.drawn };
}
