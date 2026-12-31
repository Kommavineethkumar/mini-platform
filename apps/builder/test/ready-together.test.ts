// @vitest-environment happy-dom
// Ready-made apps for several people: what two of them do about the same thing at the same time.
import type { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { composePage, type ReadyPage } from "../src/core/ready/made";
import frontdesk from "../src/core/ready/pages/frontdesk";
import homes from "../src/core/ready/pages/homes";
import incident from "../src/core/ready/pages/incident";
import jobs from "../src/core/ready/pages/jobs";
import runsheet from "../src/core/ready/pages/runsheet";
import starters from "../src/core/ready/pages/starters";
import { openApp } from "./smokeRun";

type Row = Record<string, unknown> & { id: string };
interface Table { add(v: object): Row; all(): Row[]; get(id: string): Row | null; update(id: string, v: object): Row }
const drawn = () => new Promise((r) => setTimeout(r, 20));
async function use(page: ReadyPage, as: (by: ReturnType<typeof hands>) => Promise<void>) {
  const { win, close } = await openApp(composePage(page).html.replace("const PARTS =", "window.kept = TABLES;\nwindow.said = (key) => load(key, null);\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed") });
  try { await as(hands(win)); } finally { await close(); }
}
const hands = (win: Window) => {
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const every = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLInputElement[];
  const text = (at: string) => every(at).filter(shown).map((el) => (el.textContent ?? "").trim()).join("|");
  const press = async (words: string) => {
    const el = every("button").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
    if (!el) throw new Error(`Nothing to press: ${words}`);
    el.click(); await drawn();
  };
  const fill = async (values: Record<string, string>) => {
    for (const [k, v] of Object.entries(values)) { const el = every(`dialog [name="${k}"]`).find(shown); if (!el) throw new Error(`Nothing to type in: ${k}`); el.value = v; }
    (every("dialog form").find(shown) as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true })); await drawn();
  };
  const tick = async (words: string) => {
    const el = every('input[type="checkbox"]').find((b) => shown(b) && (b.getAttribute("aria-label") ?? b.parentElement?.textContent ?? "").includes(words));
    if (!el) throw new Error(`Nothing to tick: ${words}`);
    el.click(); await drawn();
  };
  const type = async (at: string, words: string) => { const el = every(at)[0]; el.value = words; (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event("input", { bubbles: true })); await drawn(); };
  const { kept, said } = win as unknown as { kept: Record<string, Table>; said(key: string): unknown };
  return { text, press, fill, tick, type, kept, said };
};
const ago = (minutes: number) => { const d = new Date(Date.now() - minutes * 60_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

describe("Field jobs", () => {
  it("goes on with a job when somebody says what is left after a teammate said Done", async () => {
    await use(jobs, async ({ kept, press, fill, text }) => {
      const gate = kept.jobs.add({ what: "Mend the gate", day: ago(0).slice(0, 10), who: "Tom Reed" });
      kept.logs.add({ line: "Started: Mend the gate", job: gate.id, what: "Started", who: "Tom Reed", on: ago(30) });
      await drawn();
      await press("Not finished: Mend the gate");
      // Ana says Done while Tom still writes.
      kept.logs.add({ line: "Done: Mend the gate", job: gate.id, what: "Done", who: "Ana Costa", on: ago(0) });
      kept.jobs.update(gate.id, { done: true });
      await drawn();
      await fill({ left: "Paint it" });
      expect(kept.jobs.get(gate.id)?.done).toBe(false);
      await press("Left to do");
      expect(text("#left")).toContain("Paint it");
    });
  });
});

describe("Front desk", () => {
  it("takes back only one's own tick, when a teammate ticked the same job", async () => {
    await use(frontdesk, async ({ kept, press, tick, text }) => {
      const plants = kept.jobs.add({ job: "Water the plants", part: "Opening", days: "Every day" });
      await drawn();
      await tick("Water the plants");
      expect(text("body")).toMatch(/Tom Reed ·/);
      kept.ticks.add({ job: plants.id, who: "Ana Costa", month: ago(0).slice(0, 7), days: `${ago(0).slice(8, 10)} 00:01` });
      await drawn();
      await press("Undo");
      expect(kept.ticks.all().filter((t) => t.days).map((t) => t.who)).toEqual(["Ana Costa"]);
      expect(text("body")).toMatch(/Ana Costa ·/);
    });
  });
});

/** A day from now, as an app keeps it. */
const inDays = (n: number) => ago(-1440 * n).slice(0, 10);

describe("Event day", () => {
  it("is not over while something in its plan is still to come: a second day, or taking down after midnight", async () => {
    await use(runsheet, async ({ kept, said, text }) => {
      const fair = kept.events.add({ name: "Autumn fair", day: inDays(-1), currency: "EUR" });
      kept.events.add({ name: "Winter fair", day: inDays(60), currency: "EUR" });
      const down = kept.lines.add({ event: fair.id, what: "Take down the tents", at: ago(-60), minutes: 30, who: "Tom Reed" });
      await drawn();
      expect(text("#event-name")).toBe("Autumn fair");
      expect(said("widget")).toMatchObject({ label: "Autumn fair", items: [{ title: "Take down the tents" }] });
      kept.lines.update(down.id, { done: true });
      await drawn();
      expect(said("widget")).toMatchObject({ label: "Winter fair" });
    });
  });
});

describe("New starters", () => {
  it("an earlier first day makes nothing late that was not: it is for today", async () => {
    await use(starters, async ({ kept, press, fill }) => {
      const sam = kept.starters.add({ name: "Sam Hill", start: inDays(20) });
      const desk = kept.steps.add({ starter: sam.id, step: "Order a desk", by: "Lead", due: inDays(13) }), lunch = kept.steps.add({ starter: sam.id, step: "Lunch", by: "Buddy", due: inDays(20) });
      await drawn();
      await press("Change");
      await fill({ start: inDays(2) });
      expect(kept.steps.get(desk.id)?.due).toBe(inDays(0));
      expect(kept.steps.get(lunch.id)?.due).toBe(inDays(2));
    });
  });
});

describe("Incidents", () => {
  it("what somebody writes stays with its incident when another one begins", async () => {
    await use(incident, async ({ kept, press, text, type }) => {
      const mail = kept.incidents.add({ title: "Mail is slow", start: ago(40), state: "Looking into it" });
      await drawn();
      await type("#post-text", "The queue is long");
      // Ana's comes in meanwhile, and it began later.
      const shop = kept.incidents.add({ title: "The shop is down", start: ago(1), state: "Looking into it" });
      await drawn();
      expect(text("#one-name")).toBe("Mail is slow");
      await press("The shop is down");
      await type("#post-text", "Nobody can pay");
      await press("Mail is slow");
      await press("Tell everybody");
      await press("The shop is down");
      await press("Tell everybody");
      expect(kept.updates.all().map((u) => [u.incident, u.text]).sort()).toEqual([[mail.id, "The queue is long"], [shop.id, "Nobody can pay"]].sort());
    });
  });
});

describe("Homes", () => {
  it("does not remind of an inspection in a home that is no longer looked after", async () => {
    await use(homes, async ({ kept, said }) => {
      const texts = () => (said("reminders") as { text: string }[]).map((r) => r.text);
      for (const home of ["Mill Lane 4", "Shore Street 9"]) { const h = kept.homes.add({ home, tenant: "Rosa Lind", lead: "Tom Reed" }); kept.checks.add({ name: `Regular: ${home}`, home: h.id, kind: "Regular", day: inDays(3), who: "Tom Reed" }); }
      await drawn();
      expect(texts()).toEqual(["Inspection today: Mill Lane 4", "Inspection today: Shore Street 9"]);
      const gone = kept.homes.all().find((h) => h.home === "Mill Lane 4") as { id: string };
      kept.homes.update(gone.id, { closed: true });
      await drawn();
      expect(texts()).toEqual(["Inspection today: Shore Street 9"]);
    });
  });
  it("keeps who told of a request once somebody else lives there, and counts a repair before the tenant knows of it", { timeout: 30_000 }, async () => {
    await use(homes, async ({ kept, press, text }) => {
      const home = kept.homes.add({ home: "Mill Lane 4", tenant: "Rosa Lind" });
      kept.requests.add({ home: home.id, what: "The tap drips", state: "Fixed", cost: 40, who: "Tom Reed", told: inDays(-3) });
      await drawn();
      await press("Homes");
      expect(text("#home .facts")).toMatch(/Repairs in 12 months\s*40/);
      await press("The tap drips");
      await press("Rosa Lind knows");
      kept.homes.update(home.id, { tenant: "Jon Berg" });
      await drawn();
      expect(text("#request")).toContain("Rosa Lind told us");
      expect(text("#request")).not.toContain("Jon Berg");
    });
  });
  it("an inspection that is finished before its day was on the day it was finished, and Undo has its day again", { timeout: 30_000 }, async () => {
    await use(homes, async ({ kept, press, fill, text }) => {
      const home = kept.homes.add({ home: "Mill Lane 4", tenant: "Rosa Lind", every: 12, rooms: "Hall" });
      const check = kept.checks.add({ name: "Regular: Mill Lane 4", home: home.id, kind: "Regular", day: inDays(9), who: "Tom Reed" });
      kept.rooms.add({ check: check.id, room: "Hall", state: "Good" });
      await drawn();
      await press("Inspections");
      await press("Finish it");
      await fill({});
      expect(kept.checks.get(check.id)).toMatchObject({ doneOn: inDays(0), day: inDays(0) });
      expect(text("#say-error")).toBe("");
      await press("Undo");
      expect(kept.checks.get(check.id)).toMatchObject({ doneOn: "", day: inDays(9) });
    });
  });
});
