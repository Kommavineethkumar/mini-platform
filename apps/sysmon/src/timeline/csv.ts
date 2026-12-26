// The whole record as a table for a spreadsheet: one row a slot, one row for each time nothing was recorded, and a pair of columns
// for each part of Mini. Times are the reader's own, in a form every spreadsheet reads. Pure.
import { gapWords } from "./read";
import { MINUTE, type Slot, type UseRecord } from "./record";

const two = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const time = (t: number) => { const d = new Date(t); return `${day(d)} ${two(d.getHours())}:${two(d.getMinutes())}`; };
/** A cell that starts like a formula is written as text, so a spreadsheet does not run it. */
const cell = (v: string | number | null) => { const s = v === null ? "" : typeof v === "string" && /^[=+\-@\t]/.test(v) ? `'${v}` : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const mb = (n: number | null) => (n === null ? null : Math.round((n / 1024 ** 2) * 10) / 10), tenth = (n: number) => Math.round(n * 10) / 10;

export const csvName = (now: number): string => `mini-use-${day(new Date(now))}.csv`;

export function toCsv(r: UseRecord): string {
  const weight = new Map<string, number>();
  for (const s of r.slots) for (const p of s.parts) weight.set(p.name, (weight.get(p.name) ?? 0) + p.mem * s.weight);
  const names = [...weight].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const head = ["From", "To", "Minutes", "Memory (MB)", "Highest memory (MB)", "Processor (% of one core)", "Highest processor (%)", "Disk (MB)", ...names.flatMap((n) => [`${n}: memory (MB)`, `${n}: processor (%)`]), "Note"];
  const row = (s: Slot) => {
    const by = new Map(s.parts.map((p) => [p.name, p]));
    return [time(s.from), time(s.to), tenth(s.weight / MINUTE), mb(s.mem), mb(s.memTop), tenth(s.cpu), tenth(s.cpuTop), mb(s.disk), ...names.flatMap((n) => { const p = by.get(n); return [p ? mb(p.mem) : null, p ? tenth(p.cpu) : null]; }), null];
  };
  const rows: { t: number; cells: (string | number | null)[] }[] = r.slots.map((s) => ({ t: s.from, cells: row(s) }));
  for (const g of r.gaps) rows.push({ t: g.from + 1, cells: [time(g.from), time(g.to), null, null, null, null, null, null, ...names.flatMap(() => [null, null]), `Nothing recorded: ${gapWords(g)}`] });
  // The mark in front tells a spreadsheet that the text is UTF-8.
  return `\ufeff${[head, ...rows.sort((a, b) => a.t - b.t).map((x) => x.cells)].map((cells) => cells.map(cell).join(",")).join("\r\n")}\r\n`;
}
