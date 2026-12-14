// Kin (labs.kin, ROOMS-SPEC.md 3.8), round one hundred and two: which three rows of a pulled thread "Open 3 side by side"
// puts in three panes. Round ninety-nine put two rows of two apps other than the Browser beside each other (a note and the
// chat whose run made it, a Terminal session and the chat it was started from); the commonest set an Agent run leaves is
// three (the chat, the note it made and the shell started from its folder), and pairing them took two presses that undid
// each other. This picks them; `frame/sidebar/kinBeside.ts` `openThreeBeside` puts them on screen. Round one hundred and eight:
// one of the three may be a Browser tab (a chat, the tab its run found and the note it made), never two (`once`), since one
// Browser pane holds the tab and a second tab would have to leave its pane. Round one hundred and eleven: two tabs may be
// among the three (`onceMost`); when one Browser pane holds both, the one further left moves to a new Browser view
// (`frame/sidebar/kinBeside.ts` `openThreeBeside`), as Open beside does for two tabs. Round one hundred and thirty-eight:
// `threeBesideFor` passes an `onceMost` of three, so all three may be tabs; of three in one pane, the two further left move.
// Round one hundred and fifty-three: the row itself stays one of the three, so from a chat or a note whose thread has three
// tabs the plan is still the row and two tabs (a window shows three panes at most); `threeStay` names the tab left out.
//
// Only the links the apps published are read (what `kinGraph(...).thread` lists): nothing is inferred from content or timing.
// Pure: no signals, no host, so it is tested on its own.
import type { KinRelative } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

/** A private or redacted row (as `rooms.ts` `isPrivate`, kept here so this module reads no signals). */
const isPrivate = (e: Pick<SbEntry, "private" | "redacted">) => !!(e.private || e.redacted);

/** Rows put side by side at once: the window's widest layout has three columns. */
export const KIN_THREE = 3;

export interface KinThreeOptions {
  /** Can this row be a pane of its own here: an open row of an app that can be a column (a tab: one in a Browser pane here). */
  canRow: (e: SbEntry) => boolean;
  /** Rows of which at most one is among the three, the row itself counted (round one hundred and eight: a Browser tab). */
  once?: (e: SbEntry) => boolean;
  /** How many rows of the `once` kind may be among the three (default 1; round one hundred and eleven: two Browser tabs). */
  onceMost?: number;
  /** A relative walled in another Room (Customs): never picked. */
  walled?: (r: KinRelative) => boolean;
}

/**
 * The three rows "Open 3 side by side" would show, left first in the thread's order (where the thread started first, then the
 * row itself, then what came from it), or null when there are not three. The row whose kin is shown is always one of them.
 * The other two are the listed relatives that can be panes, nearest on the thread first; among those, rows of an app not yet
 * picked come first, so a chat with two notes and a shell gives the chat, its nearest note and the shell. Never a closed,
 * private, redacted or walled relative, never the row twice.
 */
export function kinThreePlan(entry: SbEntry, list: readonly KinRelative[], o: KinThreeOptions): SbEntry[] | null {
  if (isPrivate(entry) || !o.canRow(entry)) return null;
  const seen = new Set<string>([keyOf(entry)]);
  const cands: { e: SbEntry; at: number; depth: number }[] = [];
  list.forEach((r, i) => {
    const e = r.entry;
    if (!e || r.private || isPrivate(e) || o.walled?.(r) || !o.canRow(e) || seen.has(keyOf(e))) return;
    seen.add(keyOf(e));
    // Where it is drawn on the thread: the relatives back first (as listed), the row itself, then those further on.
    cands.push({ e, at: r.dir === "from" ? i : list.length + 1 + i, depth: r.depth ?? 1 });
  });
  // Nearest first; a relative listed earlier wins a tie (the sort is stable).
  const near = [...cands].sort((x, y) => x.depth - y.depth);
  const apps = new Set<string>([entry.appId]);
  const picked: typeof cands = [];
  // A row of the `once` kind is taken only while fewer than `onceMost` are among the three (the row itself included).
  const most = Math.max(1, o.onceMost ?? 1);
  let onceTaken = o.once?.(entry) ? 1 : 0;
  const fits = (c: (typeof cands)[number]) => !(onceTaken >= most && o.once?.(c.e));
  const take = (c: (typeof cands)[number]) => { picked.push(c); apps.add(c.e.appId); if (o.once?.(c.e)) onceTaken++; };
  for (const c of near) if (picked.length < KIN_THREE - 1 && !apps.has(c.e.appId) && fits(c)) take(c);
  for (const c of near) if (picked.length < KIN_THREE - 1 && !picked.includes(c) && fits(c)) take(c);
  if (picked.length < KIN_THREE - 1) return null;
  return [...picked, { e: entry, at: list.length, depth: 0 }].sort((x, y) => x.at - y.at).map((c) => c.e);
}

/** "a, b and c": the rows' names as the button and the toast say them. */
export const threeNames = (rows: readonly { title: string }[]): string => {
  const t = rows.map((r) => r.title);
  return t.length > 1 ? `${t.slice(0, -1).join(", ")} and ${t.at(-1)}` : (t[0] ?? "");
};

/** The words the pulled thread's button shows: "Open 3 side by side". */
export const sideBySideLabel = (n: number): string => `Open ${n} side by side`;
/** The palette row's title for that act, and how the thread's button's name starts: "Open 3 side by side from this thread". */
export const sideBySideTitle = (n: number): string => `${sideBySideLabel(n)} from this thread`;
/**
 * Round two hundred and ninety-seven: the thread's button's name, and how its tooltip starts, one phrase. It starts with the
 * words the button shows, so a person who speaks them presses it (WCAG 2.5.3), then names the rows, left first: "Open 3 side
 * by side from this thread: Queue design, Back pressure and Queue notes". It was "Open Queue design, Back pressure and Queue
 * notes side by side".
 */
export const sideBySideWords = (rows: readonly { title: string }[]): string => `${sideBySideTitle(rows.length)}: ${threeNames(rows)}`;
