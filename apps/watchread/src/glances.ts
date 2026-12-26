// What other parts of Mini show: the "Under way" widget, and finding a title in the launcher. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData, WidgetItem } from "@mini/types";
import { dateText, fullDate, lastText } from "./days";
import { compareRows, KIND_ICON, KIND_WORD, LENGTH_WORD, type Row, search, STATE_WORD, VERDICT_WORD } from "./rows";
import type { GoalStand } from "./goals";
import { onLast } from "./progress";
import { goesBack, type Kind } from "./title";

const APP = "dev.mini.watchread";
const WIDGET_ROWS = 10;
/** A launcher answer holds at most 200 rows. */
const SCREEN_ROWS = 100;

/** What one press moves on: an episode or a chapter. Nobody presses for every page, and after the last one it is finished. */
export const stepWord = (r: Pick<Row, "kind" | "episode" | "episodes" | "chapter" | "chapters" | "page" | "pages">): string | undefined => (onLast(r) ? undefined : r.kind === "series" || r.kind === "podcast" ? "Next episode" : r.kind === "book" && !r.page ? "Next chapter" : undefined);
/** Where the person stands, so that a button pressed twice, or on an old picture, does nothing the second time. */
export const placeKey = (r: Pick<Row, "season" | "episode" | "chapter" | "page">): string => [r.season, r.episode, r.chapter, r.page].map((n) => n ?? 0).join(".");

const open = (id: string) => ({ app: APP, view: "main", params: { title: id } });
const finish = (r: Row) => ({ id: "watchread.move.v1", label: "Finished", icon: "check", input: { id: r.id, to: "finished" }, done: "Marked as finished" });

function widgetRow(r: Row, today: string): WidgetItem {
  const step = stepWord(r), base = { id: r.id, title: r.name, icon: KIND_ICON[r.kind], subtitle: [r.at ?? KIND_WORD[r.kind].one, r.hurry && r.until && lastText(r.until, today, goesBack(r)), r.where].filter(Boolean).join(" · "), open: open(r.id) };
  if (step) return { ...base, action: { id: "watchread.next.v1", label: step, icon: "right", input: { id: r.id, at: placeKey(r) }, done: "Moved on by one" }, more: [finish(r)] };
  return r.page && !onLast(r) ? { ...base, more: [finish(r)] } : { ...base, action: finish(r) };
}

const ADD = { id: "watchread.add.v1", label: "Add a title", field: "text", done: "Added to your list" };

/** `idea`: something from the list to begin, for when nothing is under way. `have`: whether there is any title at all. */
export function underwayWidget(underway: readonly Row[], idea: Row | null, have: boolean, today: string): WidgetData {
  const title = "Watch and read", rows = [...underway].sort(compareRows), more = rows.length - WIDGET_ROWS;
  if (rows.length) return {
    kind: "list", title, value: rows.length, subtitle: "under way", glance: { icon: "book", text: `${rows.length} under way` },
    items: rows.slice(0, WIDGET_ROWS).map((r) => widgetRow(r, today)), add: ADD, ...(more > 0 ? { footer: { text: `${more} more`, open: { app: APP, view: "main" } } } : {}),
  };
  if (idea) return {
    kind: "list", title, value: "", subtitle: idea.next ? "Up next" : "An idea", glance: { icon: "book", text: "Nothing under way" }, add: ADD,
    items: [{ id: idea.id, title: idea.name, icon: KIND_ICON[idea.kind], subtitle: idea.line, open: open(idea.id), action: { id: "watchread.move.v1", label: "Start", icon: "play", input: { id: idea.id, to: "underway" }, done: "Under way" } }],
  };
  return { kind: "empty", title, glance: { icon: "book", text: "Nothing under way" }, add: ADD, empty: { text: have ? "Nothing under way and nothing on your list. Add what somebody tells you about." : "No titles yet. Add the first film, series or book somebody tells you about." } };
}

