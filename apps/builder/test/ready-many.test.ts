// @vitest-environment happy-dom
// The ready-made apps with many records: what a page goes through to draw itself. Counted, not timed, so it says the same on any
// computer. How long it takes in a real browser: tools/builder-eval/big.mjs.
import type { Window } from "happy-dom";
import { expect, it } from "vitest";
import { composePage, type ReadyPage } from "../src/core/ready/made";
import runsheet from "../src/core/ready/pages/runsheet";
import { RECORD_PREFIX, SEEDED_KEY } from "../src/core/app/records";
import { openApp } from "./smokeRun";

type Row = Record<string, unknown>;
const DAY = 86_400_000;
const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

/** The app opened with these records. `reads`: how often it read a whole table; `parsed`: how often a text was made a date. */
async function open(page: ReadyPage | string, tables: Record<string, Row[]>, as: (by: { win: Window; reads: () => number; parsed: () => number; all: (sel: string) => HTMLElement[] }) => void) {
  const seed: Record<string, unknown> = { [SEEDED_KEY]: "1" };
  for (const [table, list] of Object.entries(tables)) list.forEach((r, i) => { seed[`${RECORD_PREFIX}${table}:${table}${i}`] = { id: `${table}${i}`, createdAt: 1000 + i, updatedAt: 1000 + i, ...r }; });
  const html = (typeof page === "string" ? page : composePage(page).html)
    .replace(/^const TABLES = (.*);$/m, "window.reads = window.parsed = 0;\nconst TABLES = Object.fromEntries(Object.entries($1).map(([k, t]) => [k, { ...t, all: (...a) => { window.reads++; return t.all(...a); } }]));")
    .replace("const asDate = (date) => new Date(", "const asDate = (date) => ++window.parsed && new Date(")
    .replace(/^(const ms = .*)\+new Date\(at\)/m, "$1+(window.parsed++, new Date(at))");
  const { win, close } = await openApp(html, seed as Record<string, string>);
  const n = win as unknown as { reads: number; parsed: number };
  try { as({ win, reads: () => n.reads, parsed: () => n.parsed, all: (sel) => [...win.document.querySelectorAll(sel)] as unknown as HTMLElement[] }); } finally { await close(); }
}

it("Event day: every event it has is read once, not again for each event", { timeout: 60_000 }, async () => {
  const some = (n: number) => ({ events: Array.from({ length: n }, (_, i) => ({ name: `Event ${i}`, day: day(i - n + 3) })), lines: Array.from({ length: n }, (_, i) => ({ event: `events${i}`, what: "Doors open", at: `${day(i - n + 3)}T09:00`, minutes: 15 })) });
  const seen: number[] = [];
  for (const n of [10, 80]) await open(runsheet, some(n), ({ reads, all }) => { seen.push(reads()); expect(all("#events > .item").length).toBe(n); });
  expect(seen[1]).toBe(seen[0]);
});
