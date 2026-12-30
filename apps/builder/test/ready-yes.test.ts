// @vitest-environment happy-dom
// What somebody said yes to in the ready-made apps: it holds for what they saw and what it cost, and what was pressed by mistake is
// taken back with one press.
import type { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { composePage } from "../src/core/ready/made";
import clientwork from "../src/core/ready/pages/clientwork";
import garage from "../src/core/ready/pages/garage";
import launch from "../src/core/ready/pages/launch";
import legal from "../src/core/ready/pages/legal";
import matches from "../src/core/ready/pages/matches";
import roadmap from "../src/core/ready/pages/roadmap";
import rooms from "../src/core/ready/pages/rooms";
import samples from "../src/core/ready/pages/samples";
import signoffs from "../src/core/ready/pages/signoffs";
import { openApp } from "./smokeRun";

type Row = Record<string, unknown> & { id: string };
interface Table { add(v: object): Row; all(): Row[]; get(id: string): Row | null; update(id: string, v: object): Row; archive(id: string): void }
const day = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv"); };
const drawn = () => new Promise((r) => setTimeout(r, 20));
/** Opens a page as Tom Reed, with its tables in the test's hands. */
async function use(page: Parameters<typeof composePage>[0], as: (by: ReturnType<typeof hands>) => Promise<void>, seed: Record<string, string> = {}) {
  const { win, close } = await openApp(composePage(page).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed"), ...seed });
  try { await as(hands(win)); } finally { await close(); }
}
const hands = (win: Window) => {
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const every = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLInputElement[];
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  const all = (at: string) => every(at).filter(shown).map((el) => (el.textContent ?? "").trim());
  const find = (words: string) => every("button, input[type=checkbox]").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
  return {
    win, all, text: (at: string) => all(at).join("|"), can: (words: string) => !!find(words),
    kept: (win as unknown as { kept: Record<string, Table> }).kept,
    async press(words: string) { const el = find(words); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); },
    /** Fills in the open form, by the name or the id of a field, and sends it. */
    async fill(values: Record<string, string>) {
      for (const [k, v] of Object.entries(values)) { const el = [...every(`[name="${k}"]`), ...every(`#${k}`)].find(shown); if (!el) throw new Error(`Nothing to type in: ${k}`); el.value = v; tell(el, "input"); tell(el, "change"); }
      tell(every("dialog form").find(shown) as HTMLElement, "submit"); await drawn();
    },
    copied: () => (win.document.getElementById("copy-text") as unknown as HTMLTextAreaElement).value,
  };
};
const table = (by: ReturnType<typeof hands>, name: string) => by.kept[name] as Table;

describe("Sign-offs", { timeout: 60_000 }, () => {
  const piece = (by: ReturnType<typeof hands>, round: object, rounds = 2) => {
    const c = table(by, "clients").add({ client: "Corner Cafe", says: "Ines Roth", rounds }), p = table(by, "pieces").add({ piece: "Menu", client: c.id, who: "Tom Reed" });
    return table(by, "rounds").add({ piece: p.id, what: "First ideas", page: "https://example.com/one", ...round });
  };
  it("takes back with one press that a round was sent, and that the client wants changes", async () => {
    await use(signoffs, async (by) => {
      const r = piece(by, { state: "Fine to send", checked: "Ana" }), now = () => table(by, "rounds").get(r.id);
      await drawn();
      await by.press("It is sent"); await by.fill({ "say-day": day(3) });
      expect(by.text("#one-where")).toContain("1 of 2 rounds used");
      await by.press("Undo");
      expect(now()).toMatchObject({ state: "Fine to send", sentOn: "", checked: "Ana" });
      expect(by.text("#one-stage")).toBe("Ready to send \u00b7 Round 1");
      await by.press("It is sent"); await by.fill({});
      await by.press("They want changes"); await by.fill({ "say-text": "Bigger prices\nNo soup" });
      expect(table(by, "wishes").all().filter((w) => !w.demo)).toHaveLength(2);
      await by.press("Undo");
      expect(now()).toMatchObject({ state: "With the client", saidOn: "" });
      expect(table(by, "wishes").all().filter((w) => !w.demo)).toHaveLength(0);
    });
  });
  it("lets a client take their changes back later, without a round more", async () => {
    await use(signoffs, async (by) => {
      piece(by, { state: "Changes", sentOn: day(-4), saidBy: "Ines Roth", saidOn: day(-1) });
      await drawn();
      await by.press("Open it again");
      expect(by.text("#one-stage")).toMatch(/^(With the client|No answer yet)/);
      await by.press("They signed it off"); await by.fill({ "say-text": "Leave it as it is." });
      expect(by.text("#one-stage")).toBe("Signed off");
    });
  });
  it("keeps what a client saw: another file or link is the next round", async () => {
    await use(signoffs, async (by) => {
      const r = piece(by, { state: "Signed off", sentOn: day(-4), saidBy: "Ines Roth", saidOn: day(-1) });
      await drawn();
      await by.press("Change Round 1: First ideas"); await by.fill({ page: "https://example.com/two" });
      expect(by.text("#editor .form-error")).toBe("The client has seen this one. Show the next round instead.");
      expect(table(by, "rounds").get(r.id)?.page).toBe("https://example.com/one");
      // Its name may be put right.
      await by.fill({ page: "https://example.com/one", what: "The first menu" });
      expect(table(by, "rounds").get(r.id)?.what).toBe("The first menu");
    });
  });
  it("has somebody look again when what they looked at was exchanged before it was sent", async () => {
    await use(signoffs, async (by) => {
      const r = piece(by, { state: "Fine to send", checked: "Ana" });
      await drawn();
      await by.press("Change Round 1: First ideas"); await by.fill({ what: "Ideas" });
      expect(table(by, "rounds").get(r.id)).toMatchObject({ state: "Fine to send", checked: "Ana" });
      await by.press("Change Round 1: Ideas"); await by.fill({ page: "https://example.com/two" });
      expect(table(by, "rounds").get(r.id)).toMatchObject({ state: "To look at", checked: "" });
      expect(by.text("#one-stage")).toBe("To look at first \u00b7 Round 1");
    });
  });
  it("tells the client how many rounds are left by the ones they have seen", async () => {
    await use(signoffs, async (by) => {
      const r = piece(by, { state: "To look at" }, 3);
      // The first one was put aside here, and never went out.
      table(by, "rounds").add({ piece: r.piece, what: "Better ideas", page: "https://example.com/two", state: "Fine to send", checked: "Ana" });
      await drawn();
      await by.press("Copy a mail");
      expect(by.copied()).toContain("After this one there are 2 more rounds in the price.");
    });
  });
});

describe("Car workshop", { timeout: 60_000 }, () => {
  /** A car that is here with one job, in the hands of Tom. */
  const here = (by: ReturnType<typeof hands>, job: object = {}) => {
    const c = table(by, "cars").add({ plate: "LK 42", owner: { name: "Kim Vale" } });
    return table(by, "jobs").add({ car: c.id, what: "The horn is broken", day: day(0), hours: 2, price: 50, who: "Tom Reed", state: "Here", ...job });
  };
  const found = (by: ReturnType<typeof hands>, j: Row, more: object = {}) => table(by, "extras").add({ job: j.id, what: "New horn", price: 40, says: "Yes", by: "Kim Vale", done: true, ...more });
  it("asks the customer again when more work costs more than they said yes to", async () => {
    await use(garage, async (by) => {
      const j = here(by), x = found(by, j), now = () => table(by, "extras").get(x.id);
      await drawn();
      // Less, or a better word for it, needs no new yes.
      await by.press("Change New horn"); await by.fill({ what: "New horn, loud", price: "35" });
      expect(now()).toMatchObject({ says: "Yes", by: "Kim Vale", done: true });
      await by.press("Change New horn, loud"); await by.fill({ price: "400" });
      expect(now()).toMatchObject({ says: "Found", by: "", price: 400 });
      expect(by.text("#jobs .part")).toBe("Ask the customer");
      expect(by.text("#job .facts")).toContain("Agreed50");
      expect(by.can("It is ready")).toBe(false);
    });
  });
  it("adds the price later to what was agreed without one, and leaves a job that is over alone", async () => {
    await use(garage, async (by) => {
      const j = here(by), x = found(by, j, { price: null });
      await drawn();
      await by.press("Change New horn"); await by.fill({ price: "40" });
      expect(table(by, "extras").get(x.id)).toMatchObject({ says: "Yes", price: 40 });
      table(by, "jobs").update(j.id, { state: "Gone", closedOn: day(0) });
      await by.press("Cars"); await by.press("The horn is broken");
      await by.press("Change New horn"); await by.fill({ price: "45" });
      expect(table(by, "extras").get(x.id)).toMatchObject({ says: "Yes", price: 45 });
    });
  });
  it("takes a car back into the workshop when something is found once it was ready", async () => {
    await use(garage, async (by) => {
      const j = here(by, { state: "Told" });
      await drawn();
      await by.press("I found something"); await by.fill({ what: "The tyre is flat", price: "80" });
      expect(by.text("#jobs .part")).toBe("Ask the customer");
      expect(by.can("Hand it back")).toBe(false);
      expect(table(by, "jobs").get(j.id)?.state).toBe("Here");
      await by.press("Undo");
      expect(table(by, "jobs").get(j.id)?.state).toBe("Told");
      await by.press("Order one"); await by.fill({ what: "Tyre" });
      expect(table(by, "jobs").get(j.id)?.state).toBe("Here");
    });
  });
  it("takes in a car that comes before its day, and counts its hours on the day it came", async () => {
    await use(garage, async (by) => {
      const j = here(by, { state: "Booked", day: day(3) });
      await drawn();
      await by.press("Bookings"); await by.press("LK 42");
      await by.press("The car is here"); await by.fill({ km: "61200", promised: `${day(1)}T16:00` });
      expect(by.text("#editor .form-error")).toBe("");
      expect(table(by, "jobs").get(j.id)).toMatchObject({ state: "Here", day: day(0), promised: `${day(1)}T16:00` });
      await by.press("Undo");
      expect(table(by, "jobs").get(j.id)).toMatchObject({ state: "Booked", day: day(3) });
    });
  });
  it("knows a car again that was archived, with all that was done", async () => {
    await use(garage, async (by) => {
      const j = here(by, { state: "Gone", closedOn: day(-400), day: day(-400) });
      table(by, "cars").archive(j.car as string);
      await drawn();
      await by.press("Book a car"); await by.fill({ "say-plate": "lk-42" });
      expect(by.text("#editor-name")).toBe("Book LK 42");
      expect(by.text("#editor-why")).toBe("Kim Vale");
      await by.fill({ what: "Yearly service", day: day(0) });
      await by.press("Cars");
      expect(by.text("#cars-sum")).toBe("1 car");
      expect(by.text("#car")).toContain("The horn is broken");
    });
  });
});

describe("the next one of what comes back", { timeout: 60_000 }, () => {
  it("client work: a last day on the 30th comes back on the 30th after February, and one on the last day stays there", async () => {
    await use(clientwork, async (by) => {
      const c = table(by, "clients").add({ client: "Corner Books", who: "Tom Reed" }), jobs = table(by, "jobs");
      for (const [due, dates] of [["2026-01-30", ["2026-02-28", "2026-03-30", "2026-04-30", "2026-05-30"]], ["2026-01-31", ["2026-02-28", "2026-03-31", "2026-04-30"]], ["2026-01-29", ["2026-02-28", "2026-03-29"]]] as const) {
        let j = jobs.add({ job: "Payroll", client: c.id, due, comes: "Every month", who: "Tom Reed", look: "Nobody else checks it", state: "Checked" });
        for (const next of dates) {
          await by.press("Clients"); await by.press("To do");
          (by.win.document.querySelector(`[data-key="open ${j.id}"]`) as unknown as HTMLElement).click(); await drawn();
          await by.press("It is sent in"); await by.fill({});
          const to = jobs.all().find((x) => x.after === j.id) as Row;
          expect(to.due, `after ${j.due}, from ${due}`).toBe(next);
          j = jobs.update(to.id, { state: "Checked" });
        }
        jobs.update(j.id, { state: "Done" });
      }
    });
  });
  it("client work: does not start the next one again when it was archived", async () => {
    await use(clientwork, async (by) => {
      const c = table(by, "clients").add({ client: "Corner Books", who: "Tom Reed" }), jobs = table(by, "jobs");
      const first = jobs.add({ job: "Payroll", client: c.id, due: day(-60), comes: "Every month", who: "Tom Reed", look: "Nobody else checks it", state: "Done", sentOn: day(-61) });
      const next = jobs.add({ job: "Payroll", client: c.id, due: day(-30), comes: "Every month", state: "Done", sentOn: day(-31), after: first.id });
      jobs.archive(next.id);
      await by.press("Clients"); await by.press("Payroll");
      expect(by.text("#job-stage")).toContain("Sent in");
      expect(by.can("Start the next one")).toBe(false);
    });
  });
  it("contract desk: one that went on ends on the same day a year later, also over a leap year", async () => {
    await use(legal, async (by) => {
      const year = new Date().getFullYear(), leap = Array.from({ length: 5 }, (_, i) => year - i).find((y) => new Date(y, 1, 29).getMonth() === 1) as number;
      table(by, "contracts").add({ contract: "Rent", other: "Quay", signedOn: "2020-01-01", goesOn: "Goes on until somebody cancels", ends: `${leap - 1}-12-31`, notice: 30, who: "Tom Reed" });
      await by.press("Signed");
      await by.press("It went on");
      expect((by.win.document.querySelector('#editor [name="ends"]') as unknown as HTMLInputElement).value).toBe(`${leap}-12-31`);
    });
  });
});

describe("what somebody said before", { timeout: 60_000 }, () => {
  it("matches: whoever drives after all needs no lift any more", async () => {
    await use(matches, async (by) => {
      const m = table(by, "matches").add({ title: "Harbour v Riverside", team: "First team", at: `${day(4)}T10:00`, place: "Away" });
      await drawn();
      await by.press("I need a lift");
      expect(by.text("#one")).toContain("Without a lift (1)");
      await by.press("I can drive"); await by.fill({ seats: "3" });
      expect(by.text("#one")).not.toContain("Without a lift");
      expect(by.text("#one")).toContain("3 seats free");
      expect(table(by, "cars").all().filter((c) => c.match === m.id)).toHaveLength(1);
    });
  });
  it("roadmap: a customer whose request goes with another idea hears of that one too", async () => {
    await use(roadmap, async (by) => {
      const items = table(by, "items"), asks = table(by, "asks"), idea = (title: string, stage: string) => items.add({ title, stage, reason: stage === "Not now" ? "Too much work" : "" });
      const map = idea("A map", "Not now"), list = idea("A list of places", "Not now");
      const a = asks.add({ what: "Where are you?", customer: "Kim Vale", item: map.id, told: "Not now", toldBy: "Tom Reed" });
      await by.press("To tell");
      expect(by.text("#tell-name")).toBe("Nobody to tell");
      await by.press("Requests"); await by.press("Change Where are you?"); await by.fill({ item: list.id });
      expect(asks.get(a.id)).toMatchObject({ item: list.id, told: "" });
      await by.press("To tell");
      expect(by.text("#tell-name")).toBe("1 customer to tell");
      // Also when its idea was removed, and it is sorted again.
      asks.update(a.id, { told: "Not now" });
      (items as unknown as { remove(id: string): void }).remove(list.id);
      await by.press("Requests");
      const pick = by.win.document.querySelector(`[data-key="pick ${a.id}"]`) as unknown as HTMLSelectElement;
      pick.value = map.id; pick.dispatchEvent(new by.win.Event("change") as unknown as Event); await drawn();
      await by.press("To tell");
      expect(by.text("#tell-name")).toBe("1 customer to tell");
    });
  });
  it("lab samples: gives no number that an archived sample has", async () => {
    await use(samples, async (by) => {
      const all = table(by, "samples"), last = (all.add({ code: "S-0001", what: "Tap water", came: day(-9) }), all.add({ code: "S-0002", what: "Soil", came: day(-9) }));
      all.archive(last.id);
      await drawn();
      await by.press("New sample");
      expect((by.win.document.querySelector('#editor [name="code"]') as unknown as HTMLInputElement).value).toBe("S-0003");
      await by.fill({ code: "S-0002", what: "Flour" });
      expect(by.text("#editor .form-error")).toBe("There is a S-0002 already. The next free number is S-0003.");
    });
  });
  it("rooms: a room given back in the minute it was booked is free, and not taken until tomorrow", async () => {
    await use(rooms, async (by) => {
      const r = table(by, "rooms").add({ name: "Room 1" }), now = new Date(), two = (n: number) => String(n).padStart(2, "0"), at = `${two(now.getHours())}:${two(now.getMinutes())}`;
      const later = new Date(now.getTime() + 3_600_000), u = table(by, "uses").add({ what: "Call", room: r.id, who: "Tom Reed", starts: `${day(0)}T${at}`, until: `${two(later.getHours())}:${two(later.getMinutes())}` });
      await drawn();
      (by.win.document.querySelector(`[data-key="use day ${u.id}"]`) as unknown as HTMLElement).click(); await drawn();
      await by.press("It is free now");
      const [h, m] = String(table(by, "uses").get(u.id)?.until).split(":").map(Number) as [number, number];
      expect(((h * 60 + m - now.getHours() * 60 - now.getMinutes()) + 1440) % 1440).toBeGreaterThan(0);
      expect(((h * 60 + m - now.getHours() * 60 - now.getMinutes()) + 1440) % 1440).toBeLessThan(5);
    });
  });
  it("budget: what was spent in a category that was archived still says where it went", async () => {
    const { win, close } = await openApp((await makeReady("budget")).html.replace("const MAIN = ", "window.kept = TABLES;\nconst MAIN = "), {});
    try {
      const by = hands(win), car = table(by, "categories").add({ name: "Old car" });
      table(by, "spending").add({ what: "Petrol", amount: 60, date: day(0), category: car.id });
      table(by, "categories").archive(car.id);
      await drawn();
      expect(by.text("main")).toContain("Spent$60");
      expect(by.text("main .chart")).toContain("Old car");
    } finally { await close(); }
  });
});

describe("Launch check", () => {
  it("a Go says when an area is not ready any more, and what was missing comes back after a wrong press", async () => {
    await use(launch, async (by) => {
      const shop = table(by, "launches").add({ name: "New shop", day: day(3), decision: "Go", decidedBy: "Ana Costa", decidedOn: day(-1) });
      const price = table(by, "areas").add({ launch: shop.id, name: "Price and terms", who: "Tom Reed", state: "Ready" });
      await drawn();
      expect(by.text("#why")).toMatch(/^Decided by Ana Costa/);
      await by.press("Not ready: Price and terms");
      await by.fill({ "say-text": "The new terms are with the lawyer" });
      expect(by.text("#why")).toMatch(/^1 not ready · Decided by Ana Costa/);
      await by.press("Ready: Price and terms");
      await by.press("Undo");
      expect(table(by, "areas").get(price.id)).toMatchObject({ state: "Not ready", missing: "The new terms are with the lawyer" });
    });
  });
});
