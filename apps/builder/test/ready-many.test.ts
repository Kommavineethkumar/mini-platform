// @vitest-environment happy-dom
// The ready-made apps with many records: what a page goes through to draw itself. Counted, not timed, so it says the same on any
// computer. How long it takes in a real browser: tools/builder-eval/big.mjs.
import type { Window } from "happy-dom";
import { expect, it, vi } from "vitest";
import { makeReady } from "../src/core/ready";
import { composePage, type ReadyPage } from "../src/core/ready/made";
import courses from "../src/core/ready/pages/courses";
import garage from "../src/core/ready/pages/garage";
import homes from "../src/core/ready/pages/homes";
import launch from "../src/core/ready/pages/launch";
import rooms from "../src/core/ready/pages/rooms";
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

it("Launch checklist: the days of many launches are read as dates once for each drawing, not for each two that are compared", { timeout: 60_000 }, async () => {
  const seen: number[] = [];
  for (const n of [30, 300]) await open(launch, { launches: Array.from({ length: n }, (_, i) => ({ name: `Launch ${i}`, day: day((i % 10) - 5) })) }, ({ parsed }) => seen.push(parsed()));
  // A longer list draws up to a hundred rows, each with its date in words.
  expect((seen[1] as number) - (seen[0] as number)).toBeLessThan(600);
});

it("Courses: when dates begin and end is worked out once for each drawing, not for every two that may meet", { timeout: 60_000 }, async () => {
  const n = 80;
  await open(courses, { courses: [{ course: "First aid" }], sessions: Array.from({ length: n }, (_, i) => ({ course: "courses0", at: `${day(i + 1)}T09:00`, until: "11:00", places: 10, trainer: "Ana Costa", where: "Hall" })) }, ({ parsed, all }) => {
    expect(all("#days > ul > *").length).toBe(n);
    // Two moments and a few days of each date, in each of the few drawings of an app that opens.
    expect(parsed()).toBeLessThan(n * 20);
  });
});

it("Rooms, Garage, Homes and the apps with a list: what puts names in the order of their numbers is made once, however many there are", { timeout: 60_000 }, async () => {
  const names = (n: number, field: string, more = {}) => Array.from({ length: n }, (_, i) => ({ [field]: `No ${(i * 7) % n}`, ...more }));
  const made = vi.spyOn(Intl, "Collator"), plain = String.prototype.localeCompare;
  let anew = 0;
  String.prototype.localeCompare = function (this: string, to: string, lang?: Intl.LocalesArgument, how?: Intl.CollatorOptions) { if (how) anew++; return plain.call(this, to, lang, how); };
  try {
    const desk = (await makeReady("equipment")).html;
    for (const [page, tables] of [[rooms, (n: number) => ({ rooms: names(n, "name") })], [garage, (n: number) => ({ cars: names(n, "plate") })], [homes, (n: number) => ({ homes: names(n, "home") })], [desk, (n: number) => ({ items: names(n, "name") })]] as const) {
      const seen: number[] = [];
      for (const n of [10, 60]) { const from = made.mock.calls.length + anew; await open(page, tables(n), () => undefined); seen.push(made.mock.calls.length + anew - from); }
      expect(seen[1]).toBe(seen[0]);
    }
  } finally { String.prototype.localeCompare = plain; made.mockRestore(); }
});
