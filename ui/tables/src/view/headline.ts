// What an answer leads with. A question may be about a total, about how far two months lie apart, about one part of the whole or about
// how many people got past a limit: the largest thing on the page is always what was asked, never a sum that happens to be there too.
import { resultWords, sayFilter, showDate, showNumber, showPart, showPeriod, startOf, telling, todayOf } from "../ask";
import type { Answer, Period, Question, Sheet } from "../types";
import { cap, everyOf, figureTitle, groupNoun, leftWords, many, measureName } from "./words";

export interface Headline {
  title: string;
  /** "" when the rows themselves are the answer and there is no figure to lead with. */
  big: string;
  from: string;
  /** `big` is a name and no figure, so it is written smaller and may take two lines. */
  named?: boolean;
  /** Whose rows a press gathers. Null where there is nothing to gather that the figure is made of. */
  press: "all" | number | null;
  /** All of it as it is read out. */
  said: string;
  /** What has to be known about the answer besides, each a sentence of its own. */
  lines: string[];
}
const DAY = 86_400_000;

/** The rows an answer is drawn from: the groups that a limit left out are not among them. */
export const isRowList = (a: Answer): boolean => !!a.question.pick && !a.question.by && !a.change;

const list = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
/** A stretch that has begun and does not end today. */
const begun = (p: Period, today: number): boolean => p.from <= today && p.to >= today + DAY;

/** `now` in ms since 1970: only used to say that a month is not over yet. */
export function headline(sheet: Sheet, a: Answer, now: number = Date.now()): Headline {
  const h = lead(sheet, a, now), said = h.from && h.from === rowsWords(sheet, a) ? `from ${many(a.rows.length, "row")}` : h.from;
  return { ...h, said: h.big ? `${h.title}: ${h.big}, ${said}` : a.rows.length ? `${many(a.rows.length, "row")}: ${toldRows(sheet, a).slice(0, 5).map((t) => `${t.name}, ${t.shown}`).join("; ")}` : h.from };
}

function lead(sheet: Sheet, a: Answer, now: number): Omit<Headline, "said"> {
  const q = a.question, m = q.measure, lines: string[] = [], left = leftWords(sheet, a), today = todayOf(now), none = !a.rows.length;
  if (left) lines.push(left);
  const every = everyOf(sheet, a), noun = (n: number): string => groupNoun(sheet, a, every, n);
  const title = figureTitle(sheet, m), out: Omit<Headline, "said"> = { title, big: a.all.shown, from: rowsWords(sheet, a), press: none ? null : "all", lines };
  if (a.unshared) lines.push(a.unshared === "mixed" ? "Some of these figures are below zero and others above it, so a share of the whole would say nothing here." : "It all comes to nothing, so there are no shares to show.");
  lines.push(...pickLines(sheet, a));
  // The month with the least is one that nothing happened in: that has to be said, for no row of the table shows it.
  const quiet = a.groups.filter((g) => !g.rest && !g.rows.length).length;
  if (q.order === "least" && quiet && !a.kept && !none) lines.push(`${many(quiet, noun(1), noun(2))} ${quiet === 1 ? "has" : "have"} no rows here, and ${quiet === 1 ? "counts" : "count"} as nothing.`);

  // "The month with the least" is often the one that has only begun.
  const running = every && every !== "weekday" && startOf(today + DAY, every) === startOf(today, every) ? showDate(today, every) : "";
  if (running && (a.mean ? a.groups.some((g) => g.label === running) : q.order === "least" && a.groups[0]?.label === running)) lines.push(`${running} is not over yet.`);

  if (a.change && q.compare) {
    if (none) return { ...out, from: `There are no rows in ${q.compare.of.map((p) => showPeriod(p)).join(" or ")}` };
    const { change } = a, [first, last] = a.groups, still = q.compare.of.find((p) => begun(p, today));
    if (still) lines.push(`${showPeriod(still)} is not over yet.`);
    if (change.value === null) return { ...out, big: change.shown, from: change.words };
    return { ...out, big: cap(change.shown), from: `${last?.label ?? ""} against ${first?.label ?? ""}${change.percent ? `, ${change.percent} ${change.shown.split(" ").at(-1)}` : ""}` };
  }
  if (a.mean) {
    const { mean } = a, by = sheet.columns[q.by?.column ?? -1]?.name ?? "";
    if (mean.out > 0) lines.push(`${many(mean.out, "row")} ${mean.out === 1 ? "has" : "have"} no ${by} to go by, so ${mean.out === 1 ? "it is" : "they are"} not in this average.`);
    return { ...out, title: `${title}, on average for each ${every ? noun(1) : by}`, big: mean.shown, from: `over ${many(mean.groups, noun(1), noun(2))}` };
  }
  const best = q.first && !none && a.groups[0]?.value !== null ? a.groups[0] : undefined, by = q.by && sheet.columns[q.by.column], what = best && firstOf(sheet, q);
  if (best && by && what) {
    // Those that come to the same are all the answer, and more than a few are only told by their number.
    const level = a.groups.filter((g) => !g.rest && g.value === best.value), rows = m.of === "rows" ? " rows" : "";
    // A sum is a part of the whole only where nothing in it lies on the other side of nought.
    const shown = `${best.shown}${(rows || m.of === "sum") && a.groups.every((g) => (g.value ?? 0) >= 0) ? ` of ${a.all.shown}` : ""}${rows}`;
    return {
      ...out, title: `${every ? cap(noun(1)) : by.name} with ${what}`, named: true, big: level.length > 3 ? many(level.length, noun(1), noun(2)) : list(level.map((g) => g.label)),
      from: `${shown}${level.length > 1 ? " each" : ""}`, press: level.length === 1 && best.rows.length ? a.groups.indexOf(best) : null,
    };
  }
  if (isRowList(a) && m.of === "rows") return { ...out, title: "", big: "", from: none ? "No row fits these conditions" : "" };
  const marked = a.unshared ? [] : a.groups.flatMap((g, i) => (g.marked && g.part !== undefined ? [{ g, i }] : []));
  const asked = q.share && !a.unshared && q.by && q.mark?.length && !none ? q.mark : null;
  if (asked && q.by) {
    const column = q.by.column, c = sheet.columns[column], names = marked.length ? marked.map((x) => x.g.label) : asked.map((v) => v.trim() || "Empty");
    // "Yes" says nothing on its own; "Paid is yes" does.
    const what = c?.kind === "yesno" ? sayFilter(sheet, { column, is: "any", values: names }) : list(names);
    const part = marked.reduce((n, x) => n + (x.g.part ?? 0), 0), one = marked.length === 1 ? marked[0] : undefined;
    const sum = marked.reduce((n, x) => n + (x.g.value ?? 0), 0), col = m.of === "rows" || m.of === "different" ? undefined : sheet.columns[m.column];
    const shown = one ? one.g.shown : col ? showNumber(col, sum) : sum.toLocaleString("en-US");
    return { ...out, title: `${what}, as a share of ${m.of === "rows" ? "the rows" : col?.name ?? ""}`, big: one?.g.partShown ?? showPart(part), from: marked.length ? `${shown} of ${a.all.shown}${m.of === "rows" ? " rows" : ""}` : "None of the rows", press: one ? one.i : marked.length ? "all" : null };
  }
  if (a.kept && q.groupsWhere) {
    const { groups, of } = a.kept, rows = a.rows.length - (a.dropped?.rows ?? 0);
    return { ...out, title: `${cap(noun(2))} with ${resultWords(sheet, m, q.groupsWhere)}`, big: `${groups.toLocaleString("en-US")} of ${of.toLocaleString("en-US")}`, from: groups ? `from ${rows === a.rows.length ? "all" : `${rows.toLocaleString("en-US")} of`} ${many(a.rows.length, "row")}` : "Nothing lies within this limit", press: null };
  }
  return out;
}

