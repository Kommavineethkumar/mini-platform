// @vitest-environment happy-dom
// Sums and amounts with decimals: what is spent or used up to the last bit is nothing, and not a hair more or less.
import type { Window } from "happy-dom";
import { expect, it } from "vitest";
import { composePage, type ReadyPage } from "../src/core/ready/made";
import branches from "../src/core/ready/pages/branches";
import purchases from "../src/core/ready/pages/purchases";
import { day } from "./readyDesk";
import { drawn, type Kept } from "./readyHands";
import { openApp } from "./smokeRun";

/** A team's page, with its records and what it shows. */
async function team(page: ReadyPage, as: (kept: Record<string, Kept>, all: (at: string) => string[], win: Window) => Promise<void>) {
  const { win, close } = await openApp(composePage(page).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed") });
  const all = (at: string) => [...win.document.querySelectorAll(at)].map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim());
  try { await as((win as unknown as { kept: Record<string, Kept> }).kept, all, win); } finally { await close(); }
}

// 400 less 256.10 and 143.90 stood in red as "$0.00 over".
it("Purchases: a budget that is used to the cent is not over", () => team(purchases, async (kept, all) => {
  const budget = kept.budgets?.add({ name: "Office", owner: "Ana Costa", monthly: 400, currency: "USD" })?.id;
  kept.buys?.add({ what: "Chairs", budget, cost: 256.1, paid: 256.1, askedBy: "Tom Reed", state: "Arrived", month: day(0).slice(0, 7), none: true });
  kept.buys?.add({ what: "Desk", budget, cost: 143.9, asked: 143.9, askedBy: "Tom Reed", state: "Approved" });
  await drawn();
  expect(all("#budgets")[0]).toContain("$0 left · $143.90 still to order");
  expect(all("#budgets .bad")).toEqual([]);
  expect(all("#all-more")[0]).toContain("$0 left");
  kept.buys?.add({ what: "Lamp", budget, cost: 0.01, askedBy: "Tom Reed", state: "Waiting" });
  await drawn();
  expect(all("#waiting .bad")).toEqual(["Office: $0 left in " + new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" }) + ", $0.01 over after this"]);
}));

// 0.3 kg in, 0.1 and 0.2 out: it stood as "-0" in red, to be counted, and was not among what runs low.
it("Branch stock: what is used up by weight is none left", () => team(branches, async (kept, all, win) => {
  const branch = kept.branches?.add({ name: "Shop" })?.id, item = kept.items?.add({ item: "Ham", kind: "", low: 0 })?.id;
  const write = async (what: string, amount: number) => { kept.moves?.add({ line: what, what, item, amount, branch, who: "", on: `${day(0)}T10:00` }); await drawn(); };
  for (const [what, amount] of [["Came in", 0.3], ["Went out", 0.1], ["Went out", 0.2]] as const) await write(what, amount);
  expect(all("#sheet tr")).toEqual(["Ham0"]);
  expect(all("#sheet .minus")).toEqual([]);
  // The other way round a hair was left, so nobody was told to order it.
  await write("Came in", 0.1); await write("Came in", 0.2); await write("Went out", 0.3);
  expect(all("#sheet .low")).toEqual(["0"]);
  await write("Counted", 0);
  (win.document.querySelector('[data-view="past"]') as unknown as HTMLElement).click(); await drawn();
  expect(all("#past li")[0]).not.toContain("than written down");
}));
