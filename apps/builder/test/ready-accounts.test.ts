// @vitest-environment happy-dom
// Customer accounts as a customer success team uses it: who needs attention, what renews, and what was agreed in a meeting.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { openApp } from "./smokeRun";

const drawn = () => new Promise((r) => setTimeout(r, 20));

async function team(run: (at: { text(): string; press(words: string): Promise<void>; list(): string[]; tick(name: string): Promise<void>; field(name: string): HTMLSelectElement; type(field: string, value: string): void; save(): Promise<void> }) => Promise<void>) {
  const { win, close } = await openApp((await makeReady("accounts")).html, {});
  const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLElement[];
  const field = (name: string) => win.document.querySelector(`dialog form [name="${name}"]`) as unknown as HTMLSelectElement;
  try {
    await run({
      text: () => win.document.querySelector("main")?.textContent ?? "",
      press: async (words) => { const el = all("button, [role=tab]").find((b) => b.textContent?.trim().startsWith(words) && !b.closest("[hidden]")); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); },
      list: () => all("main li").filter((l) => !l.closest("[hidden]")).map((l) => l.textContent ?? ""),
      tick: async (name) => { (win.document.querySelector(`[aria-label="${name}"]`) as unknown as HTMLElement).click(); await drawn(); },
      field,
      type: (name, value) => { field(name).value = value; },
      save: async () => { (win.document.querySelector("dialog form") as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true })); await drawn(); },
    });
  } finally { await close(); }
}

it("puts the accounts at risk first, and counts what they are worth and what renews soon", () => team(async (p) => {
  expect(p.text()).toContain("4 accounts \u00b7 $38,600 a year \u00b7 1 at risk \u00b7 1 renewal in 30 days");
  expect(p.list()[0]).toContain("Birch Dental");
  expect(p.list()[1]).toContain("Cedar Bakery");
  // One nobody has spoken to since a meeting that is still to come.
  expect(p.list()[1]).toContain("not spoken yet");
}));

it("gives a follow-up added on a meeting the account of that meeting", () => team(async (p) => {
  await p.press("Meetings");
  await p.press("Look back at the quarter");
  await p.press("Add follow-up");
  const account = p.field("account");
  expect(account.options[account.selectedIndex]?.text).toBe("Harbour Hotels");
  p.type("what", "Send the list of hotels");
  await p.save();
  await p.press("Follow-ups");
  expect(p.list().find((l) => l.includes("Send the list of hotels"))).toContain("Harbour Hotels");
}));

it("adds next year's renewal once one is renewed, and keeps one the customer said no to until its day", () => team(async (p) => {
  await p.press("Renewals");
  await p.tick("Renewed: Cedar Bakery \u00b7 Starter plan");
  // It was the first to renew, on day 17, and is now the last.
  expect(p.list()).toHaveLength(4);
  expect(p.list()[3]).toMatch(/Cedar Bakery.*Not started/);
  await p.press("Northside School");
  await p.press("Edit");
  p.type("status", "Not renewing");
  await p.save();
  expect(p.list().join("|")).toContain("Northside School");
}));
