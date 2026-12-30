// @vitest-environment happy-dom
// Three of the ready-made pages used as a person uses them: what their plans say under DONE WHEN is what happens.
import type { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { composePage } from "../src/core/ready/made";
import habits from "../src/core/ready/pages/habits";
import invoice from "../src/core/ready/pages/invoice";
import price from "../src/core/ready/pages/price";
import split from "../src/core/ready/pages/split";
import till from "../src/core/ready/pages/till";
import { openApp, runApp } from "./smokeRun";

type Words = (selector: string) => string | undefined;
/** Runs a page, hands it over, and says what broke. */
async function use(page: Parameters<typeof composePage>[0], seed: Record<string, string>, as: (by: ReturnType<typeof hands>, words: Words) => void) {
  await runApp(composePage(page).html, seed, (words, win) => as(hands(win), words));
}
const hands = (win: Window) => {
  const one = (at: string) => { const el = win.document.querySelector(at); if (!el) throw new Error(`Not there: ${at}`); return el as unknown as HTMLInputElement; };
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  return {
    press: (at: string) => one(at).click(),
    type(at: string, value: string) { const el = one(at); el.value = value; tell(el, "input"); tell(el, "change"); },
    send: (at: string) => tell(one(at), "submit"),
    all: (at: string) => [...win.document.querySelectorAll(at)].map((el) => el.textContent ?? ""),
  };
};
const digits = (words = "") => words.replace(/[^\d.]/g, "");

describe("the ready-made pages in use", () => {
  it("works out an invoice, says when it is late and stamps it when it is paid", { timeout: 60_000 }, async () => {
    await use(invoice, {}, (by, words) => {
      by.press("#own");
      by.type("#to", "Harbor Coffee");
      by.type('[aria-label="How many, line 1"]', "3");
      by.type('[aria-label="Price each, line 1"]', "20");
      by.type("#off", "10");
      by.type("#tax", "20");
      expect(digits(words(".sums dd.all"))).toBe("64.80");
      by.type("#due", new Date(Date.now() - 36 * 3_600_000).toLocaleDateString("sv"));
      expect(words("#headline")).toMatch(/late/);
      by.press('[data-view="all"]');
      expect(by.all("#list .button")).toContain("Remind");
      by.press("#paid");
      expect(words(".stamp")).toBe("Paid");
      expect(by.all(".figure strong").map(digits)).toEqual(["0.00", "0.00", "64.80"]);
    });
  });
  it("rounds half a cent up, as a calculator does, and reads a thousand with its comma", { timeout: 60_000 }, async () => {
    await use(invoice, {}, (by, words) => {
      const line = (many: string, each: string, tax: string) => { by.type('[aria-label="How many, line 1"]', many); by.type('[aria-label="Price each, line 1"]', each); by.type("#tax", tax); };
      by.press("#own");
      line("1", "21.50", "21"); // 4.515 of tax
      expect(digits(words(".sums dd.all"))).toBe("26.02");
      line("0.3", "7.25", "0"); // 2.175
      expect(digits(words(".sums dd.all"))).toBe("2.18");
      line("1", "1,200", "0");
      expect(digits(words(".sums dd.all"))).toBe("1200.00");
      line("2", "1,20,000", "0");
      expect(digits(words(".sums dd.all"))).toBe("240000.00");
    });
  });
  it.each([["invoice", invoice, 1], ["price", price, 1], ["till", till, 1], ["split", split, 100]] as const)("%s reads a typed amount by the signs of the place", (_id, page, unit) => {
    const code = page.html.slice(page.html.indexOf("const THOUSANDS ="), page.html.indexOf("\n}\n", page.html.indexOf("function read(")) + 3);
    const read = (place: string) => new Function("unitOf", "now", `${code.replace("toLocaleString()", `toLocaleString("${place}")`)}; return read;`)(() => 100, () => ({})) as (text: string) => number;
    const all = (place: string, texts: string[]) => texts.map((t) => read(place)(t) / unit);
    expect(all("en-US", ["1,200", "12,500", "1,20,000", "1,200.50", "1200", "1.50", "1,5", "0,125"])).toEqual([1200, 12500, 120000, 1200.5, 1200, 1.5, 1.5, unit === 100 ? 0.13 : 0.125]);
    expect(all("de-DE", ["1.200", "1.200.000", "1.200,50", "1,5", "1.5", "0.125"])).toEqual([1200, 1200000, 1200.5, 1.5, 1.5, unit === 100 ? 0.13 : 0.125]);
  });
  it("numbers the next invoice, and brings the lines along when one is used again", { timeout: 60_000 }, async () => {
    await use(invoice, {}, (by) => {
      by.press("#own");
      by.type("#no", "A-099");
      by.type('[aria-label="What, line 1"]', "Garden work");
      by.press("#copy");
      expect(by.all(".facts dd")[0]).toBe("A-100");
      expect(by.all(".goods td")[0]).toBe("Garden work");
    });
  });
  it("shares a cost to the last cent, and gets everyone even", { timeout: 60_000 }, async () => {
    await use(split, {}, (by, words) => {
      by.press("#own");
      by.type("#person", "Ana, Ben, Caro");
      by.send("#add-person");
      by.type("#what", "Dinner");
      by.type("#amount", "100");
      by.send("#form");
      const sums = by.all("#scale .sum");
      expect(sums[0]).toMatch(/^gets .*66\.6[67]$/);
      expect(sums.slice(1).map((s) => Number(digits(s))).reduce((a, b) => a + b, 0)).toBeCloseTo(Number(digits(sums[0])), 5);
      expect(by.all(".give")).toHaveLength(2);
      by.press(".give .button");
      by.press(".give .button");
      expect(by.all(".give")).toHaveLength(0);
      expect(words("#gives h2")).toBe("All is even");
      expect(digits(words("#all"))).toBe("100");
    });
  });
  it("counts days in a row, and takes the examples away with the first habit", { timeout: 60_000 }, async () => {
    await use(habits, {}, (by, words) => {
      by.type("#name", "Walk outside");
      by.send("#add");
      expect(words("#done")).toBe("0/1");
      by.press(".do");
      expect(words("#day-name")).toBe("Today, all done");
      by.press("#week button:nth-child(6)");
      by.press(".do");
      expect(words(".run")).toBe("2days in a row");
      by.press('[data-view="year"]');
      expect(by.all("rect.yes")).toHaveLength(2);
    });
  });
  it("Team leave counts a day that two bookings have in common once", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp((await makeReady("leave")).html.replace("\n// ---- Records ", "\nwindow.kept = TABLES;\n// ---- Records "), {});
    try {
      const kept = (win as unknown as { kept: Record<string, { add(v: object): { id: string } }> }).kept, year = new Date().getFullYear();
      const ana = kept.people.add({ name: "Ana Costa", daysAYear: 25 });
      // A Monday to Friday of this year, and three of its days once more.
      const monday = Array.from({ length: 7 }, (_, i) => 5 + i).find((d) => new Date(year, 5, d).getDay() === 1) as number, on = (n: number) => `${year}-06-${String(monday + n).padStart(2, "0")}`;
      kept.leave.add({ person: ana.id, from: on(0), until: on(4), what: "Holiday", answer: "Agreed" });
      kept.leave.add({ person: ana.id, from: on(2), until: on(6), what: "Holiday, asked again", answer: "Asked" });
      await new Promise((r) => setTimeout(r, 20));
      (win.document.querySelector('[data-view="people"]') as unknown as HTMLElement).click();
      expect(win.document.querySelector("main")?.textContent).toContain("20 of 25 days left");
    } finally { await close(); }
  });
  it("Undo of a removed habit leaves what was ticked since", { timeout: 60_000 }, async () => {
    const own = [{ id: "a", name: "Read", tone: 0, times: 7, days: { "2026-01-05": 1 } }, { id: "b", name: "Swim", tone: 1, times: 7, days: {} }];
    const { win, close } = await openApp((await makeReady("habits")).html, { "app:habits": JSON.stringify(own) }), by = hands(win);
    try {
      by.press('[aria-label="Remove Read"]');
      await new Promise((r) => setTimeout(r, 0));
      by.press(".do");
      await new Promise((r) => setTimeout(r, 40));
      by.press("[data-mini-toast] button");
      expect(by.all("#habits .habit b")).toEqual(["Read", "Swim"]);
      expect([...win.document.querySelectorAll("#habits .do")].map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    } finally { await close(); }
  });
  it("keeps what a list is narrowed to as a view", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp((await makeReady("desk")).html, {}), by = hands(win), rows = () => win.document.querySelectorAll("main .item.row").length, all = rows();
    const settle = () => new Promise((r) => setTimeout(r, 20)), views = () => by.all('[aria-label="View"] option');
    by.type('[data-filter="Status"]', "Waiting");
    const few = rows();
    expect(few).toBeGreaterThan(0);
    expect(few).toBeLessThan(all);
    by.press(".mk-view-keys button");
    by.type(".mk-view input", "Waiting on others");
    by.send(".mk-view form");
    await settle();
    expect(views()).toEqual(["Everything", "View: Waiting on others"]);
    const id = win.document.querySelectorAll('[aria-label="View"] option')[1]?.getAttribute("value") ?? "";
    by.type('[aria-label="View"]', "");
    expect([rows(), views()]).toEqual([all, ["Views", "Waiting on others"]]);
    by.type('[aria-label="View"]', id);
    expect([rows(), by.all(".mk-view-keys button")]).toEqual([few, ["Edit view"]]);
    await close();
  });
});
