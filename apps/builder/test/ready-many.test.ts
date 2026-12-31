// @vitest-environment happy-dom
/// <reference types="vite/client" />
// The ready-made apps with many records: what a page goes through to draw itself. Counted, not timed, so it says the same on any
// computer. How long it takes in a real browser: tools/builder-eval/big.mjs.
import type { Window } from "happy-dom";
import { expect, it, vi } from "vitest";
import { makeReady } from "../src/core/ready";
import { composePage, type ReadyPage } from "../src/core/ready/made";
import courses from "../src/core/ready/pages/courses";
import garage from "../src/core/ready/pages/garage";
import homes from "../src/core/ready/pages/homes";
import hotel from "../src/core/ready/pages/hotel";
import launch from "../src/core/ready/pages/launch";
import roadmap from "../src/core/ready/pages/roadmap";
import rooms from "../src/core/ready/pages/rooms";
import runsheet from "../src/core/ready/pages/runsheet";
import support from "../src/core/ready/pages/support";
import { RECORD_PREFIX, SEEDED_KEY } from "../src/core/app/records";
import { openApp } from "./smokeRun";

type Row = Record<string, unknown>;
const DAY = 86_400_000;
const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const WORDS = "invoice phone garden photo report launch survey boiler lease budget meeting printer catalogue passport colour Spanish".split(" ");
/** Three words that go by a number, the same every time. */
const words = (n: number) => [n * 7, n * 3 + 1, n * 5 + 2].map((x) => WORDS[(x + (x >> 4)) % WORDS.length]).join(" ");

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

/** The idea a request goes with as Product roadmap has always found it: every idea read anew. */
const COMMON = new Set("about after also been before can could does each from have into just like make many more need only over please should some than that their them then there they this want what when where which with would your".split(" "));
const stems = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !COMMON.has(w)).map((w) => w.slice(0, 5)));
function likely(ask: string, ideas: { title: string; all: string }[]): string | undefined {
  const said = stems(ask);
  let best: string | undefined, most = 0;
  for (const i of ideas) {
    const name = stems(i.title), all = stems(i.all), both = [...said].filter((w) => all.has(w)), named = both.filter((w) => name.has(w)).length, n = both.length + named;
    if (n > most && (both.length > 1 || named > name.size / 2)) { best = i.title; most = n; }
  }
  return best;
}

it("Product roadmap: hundreds of ideas are not written out in the row of each request, and each request still gets its idea", { timeout: 60_000 }, async () => {
  const items = Array.from({ length: 300 }, (_, n) => ({ title: `${words(n)} ${n}`, why: n % 2 ? words(n + 5) : "", stage: "New", size: "Not sized", done: false }));
  const asks = Array.from({ length: 160 }, (_, n) => ({ what: `${words(n * 11 + 3)}`, customer: `Customer ${n}`, detail: n % 3 ? "" : words(n + 40), ...(n < 40 ? { item: `items${n * 7}` } : {}) }));
  await open(roadmap, { items, asks }, ({ win, all }) => {
    const picks = all("#sort select") as unknown as HTMLSelectElement[];
    expect(picks.length).toBe(100);
    expect(all("#sort option").length).toBe(100);
    // Opened with the keyboard or the pointer it has every idea by name, once, and only that one.
    const [one, two] = picks as [HTMLSelectElement, HTMLSelectElement];
    one.dispatchEvent(new win.Event("focus") as unknown as Event);
    one.dispatchEvent(new win.Event("pointerdown") as unknown as Event);
    const names = [...one.querySelectorAll("option")].slice(1).map((o) => o.textContent ?? "");
    expect(names).toEqual(items.map((i) => i.title).sort((a, b) => a.localeCompare(b)));
    expect(two.querySelectorAll("option").length).toBe(1);

    const known = items.map((i, n) => ({ title: i.title, all: [i.title, i.why, ...asks.filter((a) => "item" in a && a.item === `items${n}`).map((a) => a.what)].join(" ") }));
    const rows = all("#sort > .asked").slice(0, 100), got = rows.map((li) => [...li.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "").find((w) => w.startsWith("Goes with "))?.slice(10).split(":")[0]);
    expect(got.filter(Boolean).length).toBeGreaterThan(20);
    expect(got).toEqual(asks.slice(40, 140).map((a) => likely(`${a.what} ${a.detail}`, known)));
  });
});

