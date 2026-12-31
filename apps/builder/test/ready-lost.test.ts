// @vitest-environment happy-dom
// What a ready-made app must not lose or get wrong when a day goes otherwise than planned: what was typed since, a name, a time, a sum.
import type { Window } from "happy-dom";
import { expect, it, vi } from "vitest";
import { composePage } from "../src/core/ready/made";
import invoice from "../src/core/ready/pages/invoice";
import price from "../src/core/ready/pages/price";
import split from "../src/core/ready/pages/split";
import till from "../src/core/ready/pages/till";
import mood from "../src/core/ready/pages/mood";
import quiz from "../src/core/ready/pages/quiz";
import score from "../src/core/ready/pages/score";
import hotel from "../src/core/ready/pages/hotel";
import jobs from "../src/core/ready/pages/jobs";
import oncall from "../src/core/ready/pages/oncall";
import roadmap from "../src/core/ready/pages/roadmap";
import rooms from "../src/core/ready/pages/rooms";
import { openApp } from "./smokeRun";

type Row = Record<string, unknown> & { id: string; demo?: boolean };
interface Kept { add(v: object): Row; update(id: string, v: object): Row; remove(id: string): Row; all(): Row[]; get(id: string): Row | null }
const drawn = () => new Promise((r) => setTimeout(r, 20));
const two = (n: number) => String(n).padStart(2, "0");
/** A moment as the apps keep it, so many hours from now. */
const at = (hours: number) => { const d = new Date(Date.now() + hours * 3600000); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };
const later = (when: string, days: number) => { const d = new Date(when); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}${when.slice(10)}`; };

async function use(page: Parameters<typeof composePage>[0], as: (by: ReturnType<typeof hands>) => Promise<void>, seed: Record<string, unknown> = {}) {
  const { win, close } = await openApp(composePage(page).html.replace(/^const TABLES = .*;$/m, (line) => `${line}\nwindow.kept = TABLES;`).replace("mini.handed?.(", "((fn) => { window.give = fn; })("), Object.fromEntries(Object.entries({ "app:me": "Tom Reed", ...seed }).map(([k, v]) => [k, JSON.stringify(v)])));
  try { await as(hands(win)); } finally { await close(); }
}
function hands(win: Window) {
  const every = (sel: string) => [...win.document.querySelectorAll(sel)] as unknown as HTMLInputElement[];
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  return {
    win, tell,
    type(sel: string, value: string) { const el = every(sel).find(shown); if (!el) throw new Error(`Nothing to type in: ${sel}`); el.value = value; tell(el, "input"); tell(el, "change"); },
    async send(sel: string) { tell(every(sel).find(shown) as HTMLElement, "submit"); await drawn(); },
    every: (sel: string) => every(sel).filter(shown),
    text: (sel: string) => every(sel).filter(shown).map((el) => (el.textContent ?? "").trim()).join("|"),
    kept: (win as unknown as { kept: Record<string, Kept> }).kept as Record<string, Kept>,
    give: (table: string, id: string, to: string | null) => (win as unknown as { give(t: string, i: string, w: string | null): void }).give(table, id, to),
    async press(words: string) {
      const el = every("button, input[type=checkbox]").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
      if (!el) throw new Error(`Nothing to press: ${words}`);
      el.click();
      await drawn();
    },
    async fill(values: Record<string, string>) {
      for (const [name, value] of Object.entries(values)) { const el = every(`[name="${name}"]`).find(shown) as HTMLInputElement; el.value = value; tell(el, "input"); tell(el, "change"); }
      tell(every("dialog form").find(shown) as HTMLElement, "submit");
      await drawn();
    },
  };
}

it("On call: the week after has the planned times, also when somebody took over early", () => use(oncall, async (by) => {
  const shifts = by.kept.shifts as Kept, ends = at(0.5), day = at(-7), night = at(8);
  shifts.add({ who: "Ana Costa", start: day, end: ends });
  shifts.add({ who: "Tom Reed", start: ends, end: night });
  await drawn();
  await by.press("Take over from Ana");
  expect(by.text("#duty h2")).toBe("Tom Reed");
  await by.press("Shifts");
  await by.press("Same again next week");
  const next = shifts.all().filter((s) => String(s.start) > at(24)).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  expect(next.map((s) => [s.who, s.start, s.end])).toEqual([["Ana Costa", later(day, 7), later(ends, 7)], ["Tom Reed", later(ends, 7), later(night, 7)]]);
}));

it("On call: a plan that ended weeks ago goes on from now, not in the past", () => use(oncall, async (by) => {
  const shifts = by.kept.shifts as Kept;
  for (const n of [-23, -22, -20]) shifts.add({ who: "Ana Costa", start: at(n * 24), end: at(n * 24 + 8) });
  await drawn();
  await by.press("Shifts");
  await by.press("Same again next week");
  const added = shifts.all().filter((s) => String(s.start) > at(-19 * 24));
  expect(added).toHaveLength(3);
  for (const s of added) expect(String(s.end) > at(0)).toBe(true);
  for (const s of added) expect(String(s.start) < at(8 * 24)).toBe(true);
}));

it("On call: where each has a whole week, the next one is whose turn it is, and not the same person again", { timeout: 20_000 }, () => use(oncall, async (by) => {
  const shifts = by.kept.shifts as Kept, week = (n: number) => ({ start: later(at(-24), n * 7), end: later(at(-24), n * 7 + 7) });
  shifts.add({ who: "Ana Costa", ...week(0) });
  shifts.add({ who: "Tom Reed", ...week(1) });
  await drawn();
  await by.press("Shifts");
  const names = () => shifts.all().filter((s) => !s.demo).sort((a, b) => String(a.start).localeCompare(String(b.start))).map((s) => s.who);
  for (let i = 0; i < 3; i++) await by.press("Same again next week");
  expect(names()).toEqual(["Ana Costa", "Tom Reed", "Ana Costa", "Tom Reed", "Ana Costa"]);
  expect(shifts.all().map((s) => s.start)).toContain(week(4).start);
  // Somebody who joins comes round too.
  shifts.add({ who: "Mira Olsen", ...week(5) });
  await drawn();
  for (let i = 0; i < 2; i++) await by.press("Same again next week");
  expect(names().slice(-3)).toEqual(["Mira Olsen", "Tom Reed", "Ana Costa"]);
  for (let i = 0; i < 2; i++) await by.press("Same again next week");
  expect(names().slice(-2)).toEqual(["Mira Olsen", "Tom Reed"]);
}));

it("Guest rooms: a room handed over before the day is planned keeps the name, also once it is planned", () => use(hotel, async (by) => {
  const rooms = by.kept.rooms as Kept, room = rooms.add({ room: "101", plan: "Stays", planFor: at(-24).slice(0, 10), state: "Ready", who: "Ana Costa" });
  await drawn();
  by.give("rooms", room.id, "Ben Hall");
  await drawn();
  expect(by.text("#room")).toContain("Ben Hall cleans it");
  await by.press("Plan today");
  const form = by.every("#say-form")[0] as HTMLElement, box = (name: string) => form.querySelector(`[name="${name}"]`) as HTMLTextAreaElement;
  box("stay").value = ""; box("out").value = "101";
  by.tell(form, "submit");
  await drawn();
  expect(rooms.get(room.id)).toMatchObject({ plan: "Leaves", who: "Ben Hall" });
  // Taken back in Mini: nobody has it today, whoever had it yesterday.
  by.give("rooms", room.id, null);
  expect(rooms.get(room.id)?.who).toBe("");
}));

it("Field jobs: a Done that was a mistake can be removed, and the job is open again", () => use(jobs, async (by) => {
  const all = by.kept.jobs as Kept, job = all.add({ what: "Mend the tap", who: "Tom Reed", day: at(0).slice(0, 10) });
  await drawn();
  await by.press("I am here: Mend the tap");
  await by.press("Done: Mend the tap");
  await by.fill({ text: "New seal" });
  expect(all.get(job.id)?.done).toBe(true);
  await by.press("Finished");
  await by.press("Open Mend the tap");
  by.every("#log button")[0]?.click();
  await drawn();
  await by.press("Remove");
  expect(all.get(job.id)?.done).toBe(false);
  expect(by.text("#job")).toContain("Tom Reed there since");
  await by.press("Undo");
  expect(all.get(job.id)?.done).toBe(true);
  expect(by.text("#job")).toContain("Done");
}));

it("Product roadmap: a release said to be out by mistake can be taken back later", () => use(roadmap, async (by) => {
  const releases = by.kept.releases as Kept, items = by.kept.items as Kept;
  const r = releases.add({ name: "Spring", day: at(48).slice(0, 10) });
  const [done, early, left] = [items.add({ title: "Dark mode", stage: "Now", done: true, release: r.id }), items.add({ title: "Faster start", stage: "Live", done: true, outOn: "2026-01-05", release: r.id }), items.add({ title: "Export", stage: "Now", release: r.id })];
  await drawn();
  await by.press("Releases");
  await by.press("It is out");
  expect(items.get(early.id)?.outOn).toBe("2026-01-05");
  by.win.document.querySelector("[data-mini-toast]")?.remove();
  await by.press("Not out yet");
  expect(releases.get(r.id)).toMatchObject({ state: "Planned", outOn: "", outBy: "" });
  expect(items.get(done.id)).toMatchObject({ stage: "Now", done: true, outOn: "" });
  expect(items.get(early.id)).toMatchObject({ stage: "Live", outOn: "2026-01-05" });
  expect(items.get(left.id)).toMatchObject({ stage: "Now", release: null });
  await by.press("It is out");
  expect(items.get(done.id)?.stage).toBe("Live");
}));

// These keep all they have as one value. Undo takes back only what it is for.
const goods = [{ id: "a", name: "Lemonade", price: 2, c: 1, stock: 10 }, { id: "b", name: "Cake", price: 3, c: 2, stock: 5 }];
it("Till: Undo of a sale leaves the next customer's slip, and every count right", () => use(till, async (by) => {
  const stock = (name: string) => by.every("#goods .good").find((b) => b.textContent?.startsWith(name))?.getAttribute("aria-label");
  const sell = async (name: string) => { by.every("#goods .good").find((b) => b.textContent?.startsWith(name))?.click(); await drawn(); };
  await sell("Lemonade");
  await sell("Lemonade");
  await by.send("#slip");
  await sell("Lemonade");
  await sell("Cake");
  await by.press("Undo");
  expect(by.text("#sold")).toMatch(/Lemonade.*1.*Cake.*1/);
  expect(by.text("#total")).toContain("5");
  // Ten again, less the one on the slip.
  expect(stock("Lemonade")).toContain("9 left");
  expect(by.text("#headline")).not.toContain("taken today");
  // Nothing new on the slip: the sale is there again.
  await by.send("#slip");
  await by.press("Undo");
  expect(by.text("#total")).toContain("5");
  // Cleared by mistake, and noticed after the next press.
  by.every("#clear")[0]?.click();
  await drawn();
  await sell("Cake");
  await by.press("Undo");
  expect(by.text("#total")).toContain("8");
}, { "app:products": goods }));

it("Shared costs: Undo leaves the cost that was added or is being written since", () => use(split, async (by) => {
  await by.press("Remove Petrol");
  by.type("#what", "Firewood"); by.type("#amount", "12");
  await by.press("Undo");
  expect(by.text("#costs")).toContain("Petrol");
  expect(by.every("#what")[0]?.value).toBe("Firewood");
  await by.press("Remove Petrol");
  const box = by.win.document.querySelector("[data-mini-toast] button") as unknown as HTMLElement;
  by.type("#what", "Firewood"); by.type("#amount", "12");
  await by.send("#form");
  box.click();
  await drawn();
  expect(by.text("#costs")).toMatch(/Firewood/);
  expect(by.text("#costs")).toMatch(/Petrol/);
  // It has a cost of one's own in it, so it is no example any more, which "Start my own" would throw away.
  expect(by.text("#example")).toBe("");
}));

it("Price calculator: Undo of a removal leaves what was typed in another product since", () => use(price, async (by) => {
  await by.press("Saved products");
  await by.press("Remove Soap");
  await by.press("Open Candle");
  by.type("#name", "Big candle");
  await by.press("Undo");
  expect(JSON.stringify([...by.win.document.querySelectorAll("#shelf")].map((x) => x.textContent))).toMatch(/Big candle/);
  expect(JSON.stringify([...by.win.document.querySelectorAll("#shelf")].map((x) => x.textContent))).toMatch(/Soap/);
}, { "app:products": [{ id: "p1", name: "Candle", makes: 1, minutes: 10, rate: 20, mode: "markup", pct: 50, tax: 0, round: "none", batch: 1, off: 0, stuff: [{ name: "Wax", qty: 1, price: 2 }], others: [] }, { id: "p2", name: "Soap", makes: 1, minutes: 10, rate: 20, mode: "markup", pct: 50, tax: 0, round: "none", batch: 1, off: 0, stuff: [{ name: "Oil", qty: 1, price: 2 }], others: [] }] }));

it("Invoice: Undo of Mark as paid and of Remove leaves what was typed since", () => use(invoice, async (by) => {
  by.type("#to", "Cedar Bakery");
  await by.press("Mark as paid");
  by.type("#lines .line:not(.line-head) input", "Baking course");
  by.type("#about", "12 Station road");
  await by.press("Undo");
  expect(by.text("#sheet")).toContain("Baking course");
  expect(by.text("#sheet")).toContain("12 Station road");
  expect(by.text("#sheet")).not.toContain("Paid");
  by.every("#drop")[0]?.click();
  await drawn();
  by.type("#to", "Harbour Hotel");
  await by.press("Undo");
  expect(by.win.document.querySelector("#list")?.textContent).toMatch(/Harbour Hotel/);
  expect(by.win.document.querySelector("#list")?.textContent).toMatch(/Cedar Bakery/);
}));

it("Quiz maker: taking out the right answer asks for another one, and makes none right by itself", () => use(quiz, async (by) => {
  await by.press("Change Oceans");
  by.every("#questions .question-row")[0]?.click();
  await drawn();
  await by.press("Take out answer 2");
  expect(by.text("#questions")).toContain("Mark the right answer");
  expect(by.every("#write-play")[0]?.disabled).toBe(true);
  // One before the right one leaves it right.
  by.every('#questions input[type="radio"]')[1]?.click();
  await by.press("Take out answer 1");
  expect(by.every('#questions input[type="radio"]').map((r) => r.checked)).toEqual([true, false]);
}, { "app:quizzes": [{ id: "z", name: "Oceans", about: "", used: 1, questions: [{ id: "q", q: "Which is the largest?", answers: ["Atlantic", "Pacific", "Indian", "Arctic"], right: 1, why: "" }] }] }));

it("Score keeper: Undo of a removed round leaves the points that are being typed, and a round added since", () => use(score, async (by) => {
  const round = async (...points: string[]) => { for (const [i, v] of points.entries()) by.type(`#entry-rows .entry-row:nth-child(${i + 1}) input`, v); await by.send("#entry"); };
  await round("5", "1");
  await round("2", "9");
  by.type("#entry-rows .entry-row:nth-child(1) input", "7");
  await by.press("Correct round 1");
  by.every("#fix-remove")[0]?.click();
  await drawn();
  const box = by.win.document.querySelector("[data-mini-toast] button") as unknown as HTMLElement;
  expect(by.every("#entry-rows input")[0]?.value).toBe("7");
  by.type("#entry-rows .entry-row:nth-child(1) input", "70");
  box.click();
  await drawn();
  expect(by.every("#entry-rows input")[0]?.value).toBe("70");
  expect(by.text("#lanes .lane-total")).toBe("7|10");
  // A round that came after the removal stays too, and the last step is still the last one.
  await by.press("Correct round 1");
  by.every("#fix-remove")[0]?.click();
  await drawn();
  const again = by.win.document.querySelector("[data-mini-toast] button") as unknown as HTMLElement;
  await round("70", "0");
  again.click();
  await drawn();
  expect(by.text("#lanes .lane-total")).toBe("77|10");
  by.every("#undo")[0]?.click();
  await drawn();
  expect(by.text("#lanes .lane-total")).toBe("7|10");
}, { "app:games": [{ id: "g", name: "", players: [{ id: "a", name: "Ana", c: 1 }, { id: "b", name: "Ben", c: 2 }], low: false, target: null, rounds: [], start: 1, ended: null, by: null }], "app:current": "g" }));

