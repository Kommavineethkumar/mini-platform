// @vitest-environment happy-dom
// Team leave over the turn of a year, as whoever keeps it does it: half days, days nobody works, and what is left from the year before.
import { expect, it } from "vitest";
import { SEEDED_KEY } from "../src/core/app/records";
import { makeReady } from "../src/core/ready";
import { openApp } from "./smokeRun";

type Row = { id: string } & Record<string, unknown>;
type Kept = Record<"people" | "leave" | "extra" | "holidays", { all(): Row[]; add(v: object): Row; update(id: string, v: object): void }>;
const drawn = () => new Promise((r) => setTimeout(r, 20));
const NOW = new Date().getFullYear();
/** The first Monday of March of a year, and days after it. */
const march = (year: number, more = 0) => { const d = new Date(year, 2, 1, 12); d.setDate(d.getDate() + ((8 - d.getDay()) % 7) + more); return `${year}-03-${String(d.getDate()).padStart(2, "0")}`; };

async function team(run: (at: { kept: Kept; text(): string; press(words: string): Promise<void>; card(name: string): string; has(words: string): boolean; headline(): string }) => Promise<void>, saved: Record<string, unknown> = {}) {
  const { win, close } = await openApp((await makeReady("leave")).html.replace("const MAIN = ", "window.kept = TABLES;\nconst MAIN = "), saved as Record<string, string>);
  const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLElement[];
  const button = (words: string) => all("button, [role=tab]").find((b) => b.textContent?.trim().startsWith(words) && !b.closest("[hidden]"));
  try {
    await run({
      kept: (win as unknown as { kept: Kept }).kept,
      text: () => win.document.querySelector("main")?.textContent ?? "",
      press: async (words) => { const el = button(words); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); },
      card: (name) => all("#people-list li").find((l) => l.textContent?.includes(name))?.textContent ?? "",
      has: (words) => !!button(words),
      headline: () => win.document.querySelector("header")?.textContent ?? "",
    });
  } finally { await close(); }
}

it("counts mornings or afternoons as half a day, and both together as one", () => team(async (p) => {
  const ana = p.kept.people.add({ name: "Ana Costa", daysAYear: 25 }), book = (dayPart?: string, from = march(NOW), until = from) => p.kept.leave.add({ person: ana.id, from, until, answer: "Agreed", ...(dayPart && { dayPart }) });
  await p.press("People");
  book("Mornings only");
  await drawn();
  expect(p.card("Ana Costa")).toContain("24.5 of 25 days left");
  book("Afternoons only");
  await drawn();
  expect(p.card("Ana Costa")).toContain("24 of 25 days left");
  // A week of afternoons is two and a half; one from before there were halves is whole.
  book("Afternoons only", march(NOW, 7), march(NOW, 11));
  book(undefined, march(NOW, 14));
  await drawn();
  expect(p.card("Ana Costa")).toContain("20.5 of 25 days left");
  await p.press("Ana Costa");
  expect(p.text()).toMatch(/afternoons only \u00b7 2\.5 days/);
}));

it("takes a day off for all off nobody's leave", () => team(async (p) => {
  const ana = p.kept.people.add({ name: "Ana Costa", daysAYear: 25 });
  p.kept.leave.add({ person: ana.id, from: march(NOW), until: march(NOW, 6), answer: "Agreed" });
  await p.press("People");
  expect(p.card("Ana Costa")).toContain("20 of 25 days left");
  p.kept.holidays.add({ what: "Spring holiday", day: march(NOW, 2) });
  // One on a Saturday changes nothing.
  p.kept.holidays.add({ what: "Open day", day: march(NOW, 5) });
  await drawn();
  expect(p.card("Ana Costa")).toContain("21 of 25 days left");
  await p.press("Days off for all");
  expect(p.text()).toContain("Spring holiday");
}));

