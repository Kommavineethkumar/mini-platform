// "Layouts I had" in the palette (Half-remembered, labs.recall): the layouts recorded on this device that a half-remembered
// clue finds (state/recallMatch.ts `fuzzyRecall`): an app name even misspelled, a kind of thing ("the PDF"), a file or site
// name, loose time words (tuesday afternoon, last week, a few days ago, around 3) or the room or workspace. Each row is
// "Bring back this layout" and says why it is there ("Notes and a PDF, Tuesday 3 PM"); picking it runs command
// `recall:<id>` (commands.ts hands that prefix to `runRecallCommand`). `recall:<id>@0,2` brings back only those panes
// ("Restore these" in the clue form). With the lab off there are no rows.
//
// The clue form (frame/RecallClue.tsx): a "Layouts I had…" row (command `RECALL_CLUE`, which the palette opens in place
// instead of running) and Tab on any "Bring back this layout" row open chips for apps, rough time and room. Layouts marked
// "Not it" there rank lower in these rows too (a stable sort, so recency still decides among the rest).
//
// Round thirteen: how-sure words typed in the search ("definitely", "for sure", "I think", "maybe") mark the clue beside
// them; a sure one leaves out layouts that miss it, and the row says "Sure: Browser. Maybe, fits: yesterday." The words
// themselves are never clues.
// "Things I had" (state/recallBeside.ts): a query that says what stood beside the thing ("the PDF left of Notes on
// Tuesday") also gets up to 3 rows for single views from the same record, "Open again: Reader, report.pdf"; picking one
// runs `recallThing:<id>/<n>`, which opens that view beside the pane you are in, with Undo.
// The sketch (frame/RecallSketch.tsx): Tab on a "Things I had" row opens the clue form on "Sketch where it was", seeded
// from the typed words; a thing picked there comes back as `recall:thing:<id>/<n>` and opens the same way.
// Open here: Shift+Return on a "Things I had" row, or "Open here" (Shift+Return) in the sketch, adds `@here`, and the thing
// takes the focused column's place instead of opening beside it (`openRecalledThing` "here"), with Undo on the toast.
// How sure, on a "beside" search: how-sure words typed there ("the PDF definitely left of Notes", "I think Tuesday") mark
// the thing, the neighbour or the time. A sure one leaves out things that miss it, and the row says "Sure: left of Notes.
// Maybe, fits: Tuesday." When the sure clues leave nothing, one row names the clue to loosen ("Nothing fits “left of
// Notes” for sure"); it only opens the sketch, seeded with the same levels, where one press loosens it with Put it back.
// A sure name of several words ("definitely the budget pricing table next to notes") that leaves nothing gets a row naming
// the one word the sketch will offer to take out ("Without “pricing”, 2 things come back"), the same word, the same count.
// Nothing fits what was typed as sure ("definitely Terminal, definitely today"): one row names the clue the clue form will
// offer to loosen and how many layouts come back (state/recallTypedLoosen.ts); it only opens the form, where the press
// loosens it with Put it back.
// Not it (frame/recallPaletteNotIt.tsx): a "Bring back this layout" row's detail has Not it (also Delete with the caret at
// the end of the field), which hides it for this search and ranks it lower next time; a line then names the clue the
// clue form will offer to loosen, and only opens the form.
// An "Open again" row has Not it too (round sixty-three): hidden for this search, then a line names what the sketch will
// offer to loosen (state/recallTypedThingNotIt.ts), and only opens the sketch. Since round sixty-five the thing also ranks
// lower in later searches (state/recallThingNotIt.ts), as a layout does.
// Forget (frame/recallPaletteForget.tsx): each "Bring back this layout" row, and each "Open again" row whose pane kept a
// file, site, note or title, carries what Forget takes off this device (`recallRowForget`); the palette's detail has
// Forget and Shift+Delete does the same, only on the person's press, with Undo while the palette stays open.
// The sentence saying why (state/recallWhy.ts): a row's command carries what its line said it fit and missed (`withWhy`),
// and the toast that says what came back says it too ("Brought back Browser, Notes from yesterday. It fit yesterday, with
// Browser for sure."). The command runs the same with or without it.
// Take back (state/recallTakeBack.ts): a row said Not it in an earlier search says "You said Not it before." after its
// reason, and the selected row's detail has Take back, which takes that mark off this device (frame/recallPaletteNotIt.tsx).
// Search this workspace (SRC-20, state/recallWorkspace.ts): with `workspace` given, both kinds of row read only the
// layouts recorded in that workspace, leave out the loosen rows (the form they open reads every workspace) and do not
// repeat the workspace's name, which their heading gives.
import type { PaletteItem } from "../state/rank";
import { labRecall } from "../state/labs";
import { RECALL_DWELL_MS, clueLine, recallApps } from "../state/layoutRecall";
import { besideLoosening, besideRecall } from "../state/recallBeside";
import { clueWords, fuzzyRecall } from "../state/recallMatch";
import { keepsThing } from "../state/recallForgetThing";
import { sketchThingKey, typedWordLoosening } from "../state/recallSketch";
import { typedClueLoosening, typedLoosenLine, typedLoosenTitle } from "../state/recallTypedLoosen";
import { THING_NOT_IT_BEFORE } from "../state/recallThingNotIt";
import { WHY_MARK, splitWhy, typedWhy, withWhy } from "../state/recallWhy";
import { shapeLabel } from "../state/savedLayouts";
import { recallInWorkspace } from "../state/recallWorkspace";
import { notItMarks, openRecalledThing, recallAppName, recallRecord, restoreRecalled, thingNotItMarks, withRecallPresence } from "../state/layoutRecallStore";
import { openOnStage } from "../state/stageMode";
import { paletteOpen } from "../state/store";

