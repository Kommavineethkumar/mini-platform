// Keeping the board in step (Trail, Labs: Builder `labsTrail`; docs/design/trail.md "Keeping the board in step"). An app put on a
// board ("Send to… › Put on a board") keeps changing here, while the board still shows it as it was sent. Builder keeps what it
// last sent of each app (its name and the words of its headings, buttons and fields, on this device) and, when the app now
// differs, offers one quiet line: "The board shows an older version. Update the board". Update asks Canvas over
// `work.feedback.canvas` (`update`, @mini/sdk workFeedback.ts 1.2) to bring that board up to date in place.
//
// Pure: the book of what was sent, the outline the app would send now, and the words of the line.
import { fitWorkOutline, parseWorkOutline, sameWorkOutline, type WorkOutline } from "@mini/sdk";
import { canvasOutline, type AppSummary } from "./handoff";

/** Where this device keeps what was last put on a board, per app (project). */
export const BOARDS_KEY = "mini.builder.boards.v1";
/** At most this many apps are remembered, the newest; each outline is small (the link's own limits). */
export const BOARDS_LIMITS = { projects: 20 } as const;
/** How long "Board updated: …" stays. */
export const BOARD_UPDATED_MS = 5000;

export type BoardsBook = { project: string; outline: WorkOutline }[];

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

/** What the app would put on a board now, cut to fit the link the way the update goes. */
export const outlineNow = (a: Pick<AppSummary, "name" | "parts">): WorkOutline => fitWorkOutline(canvasOutline(a));

/** The book as stored (`{ v: 1, projects }`): well-formed entries only, each app once (the last kept), the newest last. */
export function readBoards(stored: unknown): BoardsBook {
  const o = stored as { v?: unknown; projects?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== 1 || !Array.isArray(o.projects)) return [];
  const by = new Map<string, WorkOutline>();
  for (const e of o.projects) {
    const x = e as { project?: unknown; outline?: unknown } | null;
    if (!x || typeof x.project !== "string" || !PROJECT.test(x.project)) continue;
    const outline = parseWorkOutline(x.outline);
    if (!outline) continue;
    by.delete(x.project);
    by.set(x.project, outline);
  }
  return [...by].map(([project, outline]) => ({ project, outline })).slice(-BOARDS_LIMITS.projects);
}

/** The book with `outline` as what is on the board for `project` now; that app becomes the newest. */
export function keepSent(book: BoardsBook, project: string, outline: WorkOutline): BoardsBook {
  if (!PROJECT.test(project)) return book;
  return [...book.filter((e) => e.project !== project), { project, outline: fitWorkOutline(outline) }].slice(-BOARDS_LIMITS.projects);
}

export const storedBoards = (book: BoardsBook) => ({ v: 1 as const, projects: book });
export const sentFor = (book: BoardsBook, project: string | null | undefined): WorkOutline | null =>
  (project ? book.find((e) => e.project === project)?.outline ?? null : null);

/** True when the app was put on a board and what it would show now differs from what was sent. */
export const boardBehind = (sent: WorkOutline | null, now: WorkOutline | null): boolean => !!sent && !!now && !sameWorkOutline(sent, now);

export const BEHIND_WORDS = "The board shows an older version.";
export const UPDATE_WORDS = "Update the board";
export const ABSENT_WORDS = "Canvas isn't open. Open it and try again.";
export const REFUSED_WORDS = "Canvas couldn't update the board. Open the board there and try again.";

/** "Board updated: 3 new, 1 not in the app now." */
export function updatedWords(added: number, gone: number): string {
  const parts = [...(added ? [`${added} new`] : []), ...(gone ? [`${gone} not in the app now`] : [])];
  return parts.length ? `Board updated: ${parts.join(", ")}.` : "Board updated.";
}
