// @vitest-environment happy-dom
// Members and fees as the leaders of a club use it: who has to pay for the term, ticked off as they do.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { openApp } from "./smokeRun";

const drawn = () => new Promise((r) => setTimeout(r, 20));

async function club(run: (at: { text(): string; press(words: string): Promise<void>; list(): string[]; tick(name: string): Promise<void>; type(field: string, value: string): void; save(): Promise<void>; fields(): string[]; copied(): string; said(): string; }) => Promise<void>) {
  const { win, close } = await openApp((await makeReady("members")).html, {});
  const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLElement[];
  let copied = "";
  Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied = t; } } });
  try {
    await run({
      copied: () => copied,
      said: () => win.document.body.textContent ?? "",
      text: () => win.document.querySelector("main")?.textContent ?? "",
      press: async (words) => { const el = all("button, [role=tab]").find((b) => b.textContent?.trim().startsWith(words) && !b.closest("[hidden]")); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); },
      list: () => all("main li").filter((l) => !l.closest("[hidden]")).map((l) => l.textContent ?? ""),
      tick: async (name) => { (win.document.querySelector(`[aria-label="Paid: ${name}"]`) as unknown as HTMLElement).click(); await drawn(); },
      type: (field, value) => { (win.document.querySelector(`dialog form [name="${field}"]`) as unknown as HTMLInputElement).value = value; },
      fields: () => all("dialog form [name]").map((f) => f.getAttribute("name") ?? ""),
      save: async () => { (win.document.querySelector("dialog form") as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true })); await drawn(); },
    });
  } finally { await close(); }
}

it("asks members for the fee of the term, not who is trying it out, has left or pays nothing", () => club(async (p) => {
  expect(p.text()).toContain("6 members \u00b7 3 to pay for Spring term");
  await p.press("Fees");
  const names = p.list().join("|");
  for (const name of ["Oskar Lind", "Nia Lind", "Henry Adeyemi", "Zoya Rahman", "Beatriz Costa"]) expect(names).toContain(name);
  for (const name of ["Anja Vogel", "Sam Whitlock", "Leila Karimi"]) expect(names).not.toContain(name);
  await p.tick("Oskar Lind");
  expect(p.text()).toContain("2 to pay for Spring term");
  // Taken back with the same press.
  await p.tick("Oskar Lind");
  expect(p.text()).toContain("3 to pay for Spring term");
}));

it("copies the addresses of whoever still has to pay, each one once", () => club(async (p) => {
  await p.press("Fees");
  await p.press("Copy emails of those to pay");
  expect(p.copied()).toBe("lind@mail.example");
  await drawn();
  // Whoever has none is named, so that nobody thinks they were written to.
  expect(p.said()).toContain("Copied 1 address. No email for Henry Adeyemi");
  await p.tick("Oskar Lind");
  await p.tick("Nia Lind");
  // The one who is left has no address.
  expect(p.text()).not.toContain("Copy emails of those to pay");
}));

it("keeps who paid the term before, and does not ask somebody who joined later for it", () => club(async (p) => {
  await p.press("Fees");
  await p.press("Term before");
  const names = p.list().join("|");
  expect(names).toContain("Leila Karimi");
  expect(names).not.toContain("Henry Adeyemi");
  await p.press("Next term");
  expect(p.list().join("|")).toContain("Henry Adeyemi");
}));

it("adds up what came in with the fee each one pays, and asks everybody for a new term", () => club(async (p) => {
  // The form does not ask for what Fees keeps.
  await p.press("New member");
  expect(p.fields()).toEqual(["name", "group", "state", "phone", "email", "family", "joined", "ownFee", "notes"]);
  await p.press("Nia Lind");
  expect(p.text()).toMatch(/Has paid forAutumn termHas to pay forSpring term/);
  await p.press("Fees");
  await p.tick("Nia Lind");
  await p.press("Terms");
  expect(p.list().find((l) => l.includes("Spring term"))).toContain("3 of 5 paid");
  await p.press("Spring term");
  // 40, 40 and the half fee; two at 40 are still to come.
  expect(p.text()).toMatch(/Came in\D*100/);
  expect(p.text()).toMatch(/Still to come\D*80/);
}));

it("asks the members for a new term, whoever paid the one before", () => club(async (p) => {
  const add = async (tab: string, what: string, values: Record<string, string>) => { await p.press(tab); await p.press(what); for (const [f, v] of Object.entries(values)) p.type(f, v); await p.save(); };
  // A first one of their own takes the place of the examples.
  await add("Terms", "New term", { name: "Winter", starts: "2020-01-06", fee: "30" });
  await add("Members", "New member", { name: "Ida Moss", joined: "2020-01-10" });
  expect(p.text()).toContain("1 to pay for Winter");
  await p.press("Fees");
  await p.tick("Ida Moss");
  expect(p.text()).toContain("Everybody has paid for Winter");
  await add("Terms", "New term", { name: "Summer" });
  expect(p.text()).toContain("1 to pay for Summer");
  expect(p.list().find((l) => l.includes("Winter"))).toContain("1 of 1 paid");
}));