it("shows the days of another year, and brings over what was left with one press", () => team(async (p) => {
  const ana = p.kept.people.add({ name: "Ana Costa", daysAYear: 25 }), tom = p.kept.people.add({ name: "Tom Reed", daysAYear: 20 });
  p.kept.people.add({ name: "Mira Olsen", daysAYear: null });
  p.kept.leave.add({ person: ana.id, from: march(NOW), until: march(NOW, 4), answer: "Agreed" });
  p.kept.leave.add({ person: tom.id, from: march(NOW + 1), until: march(NOW + 1), answer: "Asked" });
  await p.press("People");
  // This year goes on: nothing is left over yet, and nobody was here in the year before.
  expect(p.has("Bring over")).toBe(false);
  await p.press("Next year");
  expect(p.has("Bring over")).toBe(false);
  expect(p.card("Tom Reed")).toContain("19 of 20 days left");
  expect(p.card("Ana Costa")).toContain("25 of 25 days left");
  expect(p.card("Mira Olsen")).toContain(`0 days booked in ${NOW + 1}`);
  // Given by hand, for that year alone.
  p.kept.extra.add({ person: ana.id, days: 3, year: String(NOW + 1), why: "Ten years here" });
  await drawn();
  expect(p.card("Ana Costa")).toContain("28 of 28 days left");
  await p.press("Year before");
  expect(p.card("Ana Costa")).toContain("20 of 25 days left");
}));

// People from last year, as they are kept: without the fields that came later.
const lastYear = (id: string, values: object) => ({ ...values, id, createdAt: +new Date(NOW - 1, 1, 1), updatedAt: +new Date(NOW - 1, 1, 1) });
const KEPT = {
  [SEEDED_KEY]: "1",
  "tb:people:ana": lastYear("ana", { name: "Ana Costa", daysAYear: 25, notes: "" }),
  "tb:people:tom": lastYear("tom", { name: "Tom Reed", daysAYear: 1, notes: "" }),
  "tb:leave:one": lastYear("one", { person: "ana", what: "", from: march(NOW - 1), until: march(NOW - 1, 4), answer: "Agreed" }),
  "tb:leave:two": lastYear("two", { person: "tom", what: "", from: march(NOW - 1), until: march(NOW - 1), answer: "Agreed" }),
};
it("brings the days over once, with Undo, and two computers at once count once", () => team(async (p) => {
  await p.press("People");
  expect(p.card("Ana Costa")).toContain("25 of 25 days left");
  await p.press(`Bring over what is left from ${NOW - 1}`);
  expect(p.card("Ana Costa")).toContain("45 of 45 days left");
  await p.press("Undo");
  expect(p.card("Ana Costa")).toContain("25 of 25 days left");
  await p.press(`Bring over what is left from ${NOW - 1}`);
  // Nothing was left for Tom.
  expect(p.kept.extra.all().map((x) => [x.person, x.days, x.year])).toEqual([["ana", 20, String(NOW)]]);
  expect(p.has("Bring over")).toBe(false);
  p.kept.extra.add({ person: "ana", days: 20, year: String(NOW), why: "", broughtFrom: String(NOW - 1) });
  await drawn();
  expect(p.card("Ana Costa")).toContain("45 of 45 days left");
}, KEPT));

it("counts what somebody corrects, whichever of two brought over at once it is", () => team(async (p) => {
  await p.press("People");
  const both = [1, 2].map(() => p.kept.extra.add({ person: "ana", days: 20, year: String(NOW), why: "", broughtFrom: String(NOW - 1) }));
  // Five may go over at most.
  for (const [n, one] of both.entries()) {
    await drawn();
    p.kept.extra.update(one.id, { days: 5 + n });
    await drawn();
    expect(p.card("Ana Costa")).toContain(`${30 + n} of ${30 + n} days left`);
  }
}, KEPT));

it("shows somebody with a morning and an afternoon off on one day once", () => team(async (p) => {
  const ana = p.kept.people.add({ name: "Ana Costa", daysAYear: 25 }), d = new Date(), now = `${NOW}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  for (const dayPart of ["Mornings only", "Afternoons only"]) p.kept.leave.add({ person: ana.id, from: now, until: now, dayPart, answer: "Agreed" });
  await drawn();
  expect(p.headline()).toMatch(/Away today: Ana Costa(?!, Ana)/);
  expect(p.text()).not.toContain("Ana Costa, Ana Costa");
}));

it("counts the days of somebody who works fewer days a week without a tail of figures, also those brought over", () => team(async (p) => {
  await p.press("People");
  expect(p.card("Ana Costa")).toContain("22.4 of 22.4 days left");
  await p.press(`Bring over what is left from ${NOW - 1}`);
  expect(p.kept.extra.all().map((x) => x.days)).toEqual([15.4]);
  expect(p.card("Ana Costa")).toContain("37.8 of 37.8 days left");
}, {
  [SEEDED_KEY]: "1",
  "tb:people:ana": lastYear("ana", { name: "Ana Costa", daysAYear: 22.4, notes: "" }),
  "tb:leave:one": lastYear("one", { person: "ana", what: "", from: march(NOW - 1), until: march(NOW - 1, 8), answer: "Agreed" }),
}));
