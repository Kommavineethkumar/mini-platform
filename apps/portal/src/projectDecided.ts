// "Decided" on a project's Home: what the project settled in the last days, in its meetings, polls and discussions and on its Board.
// Every list of decisions reads them the same way (apps/schedule/src/decidedHere.ts); this only picks the days, names who, and says
// it as a row. Pure: sections/ProjectDecided.tsx reads, draws and opens.
import type { CoreEntry } from "@mini/types/coreRoom";
import { parseEntry } from "@mini/types/discussionIndex";
import { decidedHere, type DecidedThing } from "../../schedule/src/decidedHere";
import { plain } from "./kept";
import type { OrgTask } from "./types";

export const DECIDED_DAYS = 14;
/** Rows before "Show all". */
export const DECIDED_LIMIT = 4;
const DAY = 86_400_000;

export interface DecidedInput {
  /** Each null where it could not be read, or this Portal does not have it. */
  events: readonly CoreEntry[] | null; talk: readonly CoreEntry[] | null; asked: readonly CoreEntry[] | null; items: readonly CoreEntry[] | null;
  /** The Portal's own answer about the board. */
  board: unknown;
  /** The people here, by their id. */
  names: ReadonlyMap<string, string>;
  now: number;
}
export interface DecidedRow { id: string; text: string; /** "Launch review · Asha". */ line: string; at: number; thing: DecidedThing }

/** The board is asked only when it can have a decision: a task that is labelled as one. */
export const boardDecides = (tasks: readonly OrgTask[] | undefined): boolean => !!tasks?.some((t) => t.labels?.some((l) => typeof l === "string" && l.trim().toLowerCase() === "decision"));

const FROM = { meeting: "Meeting", poll: "Poll", item: "Discussion", board: "Board" } as const;

export function decidedRows(i: DecidedInput, tasks: readonly OrgTask[] | undefined): DecidedRow[] {
  const all = decidedHere({
    ...(i.events && i.talk ? { meetings: { events: i.events, talk: i.talk } } : {}), ...(i.asked ? { asked: i.asked } : {}),
    ...(i.items ? { items: i.items.flatMap((e) => parseEntry(e) ?? []) } : {}), board: i.board, names: i.names,
  }, i.now);
  // A clock that is a little ahead still counts; one that is a day ahead would stay on top for good.
  return all.filter((d) => d.at > i.now - DECIDED_DAYS * DAY && d.at < i.now + DAY).map((d) => {
    // The board says who added a task, and that is who wrote the decision down only when it was one from the start.
    const task = d.from === "board" && d.opens.by === "view" ? tasks?.find((t) => t.id === (d.opens.by === "view" ? d.opens.params.task : "")) : undefined;
    const who = d.who?.name || (task && task.createdAt === d.at ? task.createdBy?.name : "");
    return { id: d.id, text: plain(d.text, 200) || "A decision", line: [plain(d.about, 120) || FROM[d.from], plain(who, 80)].filter(Boolean).join(" · "), at: Math.min(d.at, i.now), thing: d };
  });
}
