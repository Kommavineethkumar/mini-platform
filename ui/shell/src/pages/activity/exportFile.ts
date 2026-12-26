// Activity as a file (pure): a report to read, or a table for a spreadsheet. The third, JSON, is `exportPayload` (logic.ts), which
// keeps the log as written. These two are to be read and passed on, so they hold the words the page shows, with numbers masked.
import type { ActivityEvent } from "@mini/types";
import { actorLabel, type AppNames } from "../common/actors";
import { appWords } from "../../state/askWords";
import { clock, dayHeading, fullTime, plural } from "../common/format";
import { resultView } from "./logic";
import { didWhat, lengthOf, outcomeWords, storiesOf, toneOf, type RunMark, type Story } from "./stories";

export type ExportKind = "report" | "table" | "json";
export interface ExportWords { names: AppNames; line: (e: ActivityEvent) => string; title: (s: Story, marks: ReadonlyMap<string, RunMark>) => string; workspace: (id: string) => string | undefined; marks?: ReadonlyMap<string, RunMark> }

const appOf = (e: Pick<ActivityEvent, "appId">, names: AppNames) => (e.appId ? names[e.appId] ?? appWords(e.appId) : "");
const p2 = (n: number) => String(n).padStart(2, "0");
/** "mini-activity-20261226.csv" */
export function fileName(ext: string, now = Date.now()): string {
  const d = new Date(now);
  return `mini-activity-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}.${ext}`;
}

/**
 * One cell. A spreadsheet runs a cell that starts like a formula, and what an app or a page wrote into the log must never run in the
 * person's spreadsheet: such a cell gets a leading apostrophe, which spreadsheets show as plain text.
 */
export function csvCell(v: string): string {
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/** The local time as spreadsheets read it: "2026-12-26 14:05:09". */
export function sheetTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
/** A row for each event, newest first, with a mark in front so that spreadsheets read names in any language. */
export function toTable(events: readonly ActivityEvent[], w: ExportWords): string {
  const rows = events.map((e) => [sheetTime(e.at), actorLabel(e.actor, w.names), appOf(e, w.names), w.line(e), resultView(e).text, (e.context?.workspace && w.workspace(e.context.workspace)) || "", e.task ? w.marks?.get(e.task)?.title ?? e.task : ""]);
  return `\uFEFF${[["Time", "Who", "App", "What", "Result", "Workspace", "Task"], ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** Words from the log in a Markdown line: nothing in them makes a link, a heading or a picture. */
export const plainLine = (s: string): string => s.replace(/\s+/g, " ").trim().replace(/[\\`*_[\]<>#|!]/g, "\\$&");

const NO_MARKS: ReadonlyMap<string, RunMark> = new Map();
const WENT_WRONG_MAX = 50;
/** A page to read: the sum, what went wrong, then each day's jobs, the newest day first. */
export function toReport(events: readonly ActivityEvent[], w: ExportWords, about: { filters: string; capped: boolean; now?: number }): string {
  const now = about.now ?? Date.now(), stories = storiesOf(events), line = (e: ActivityEvent) => plainLine(w.line(e));
  const first = events[events.length - 1], last = events[0];
  const apps = new Map<string, number>();
  for (const e of events) { const a = appOf(e, w.names); if (a) apps.set(a, (apps.get(a) ?? 0) + 1); }
  const top = [...apps].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const tasks = stories.filter((s) => s.task).length, wrong = events.filter((e) => { const t = toneOf(e); return t === "failed" || t === "denied"; });
  const answers = events.filter((e) => e.detail?.decision !== undefined).length;
  const who = (e: ActivityEvent) => plainLine([actorLabel(e.actor, w.names), appOf(e, w.names)].filter((x, i, all) => x && all.indexOf(x) === i).join(", "));
  const out: string[] = ["# Activity in Mini", ""];
  if (first && last) out.push(`${fullTime(first.at)} to ${fullTime(last.at)}`, "");
  if (about.filters) out.push(`Only: ${plainLine(about.filters)}`, "");
  out.push("## In short", "", `- ${plural(events.length, "thing")} happened${tasks ? `, in ${plural(tasks, "agent task")} and ${plural(stories.length - tasks, "other job")}` : ""}.`);
  const went = outcomeWords({ ok: 0, asked: 0, denied: wrong.filter((e) => toneOf(e) === "denied").length, failed: wrong.filter((e) => toneOf(e) === "failed").length }).map((o) => o.text);
  out.push(went.length ? `- ${went.join(", ")}.` : "- Everything worked.");
  if (answers) out.push(`- You were asked and answered ${plural(answers, "time")}.`);
  if (top.length) out.push(`- Most active: ${top.map(([a, n]) => `${plainLine(a)} (${n.toLocaleString()})`).join(", ")}.`);
  if (about.capped) out.push(`- This is the newest ${events.length.toLocaleString()}. There is more in Mini.`);
  if (wrong.length) {
    out.push("", "## What did not go through", "");
    for (const e of wrong.slice(0, WENT_WRONG_MAX)) out.push(`- ${dayHeading(e.at, now)} ${clock(e.at)}: ${line(e)} (${who(e)}). ${resultView(e).text}.`);
    if (wrong.length > WENT_WRONG_MAX) out.push(`- And ${(wrong.length - WENT_WRONG_MAX).toLocaleString()} more.`);
  }
  out.push("", "## Day by day");
  let day = "";
  for (const s of stories) {
    const d = dayHeading(s.to, now), one = s.events[0];
    if (!one) continue;
    if (d !== day) { out.push("", `### ${d}`, ""); day = d; }
    if (s.events.length === 1 && !s.task) { out.push(`- ${clock(one.at)}: ${line(one)} (${who(one)})${toneOf(one) === "ok" ? "" : `. ${resultView(one).text}`}`); continue; }
    const did = didWhat(s.events, line, 6), facts = [plural(s.events.length, "step"), lengthOf(s.to - s.from), ...outcomeWords(s.counts).map((o) => o.text)].filter(Boolean).join(", ");
    out.push(`- ${clock(s.from)}: **${plainLine(w.title(s, w.marks ?? NO_MARKS))}** (${facts}). ${did.shown.map((x) => `${x.line}${x.times > 1 ? ` ${x.times} times` : ""}`).join("; ")}${did.more ? `; ${did.more} more` : ""}.`);
  }
  return `${out.join("\n")}\n`;
}