it("Mood calendar: whoever writes over midnight writes on about the same day", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-10T23:59:30") });
  try {
    await use(mood, async (by) => {
      const night = () => by.win.document.dispatchEvent(new by.win.Event("visibilitychange"));
      await by.press("Good");
      by.type("#note", "A long day");
      vi.setSystemTime(new Date("2026-06-11T00:00:20"));
      night();
      by.type("#note", "A long day by the sea");
      expect(by.text("#day-asks")).toBe("How is today?");
      vi.setSystemTime(new Date("2026-06-11T07:00:00"));
      night();
      expect(by.text("#day-asks")).toBe("How is today?");
      expect(by.text("#more-of-it")).toBe("");
      expect(by.text("#days")).not.toBe("");
      expect(by.win.document.querySelector('[data-day="2026-06-10"]')?.getAttribute("aria-label")).toContain("A long day by the sea");
    });
  } finally { vi.useRealTimers(); }
});

it.each([["Rooms", rooms, "#copy-week", "uses"], ["Product roadmap", roadmap, "#copy-map", "items"]] as const)("%s: copying as text reads each list once, however many rooms or ideas there are", (_name, page, press, table) => use(page, async (by) => {
  const list = by.kept[table] as Kept, all = list.all;
  let read = 0;
  Object.defineProperty(by.kept, table, { value: { ...list, all: () => { read++; return all(); } } });
  (by.win.document.querySelector(press) as unknown as HTMLElement).click();
  await drawn();
  expect((by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toContain("\n");
  expect(read).toBeLessThanOrEqual(2);
}));
// Everybody who was not in the lead had the word "false" beside their name.
it("Score keeper: only whoever leads has a word beside the name", () => use(score, async (by) => {
  expect(by.text("#lanes .lane-name")).toBe("Ana|Ben");
  by.type("#entry-rows .entry-row:nth-child(1) input", "5");
  await by.send("#entry");
  expect(by.text("#lanes .lane-name")).toBe("AnaLeads|Ben");
}, { "app:games": [{ id: "g", name: "", players: [{ id: "a", name: "Ana", c: 1 }, { id: "b", name: "Ben", c: 2 }], low: false, target: null, rounds: [], start: 1, ended: null, by: null }], "app:current": "g" }));