/** The goals of this year: one as a bar, several as a list. */
export function goalWidget(goals: readonly GoalStand[], year: number): WidgetData {
  const title = `Goals for ${year}`, open = { app: APP, view: "main", params: { tab: "year" } }, [one] = goals;
  if (!one) return { kind: "empty", title, glance: { icon: "flag", text: "No goal yet" }, empty: { text: `No goal for ${year} yet. Set one under “Your year” in Watch and read.` } };
  const glance = { icon: "flag", text: `${one.done} of ${one.target}` };
  if (goals.length === 1) return { kind: "progress", title, subtitle: `${one.done} of ${one.words}`, progress: { value: Math.min(one.done, one.target), max: one.target, label: one.line }, glance, footer: { text: "Your year", open } };
  return { kind: "list", title, value: "", glance, items: goals.map((g) => ({ id: g.kind, title: `${g.done} of ${g.words}`, subtitle: g.line, icon: g.kind === "all" ? "flag" : KIND_ICON[g.kind], open })) };
}

function item(r: Row, today: string): LauncherItem {
  const step = r.state === "underway" ? stepWord(r) : undefined;
  const facts = [
    ["List", r.state === "finished" && r.stopped ? "Stopped halfway" : STATE_WORD[r.state]], ["Where you are", r.at], ["Left", r.left], ["Finished", r.ended && fullDate(r.ended)], ["How it was", r.verdict && VERDICT_WORD[r.verdict]],
    ["Kind", KIND_WORD[r.kind].one], ["By", r.by], ["Year", r.year && String(r.year)], ["Comes out", r.soon && r.out && fullDate(r.out)], [goesBack(r) ? "Give back by" : "There until", (r.state !== "finished" || r.back) && r.until && fullDate(r.until)], ["Where", r.where], ["Told by", r.from], ["Length", r.length && LENGTH_WORD[r.length]], ["Added", dateText(r.added, today)],
  ] as const;
  const run = (title: string, icon: string, action: string, input: Record<string, unknown>): LauncherAction => ({ do: "run", title, icon, action, input, after: "refresh" });
  return {
    id: r.id, title: r.name, icon: KIND_ICON[r.kind], subtitle: r.line, ...(r.state === "waiting" ? {} : { tags: [{ text: STATE_WORD[r.state] }] }),
    detail: { ...(r.notes ? { text: r.notes } : {}), facts: facts.flatMap(([label, value]) => (value ? [{ label, value }] : [])) },
    actions: [
      { do: "open", title: "Open in Watch and read", icon: "right", view: "main", params: { title: r.id } },
      ...(step ? [run(step, "right", "watchread.next.v1", { id: r.id, at: placeKey(r) })] : []),
      ...(r.state === "waiting" ? [run("Start", "play", "watchread.move.v1", { id: r.id, to: "underway" })] : []),
      ...(r.state === "finished" ? [] : [run("Finished", "check", "watchread.move.v1", { id: r.id, to: "finished" })]),
      { do: "copy", title: "Copy title", icon: "copy", text: r.name },
    ],
  };
}

/** What is under way first, then what waits, then what was finished: the question may be “did I see that already?”. */
export function findScreen(rows: readonly Row[], query: string, kind: Kind | undefined, today: string): LauncherAnswer {
  const order = { underway: 0, waiting: 1, finished: 2 }, there = (Object.keys(KIND_WORD) as Kind[]).filter((k) => rows.some((r) => r.kind === k));
  const found = search(rows, { query, kind }).sort((a, b) => order[a.state] - order[b.state] || compareRows(a, b)).slice(0, SCREEN_ROWS);
  return {
    screen: "list", search: "app", placeholder: "Title, who told you, where it is", items: found.map((r) => item(r, today)),
    ...(there.length > 1 ? { filter: { title: "Kind", options: [{ value: "all", title: "Everything" }, ...there.map((k) => ({ value: k, title: KIND_WORD[k].many }))], value: kind ?? "all" } } : {}),
    empty: rows.length ? { title: "Nothing fits", text: "Try fewer words, or part of the title." } : { title: "No titles yet", text: "Add one with “Add to watch and read”, or open Watch and read." },
  };
}
