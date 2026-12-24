// `editor.front` v1 (docs/INTEGRATION.md): the file in front in the Editor and where the person is in it, so the Agent can offer to
// add it to a message. A frame link relayed by the shell: the Editor provides, the Agent consumes, and the Editor tells nothing
// while nobody is there. Never any of the file's words: they are read with `editor.read.v1` when the person presses.
//
//   link.publish(fitEditorFront(file));                       // the provider (the Editor)
//   link.on("state", (v) => offer(parseEditorFront(v)));      // the consumer (the Agent)
export const EDITOR_FRONT_LINK = "editor.front";
export const EDITOR_FRONT_VERSION = "1.0.0";
export const EDITOR_FRONT_RANGE = "^1.0.0";
const PATH = 1000, NAME = 200, LINES = 10_000_000;

export interface EditorFront {
  /** Relative to the workspace folder. */
  path: string;
  name: string;
  /** Where the cursor is, from 1. */
  line: number;
  /** The first and last selected line, while something is selected. */
  selection?: { from: number; to: number };
  /** It has edits that are not saved, so its lines may differ from the file on disk. */
  unsaved?: true;
}
export interface EditorFrontState { v: 1; file: EditorFront | null }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const line = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= LINES ? v : null);
/** In the workspace folder, and nothing a person could not see in it. */
const inside = (p: unknown): p is string => typeof p === "string" && !!p && p.length <= PATH && !/^[/~]|^[A-Za-z]:|[\\\p{Cc}\p{Cf}]/u.test(p) && !p.split("/").includes("..");

function read(v: unknown): EditorFront | null {
  const f = rec(v), at = line(f?.line), s = rec(f?.selection), from = line(s?.from), to = line(s?.to);
  if (!f || !inside(f.path) || at === null) return null;
  const name = typeof f.name === "string" ? f.name.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, NAME) : "";
  return { path: f.path, name: name || f.path.slice(f.path.lastIndexOf("/") + 1), line: at, ...(from !== null && to !== null && from <= to ? { selection: { from, to } } : {}), ...(f.unsaved === true ? { unsaved: true as const } : {}) };
}

/** The state to publish: these fields and no other, or no file when it is not one in the workspace folder. */
export const fitEditorFront = (file: EditorFront | null): EditorFrontState => ({ v: 1, file: read(file) });
/** A provider's state, as the consumer reads it. Never throws. */
export const parseEditorFront = (v: unknown): EditorFront | null => (rec(v)?.v === 1 ? read(rec(v)?.file) : null);