export const RECALL_PREFIX = "recall:";
/** "Things I had": `recallThing:<entry id>/<view number>` opens that one view again. */
export const RECALL_THING_PREFIX = "recallThing:";
/** At most this many "Things I had" rows. */
export const RECALL_THING_ROWS = 3;
/** The "Layouts I had…" row's command: the palette opens the clue form for it (frame/RecallClue.tsx). */
export const RECALL_CLUE = "recallClue";
/** A thing picked in the sketch: `recall:thing:<id>/<n>` (the clue form hands its picks to `recall:`). */
export const RECALL_SKETCH_THING = "thing:";
/** Added to a thing's command (`recallThing:<id>/<n>@here`, `recall:thing:<id>/<n>@here`): open it in the focused pane's place. */
export const RECALL_HERE = "@here";
/** The row that names a sure clue to loosen when a "beside" search finds nothing for sure; it opens the clue form (the sketch). */
export const RECALL_LOOSEN_ROW = "command:recallLoosen";
/** The row that names a sure clue to loosen when a typed "Layouts I had" search finds nothing; it opens the clue form. */
export const RECALL_LOOSEN_LAYOUT_ROW = "command:recallLoosenLayout";
/** Is this palette row one of Half-remembered's (a layout, a thing, or the "Layouts I had…" row)? Tab opens the clue form. */
export const isRecallRow = (it: { id: string } | undefined): boolean => !!it && (it.id.startsWith(`command:${RECALL_PREFIX}`) || it.id.startsWith(`command:${RECALL_THING_PREFIX}`) || it.id === `command:${RECALL_CLUE}` || it.id === RECALL_LOOSEN_ROW || it.id === RECALL_LOOSEN_LAYOUT_ROW);
/** The words as typed, punctuation and all ("notes,"), so the palette's own ranking keeps a row this search found. */
const rawWords = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);
/** At most this many rows, one per distinct layout. */
export const RECALL_ROWS = 5;

/**
 * What Forget on a typed row takes off this device (frame/recallPaletteForget.tsx): every kept time of a layout (by
 * signature), or one thing (view `index` of entry `id`) out of every layout that kept it. `name` is what the row calls it.
 */
export type RecallRowForget =
  | { kind: "layout"; sig: string; name: string }
  | { kind: "thing"; id: string; index: number; name: string; app: string };
/** The Forget a palette row carries, if any (only Half-remembered's typed rows, and a thing only when it kept more than its app). */
export function recallRowForget(it: { id: string; data?: unknown } | undefined): RecallRowForget | null {
  if (!it || !(it.id.startsWith(`command:${RECALL_PREFIX}`) || it.id.startsWith(`command:${RECALL_THING_PREFIX}`))) return null;
  const f = (it.data as { forget?: RecallRowForget } | undefined)?.forget;
  return f && (f.kind === "layout" || f.kind === "thing") ? f : null;
}

