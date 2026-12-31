// @vitest-environment happy-dom
// Sums and amounts with decimals: what is spent or used up to the last bit is nothing, and not a hair more or less.
import type { Window } from "happy-dom";
import { expect, it } from "vitest";
import { composePage, type ReadyPage } from "../src/core/ready/made";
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