/** What puts a group first, for "which month was the best": "the most Income", "the lowest average Price". "" where no few words say it. */
function firstOf(sheet: Sheet, { measure: m, order }: Question): string {
  const down = order === "least", name = m.of === "rows" ? "" : sheet.columns[m.column]?.name ?? "";
  if (m.of === "rows") return `the ${down ? "fewest" : "most"} rows`;
  if (m.of === "sum") return `the ${down ? "least" : "most"} ${name}`;
  if (m.of === "different") return `the ${down ? "fewest" : "most"} different values of ${name}`;
  if (m.of === "average" || m.of === "middle") return `the ${down ? "lowest" : "highest"} ${m.of === "average" ? "average" : "middle value of"} ${name}`;
  return (m.of === "lowest") === down ? `the ${measureName(m.of, sheet.columns[m.column]).toLowerCase()} ${name}` : "";
}

/** From how many of the rows a figure was worked out. */
function rowsWords(sheet: Sheet, a: Answer): string {
  const n = a.rows.length, all = many(sheet.rows, "row");
  if (!n) return "No row fits these conditions";
  if (a.question.measure.of === "rows") return n < sheet.rows ? `of ${all}` : "in the whole table";
  return n < sheet.rows ? `from ${n.toLocaleString("en-US")} of ${all}` : `from all ${all}`;
}

function pickLines(sheet: Sheet, { question: q, rows, tied }: Answer): string[] {
  const p: Question["pick"] = q.pick, c = p && sheet.columns[p.column];
  if (!p || !c || !rows.length) return [];
  if (tied) return [`${many(tied.rows.length, "more row")} ${tied.rows.length === 1 ? "has" : "have"} ${tied.shown} too, and ${tied.rows.length === 1 ? "is" : "are"} not among these.`];
  const one = rows.length === 1;
  return rows.length < p.top ? [`Only ${many(rows.length, "row")} ${one ? "has" : "have"} a ${c.kind === "date" ? "date" : "figure"} in ${c.name}${q.only.length ? ` and ${one ? "fits" : "fit"} the conditions` : ""}, so there are no more to show.`] : [];
}

export interface Telled { row: number; name: string; more: string; shown: string }
/** The rows of "the 5 highest" as a short list: what each is, what else says which one it is, and the value that put it there. */
export function toldRows(sheet: Sheet, a: Answer): Telled[] {
  const p = a.question.pick;
  if (!p) return [];
  const { name, more } = telling(sheet, p.column), cell = (r: number, c: number | null): string => (c === null ? "" : sheet.text(r, c).replace(/\s+/g, " ").trim());
  return a.rows.map((row) => {
    const rest = more.map((c) => cell(row, c)).filter(Boolean), own = cell(row, name);
    return { row, name: own || rest.shift() || `Row ${(row + 1).toLocaleString("en-US")}`, more: rest.join(" · "), shown: sheet.text(row, p.column).trim() };
  });
}