/** What Not it on a typed "Open again" row hides for this search: the thing, by the sketch's key, and what the row calls it. */
export interface RecallThingNotIt { key: string; name: string }
/** The thing a palette row would say Not it to: only a typed "Things I had" ("Open again") row. */
export function recallThingRowNotIt(it: { id: string; data?: unknown } | undefined): RecallThingNotIt | null {
  if (!it?.id.startsWith(`command:${RECALL_THING_PREFIX}`)) return null;
  const n = (it.data as { notIt?: RecallThingNotIt } | undefined)?.notIt;
  return n && typeof n.key === "string" && typeof n.name === "string" ? n : null;
}

/**
 * The palette's "Layouts I had" rows for `query` (none for an empty query or with the lab off). `hidden`: layouts said
 * Not it on a typed row in this palette (frame/recallPaletteNotIt.tsx), left out for the rest of this search.
 */
export function recallPaletteItems(query: string, now = Date.now(), o: { hidden?: ReadonlySet<string>; workspace?: string } = {}): PaletteItem[] {
  if (!labRecall.value || !query.trim()) return [];
  const record = recallInWorkspace(recallRecord(now), o.workspace);
  if (!record.entries.length) return [];
  const notIt = notItMarks(now);
  const hide = o.hidden ?? new Set<string>();
  const found = fuzzyRecall(record, query, now, { limit: RECALL_ROWS + hide.size, appName: recallAppName, notIt });
  const hits = found.filter((x) => !hide.has(x.entry.sig)).slice(0, RECALL_ROWS);
  // Every row said Not it: the palette's Not it line names what to loosen (state/recallTypedNotIt.ts), not this list.
  if (!hits.length && found.length) return [];
  // The typed words ride along as keywords: the fuzzy match decided the row fits, so the palette's own ranking keeps it
  // even for a misspelled word ("nots" is in no title).
  const typed = [...clueWords(query), ...rawWords(query)];
  // Scoped to a workspace: no loosen row, since the clue form it opens reads every workspace and would count others.
  if (!hits.length && o.workspace !== undefined) return [];
  if (!hits.length) {
    // Nothing fits what was typed as sure: name the clue the clue form will offer to loosen, worked out from the same
    // clues the form reads from these words. Nothing is loosened here; the row opens the form, where the press does it.
    const loose = typedClueLoosening(record, query, now, { appName: recallAppName, notIt });
    if (!loose) return [];
    return [{
      id: RECALL_LOOSEN_LAYOUT_ROW,
      kind: "view" as const,
      title: typedLoosenTitle(loose),
      sub: `Layouts I had · ${typedLoosenLine(loose)}`,
      keywords: ["layouts i had", "layout", "loosen", ...typed],
      icon: "search",
      data: { command: RECALL_CLUE },
    }];
  }
  return hits.map((hit) => {
    const { entry: e, reason, misses } = hit;
    // How sure, typed ("definitely Browser, maybe yesterday"): the row says it the way a pressed chip does.
    const why = hit.howSure ? `${reason}. ${clueLine(hit)}` : misses.length ? `${reason}, ${misses.join(", ")}` : reason;
    return {
      id: `command:${RECALL_PREFIX}${e.id}`,
      kind: "view" as const,
      title: `Bring back this layout: ${recallApps(e, recallAppName)}`,
      // A layout said Not it in an earlier search ranks lower: the row says why, and its detail can take that back.
      // Scoped to a workspace, its heading names the workspace, so the row does not repeat it.
      sub: ["Layouts I had", why, hit.notIt > 0 ? THING_NOT_IT_BEFORE : "", shapeLabel(e), e.room ? `Room ${e.room}` : "", o.workspace === undefined ? e.workspaceName ?? "" : ""].filter(Boolean).join(" · "),
      keywords: ["layouts i had", "layout", "bring back", ...typed],
      icon: "refresh",
      // Forget (Shift+Delete, frame/recallPaletteForget.tsx) takes every kept time of this layout off this device.
      data: { command: withWhy(`${RECALL_PREFIX}${e.id}`, typedWhy(hit, now)), forget: { kind: "layout", sig: e.sig, name: recallApps(e, recallAppName) } satisfies RecallRowForget },
    };
  });
}

