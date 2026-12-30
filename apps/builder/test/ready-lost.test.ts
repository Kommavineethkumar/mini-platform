// @vitest-environment happy-dom
// What a ready-made app must not lose or get wrong when a day goes otherwise than planned: what was typed since, a name, a time, a sum.
import type { Window } from "happy-dom";
import { expect, it } from "vitest";
import { composePage } from "../src/core/ready/made";
import hotel from "../src/core/ready/pages/hotel";
import jobs from "../src/core/ready/pages/jobs";
import oncall from "../src/core/ready/pages/oncall";
import roadmap from "../src/core/ready/pages/roadmap";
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
    win, tell, every: (sel: string) => every(sel).filter(shown),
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
