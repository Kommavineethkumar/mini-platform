// "Copy to another workspace…" in Canvas (Labs, Canvas's `labsCarry`; docs/design/workspaces.md, "A board copied to another workspace"). On
// the person's press Canvas hands the shell what to copy. The shell alone knows the person's workspaces: it asks where to, says what goes
// along, and on the press in its own sheet hands the copy to Canvas's worker in the workspace chosen. Canvas hears only that there is
// somewhere to copy to, never where. Pure.
import { COLLAB_LIMITS } from "./collab";
import { plainName } from "./projectNames";

/** The shell says whether there is another workspace to copy to: `{on}`. */
export const COPY_LAB = "labs.boardcopy";
/** Canvas asks for the shell's sheet: `{title, scope, count, shapes}`. */
export const COPY_ASKED = "board.copy";
/** Canvas's worker action that puts the copy on the list of the person's own boards, in the workspace it runs in. */
export const COPY_ACTION = "canvas.board.receive.v1";
/** `bytes`: a copy waits in one stored value until its board is first opened, and one holds 1 MB (crates/mini-caps/src/kv.rs). */
export const COPY_MAX = { title: 80, bytes: 900_000, shapes: COLLAB_LIMITS.roomEntries - 1 } as const;

export const COPY_SCOPES = ["board", "frame", "selection"] as const;
export type CopyScope = (typeof COPY_SCOPES)[number];
export interface BoardCopy {
  title: string;
  scope: CopyScope;
  /** How many shapes the sheet says it copies. */
  count: number;
  /** The shapes as Canvas writes them. The shell passes them on unread; Canvas checks every one where they arrive. */
  shapes: string;
}

/** How many bytes `s` takes once stored. No TextEncoder: a worker has none. */
export function utf8Size(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
export const fitsCopy = (shapes: string): boolean => shapes.length <= COPY_MAX.bytes && utf8Size(shapes) <= COPY_MAX.bytes;

/** What a Canvas frame sent, with only the fields above kept; null when it does not read. */
export function parseBoardCopy(d: Record<string, unknown>): BoardCopy | null {
  const title = plainName(d.title, COPY_MAX.title), { scope, count, shapes } = d;
  if (!title || !COPY_SCOPES.includes(scope as CopyScope) || typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > COPY_MAX.shapes) return null;
  if (typeof shapes !== "string" || !shapes || !fitsCopy(shapes)) return null;
  return { title, scope: scope as CopyScope, count, shapes };
}