/**
 * The "Layouts I had…" row that opens the clue form, for a typed query while the lab is on and something is recorded.
 * It carries the words the query's results matched, so it stays beside them ("browser yesterday" shows both).
 */
export function recallClueItems(query: string, now = Date.now()): PaletteItem[] {
  if (!labRecall.value || !query.trim()) return [];
  const record = recallRecord(now);
  if (!record.entries.length) {
    // Nothing recorded yet: someone asking for "layouts I had" gets the reason, not an empty list.
    if (!/layout|half.?remember|remember/i.test(query)) return [];
    return [{
      id: `command:${RECALL_CLUE}`,
      kind: "view",
      title: "Layouts I had…",
      sub: `Nothing recorded yet: Mini notes a layout once it has stood for ${RECALL_DWELL_MS / 1000} seconds`,
      keywords: ["layouts i had", "layout", "half remembered", "remember", "find a layout"],
      icon: "search",
      data: { command: RECALL_CLUE },
    }];
  }
  const found = fuzzyRecall(record, query, now, { limit: RECALL_ROWS, appName: recallAppName }).length > 0;
  const matched = found ? [...clueWords(query), ...rawWords(query)] : [];
  return [{
    id: `command:${RECALL_CLUE}`,
    kind: "view",
    title: "Layouts I had…",
    sub: "Narrow down by the apps that were open, roughly when, and the room",
    keywords: ["layouts i had", "layout", "half remembered", "remember", "find a layout", ...matched],
    icon: "search",
    data: { command: RECALL_CLUE },
  }];
}

/** Run `recall:<id>` (with `#` and the sentence saying why, if any). False for a name that is not one (or with the lab off). */
export function runRecallCommand(full: string): boolean {
  if (!full.startsWith(RECALL_PREFIX) || !labRecall.peek()) return false;
  const { command: name, why } = splitWhy(full);
  const rest = name.slice(RECALL_PREFIX.length);
  if (rest.startsWith(RECALL_SKETCH_THING)) return runRecallThingCommand(withWhy(`${RECALL_THING_PREFIX}${rest.slice(RECALL_SKETCH_THING.length)}`, why ?? ""));
  const [id, pickText] = name.slice(RECALL_PREFIX.length).split("@");
  const picks = pickText !== undefined ? pickText.split(",").filter((x) => /^\d$/.test(x)).map(Number) : undefined;
  paletteOpen.value = false;
  // Each kept note, file and folder is looked up first (state/recallCheck.ts): one that is gone is left out and named.
  const rid = id as string;
  withRecallPresence(rid, picks, (presence) => openOnStage(() => { restoreRecalled(rid, Date.now(), picks, presence, why); }));
  return true;
}

/**
 * The palette's "Things I had" rows for a query that names what stood beside the thing (none otherwise, or with the lab
 * off). `hidden`: things said Not it on a typed row in this palette (frame/recallPaletteNotIt.tsx), by the sketch's key
 * (`sketchThingKey`), left out for the rest of this search.
 */
