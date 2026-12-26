// The cards of a session as a table for a spreadsheet (CSV): a row for each card, lane by lane, in the report's own order. Pure.
import { NOBODY_YET } from "./cardDays";
import { labelText, type Report } from "./report";

/** What a spreadsheet would run instead of show, also behind spaces, an apostrophe, or in the wide forms some of them read. */
const FORMULA = /^[\s'\u200b\ufeff]*[=+\-@|\t\r\uff1d\uff0b\uff0d\uff20]/;

/** One cell: a person's words that start like a formula stay words, with an apostrophe in front. */
export function cell(value: string | number): string {
  const text = typeof value === "number" ? String(value) : FORMULA.test(value) ? `'${value}` : value;
  return `"${text.replace(/\r\n?/g, "\n").replace(/"/g, '""')}"`;
}

const two = (x: number): string => String(x).padStart(2, "0");
/** A time every spreadsheet reads as one, on this computer's clock: 2026-12-26 14:05. */
function when(at: number): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** `writers`: with who wrote each card, as the report itself says it or leaves it out. While the votes are hidden there is no column for them. */
export function reportCsv(r: Report, { writers }: { writers: boolean }): string {
  const todo = new Map(r.actions.map((a) => [a.id, a]));
  const days = new Map(r.timeline?.rows.map((a) => [a.id, a]));
  const all = [...r.lanes.flatMap((l) => l.cards.map((c) => ({ lane: l.title, c }))), ...r.parked.map((c) => ({ lane: `${c.lane} (parked)`, c }))];
  // A column nobody has anything in is left out, so a small session makes a small table.
  const columns: { name: string; of: (x: (typeof all)[number]) => string | number; always?: true }[] = [
    { name: "Lane", of: (x) => x.lane, always: true },
    { name: "Card", of: (x) => x.c.text, always: true },
    { name: "Label", of: (x) => (x.c.label ? labelText(x.c.label) : "") },
    ...(r.veiled ? [] : [{ name: "Votes", of: (x: (typeof all)[number]) => x.c.votes, always: true as const }]),
    ...(writers ? [{ name: "Written by", of: (x: (typeof all)[number]) => x.c.by, always: true as const }] : []),
    { name: "Points", of: (x) => (x.c.size?.scale === "points" ? Number(x.c.size.size) : "") },
    { name: "Days", of: (x) => (x.c.size?.scale === "days" ? Number(x.c.size.size) : "") },
    { name: "Size", of: (x) => (x.c.size?.scale === "shirts" ? x.c.size.size : "") },
    { name: "Written on", of: (x) => when(x.c.at), always: true },
    { name: "Owner", of: (x) => { const t = days.get(x.c.id); return todo.get(x.c.id)?.owner ?? (t && t.owner !== NOBODY_YET ? t.owner : ""); } },
    { name: "Due", of: (x) => todo.get(x.c.id)?.due ?? "" },
    { name: "Starts", of: (x) => days.get(x.c.id)?.start ?? "" },
    { name: "Ends", of: (x) => days.get(x.c.id)?.end ?? "" },
    { name: "Task", of: (x) => { const a = todo.get(x.c.id); return a?.done ? "Done" : a?.state ?? ""; } },
    { name: "Notes", of: (x) => x.c.notes ?? "" },
    { name: "Checklist", of: (x) => (x.c.steps ?? []).map((s) => `${s.done ? "[x]" : "[ ]"} ${s.text}`).join("\n") },
    { name: "Answers", of: (x) => x.c.answers.join("\n") },
    { name: "From", of: (x) => x.c.origin ?? "" },
    { name: "Link", of: (x) => x.c.link?.url ?? "" },
    { name: "Attached", of: (x) => x.c.file ?? (x.c.picture ? "Picture" : "") },
  ];
  const used = columns.filter((k) => k.always || all.some((x) => k.of(x) !== ""));
  // The mark at the start tells a spreadsheet that accents and other scripts are UTF-8.
  return `\uFEFF${[used.map((k) => cell(k.name)), ...all.map((x) => used.map((k) => cell(k.of(x))))].map((row) => row.join(",")).join("\r\n")}\r\n`;
}