it("Product roadmap: a few ideas are there to pick at once", async () => {
  await open(roadmap, { items: [{ title: "B" }, { title: "A" }], asks: [{ what: "Something", customer: "Ana" }] }, ({ all }) => expect(all("#sort option").map((o) => o.textContent)).toEqual(["Goes with\u2026", "A", "B"]));
});

it("Product roadmap: the notes of a release read each table once, however many ideas are in it", { timeout: 60_000 }, async () => {
  const seen: number[] = [];
  for (const n of [5, 40]) await open(roadmap, { releases: [{ name: "Spring", day: day(9), state: "Planned" }], items: Array.from({ length: n }, (_, i) => ({ title: `Idea ${i}`, stage: "Now", release: "releases0" })), asks: Array.from({ length: n }, (_, i) => ({ what: `Ask ${i}`, customer: "Ana", item: `items${i}` })) }, ({ all, reads }) => {
    const from = reads();
    all('button[data-key="notes"]')[0]?.click();
    seen.push(reads() - from);
    expect((all("#copy-text")[0] as HTMLTextAreaElement).value.match(/^- Idea/gm)?.length).toBe(n);
  });
  expect(seen[1]).toBe(seen[0]);
});

it("Hotel rooms and Support: a press that goes through every room or answer reads each table once, however many there are", { timeout: 60_000 }, async () => {
  const pressed = async (page: ReadyPage, tables: (n: number) => Record<string, Row[]>, button: string, shows: string) => {
    const seen: number[] = [];
    for (const n of [5, 40]) await open(page, tables(n), ({ all, reads }) => { const from = reads(); all(button)[0]?.click(); seen.push(reads() - from); expect((all("dialog[open]")[0] as HTMLElement).textContent).toContain(shows); });
    expect(seen[1]).toBe(seen[0]);
  };
  await pressed(hotel, (n) => ({ rooms: Array.from({ length: n }, (_, i) => ({ room: `${i + 1}`, plan: "Leaves", planFor: day(0), state: "To clean" })), asks: [{ what: "Towels", room: "rooms1" }] }), "#share", "Who cleans the");
  await pressed(support, (n) => ({ requests: [{ title: "Where is my parcel", text: "It is late", from: "Ana", state: "New" }], answers: Array.from({ length: n }, (_, i) => ({ title: `Parcel ${i}`, text: "Soon." })), messages: [{ request: "requests0", text: "Hello", kind: "Reply", answer: "answers2" }] }), "#use", "Parcel 2");
});

it("gives what is copied as a function in every app, so that each table is read once for it", () => {
  const pages = import.meta.glob<string>("../src/core/ready/pages/*.html", { eager: true, query: "?raw", import: "default" });
  // copyText("For the owner", forOwner(h)) goes through the records before it is asked to.
  const made = Object.entries(pages).filter(([, html]) => html.includes("//together")).flatMap(([name, html]) => [...html.matchAll(/copyText\((?:"[^"]*"|`(?:[^`$]|\$\{[^}]*\})*`|[\w.]+), [a-z]\w*\([^;]{0,20}/g)].map((m) => `${name.split("/").pop()}: ${m[0]}`));
  expect(made).toEqual([]);
});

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

it("Rooms: a hundred at a time, on the day and in the week, with the rest one press away", { timeout: 60_000 }, async () => {
  await open(rooms, { rooms: Array.from({ length: 130 }, (_, i) => ({ name: `Room ${i + 1}`, turn: false })) }, ({ all }) => {
    expect(all("#plan > .lane-of:not(.top)").length).toBe(100);
    expect(all("#sheet > tr").length).toBe(101);
    expect(all("#plan > div button").at(-1)?.textContent).toBe("Show 30 more of 30");
    // In the order of their numbers, not of their letters.
    expect(all("#plan .lane-of strong").slice(0, 11).map((el) => el.textContent)).toEqual(Array.from({ length: 11 }, (_, i) => `Room ${i + 1}`));
    all("#plan > div button").at(-1)?.click();
    expect(all("#plan > .lane-of:not(.top)").length).toBe(130);
  });
});