export function recallThingItems(query: string, now = Date.now(), o: { hidden?: ReadonlySet<string>; workspace?: string } = {}): PaletteItem[] {
  if (!labRecall.value || !query.trim()) return [];
  const record = recallInWorkspace(recallRecord(now), o.workspace);
  if (!record.entries.length) return [];
  const typed = [...clueWords(query), ...rawWords(query)];
  const hide = o.hidden ?? new Set<string>();
  const found = besideRecall(record, query, now, { limit: RECALL_THING_ROWS + hide.size, appName: recallAppName, notIt: thingNotItMarks(now) });
  const hits = found.filter((x) => !hide.has(sketchThingKey(x.view))).slice(0, RECALL_THING_ROWS);
  // Every row said Not it: the palette's Not it line names what the sketch will offer to loosen, not this list.
  if (!hits.length && found.length) return [];
  // Scoped to a workspace: no loosen row, since the sketch it opens reads every workspace.
  if (!hits.length && o.workspace !== undefined) return [];
  if (!hits.length) {
    // Nothing fits what was typed as sure: name the one clue whose loosening brings something back. Nothing is loosened
    // here; the row opens the sketch, seeded with the same levels, where the person's press loosens it.
    // A sure name of several words that leaves nothing: name the one word the sketch will offer to take out, as it will
    // offer it there ("Take “pricing” out of the name?"), the rest kept as sure. Only a press in the sketch takes it out.
    const word = typedWordLoosening(record, query, now, { appName: recallAppName });
    if (word) {
      return [{
        id: RECALL_LOOSEN_ROW,
        kind: "view" as const,
        title: `Nothing has every word of “${word.name.join(" ")}” in its name`,
        sub: `Things I had · Without “${word.word}”, ${word.back === 1 ? "1 thing comes" : `${word.back} things come`} back. Open the sketch to take that word out`,
        keywords: ["things i had", "beside", "loosen", ...typed],
        icon: "history",
        data: { command: RECALL_CLUE },
      }];
    }
    const loose = besideLoosening(record, query, now, { appName: recallAppName });
    if (!loose) return [];
    return [{
      id: RECALL_LOOSEN_ROW,
      kind: "view" as const,
      title: `Nothing fits “${loose.name}” for sure`,
      sub: `Things I had · As a maybe, ${loose.back === 1 ? "1 thing comes" : `${loose.back} things come`} back. Open the sketch to loosen it`,
      keywords: ["things i had", "beside", "loosen", ...typed],
      icon: "history",
      data: { command: RECALL_CLUE },
    }];
  }
  return hits.map((hit) => ({
    id: `command:${RECALL_THING_PREFIX}${hit.entry.id}/${hit.index}`,
    kind: "view" as const,
    title: `Open again: ${hit.label}`,
    // How sure, typed ("definitely left of Notes"): the row says it the way a pressed chip does.
    sub: ["Things I had", hit.howSure ? `${hit.reason}. ${clueLine(hit)}` : hit.misses.length ? `${hit.reason}, ${hit.misses.join(", ")}` : hit.reason, hit.notIt ? THING_NOT_IT_BEFORE : "", hit.entry.room ? `Room ${hit.entry.room}` : "", o.workspace === undefined ? hit.entry.workspaceName ?? "" : ""].filter(Boolean).join(" · "),
    keywords: ["things i had", "beside", "open again", ...typed],
    icon: "history",
    data: {
      command: withWhy(`${RECALL_THING_PREFIX}${hit.entry.id}/${hit.index}`, typedWhy(hit, now)),
      // Not it (Delete at the end of the field, frame/recallPaletteNotIt.tsx) hides this thing for the rest of this search.
      notIt: { key: sketchThingKey(hit.view), name: hit.label } satisfies RecallThingNotIt,
      // Forget takes this one file, site, note or title out of every layout that kept it; a view that kept only its app has none.
      ...(keepsThing(hit.view) ? { forget: { kind: "thing", id: hit.entry.id, index: hit.index, name: hit.label, app: recallAppName(hit.view.appId, hit.view.app) } satisfies RecallRowForget } : {}),
    },
  }));
}

/** Run `recallThing:<id>/<n>`, or `recallThing:<id>/<n>@here` to open it in the focused pane's place. False for a name that is not one (or with the lab off). */
export function runRecallThingCommand(full: string): boolean {
  if (!full.startsWith(RECALL_THING_PREFIX) || !labRecall.peek()) return false;
  const { command: name, why } = splitWhy(full);
  const m = /^(.+)\/(\d)(@here)?$/.exec(name.slice(RECALL_THING_PREFIX.length));
  const id = m?.[1];
  if (!m || !id) return false;
  paletteOpen.value = false;
  const n = Number(m[2]);
  const where = m[3] ? "here" as const : "beside" as const;
  // A note in Trash, a deleted note or a moved file says so instead of opening an empty pane (state/recallCheck.ts).
  withRecallPresence(id, [n], (presence) => openOnStage(() => { openRecalledThing(id, n, Date.now(), presence, where, why); }));
  return true;
}

/** Is this palette row a "Things I had" row? Shift+Return on it opens the thing here, in the focused pane's place. */
export const isRecallThingRow = (it: { id: string } | undefined): boolean => !!it && it.id.startsWith(`command:${RECALL_THING_PREFIX}`);
/** The command that opens a "Things I had" row's thing here instead of beside (before the sentence saying why, if any). */
export function recallHereCommand(command: string): string {
  const at = command.indexOf(WHY_MARK);
  return at < 0 ? `${command}${RECALL_HERE}` : `${command.slice(0, at)}${RECALL_HERE}${command.slice(at)}`;
}
