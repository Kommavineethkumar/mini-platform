// @vitest-environment happy-dom
// Members and fees as the leaders of a club use it: who has to pay for the term, ticked off as they do.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { day, desk } from "./readyDesk";
import { openApp } from "./smokeRun";

const drawn = () => new Promise((r) => setTimeout(r, 20));

async function club(run: (at: { text(): string; press(words: string): Promise<void>; list(): string[]; tick(name: string): Promise<void>; type(field: string, value: string): void; value(field: string): string; check(field: string): void; save(): Promise<void>; fields(): string[]; copied(): string; said(): string; }) => Promise<void>) {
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
      value: (field) => (win.document.querySelector(`dialog form [name="${field}"]`) as unknown as HTMLInputElement).value,
      check: (field) => { (win.document.querySelector(`dialog form [name="${field}"]`) as unknown as HTMLInputElement).checked = true; },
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

// What came in was worked out from the fee of today: half a fee from this term on turned the terms before it into half as well.
it("leaves what came in as it was when a fee changes later", () => club(async (p) => {
  const cameIn = async (term: string) => { await p.press("Terms"); await p.press(term); return /Came in\D*(\d+)/.exec(p.text())?.[1]; };
  expect(await cameIn("Autumn term")).toBe("180");
  await p.press("Members");
  await p.press("Zoya Rahman");
  await p.press("Edit");
  p.type("ownFee", "10");
  await p.save();
  expect(await cameIn("Autumn term")).toBe("180");
  await p.press("Edit");
  p.type("fee", "90");
  await p.save();
  expect(await cameIn("Autumn term")).toBe("180");
  // The next payment is what she pays now, and stands on her page.
  await p.press("Fees");
  await p.tick("Zoya Rahman");
  expect(p.said()).toContain("Not paid: Zoya Rahman");
  expect(await cameIn("Spring term")).toBe("40");
  await p.press("Fees");
  await p.tick("Zoya Rahman");
  expect(await cameIn("Spring term")).toBe("50");
  // A wrong tick is taken back with Undo, the payment too.
  await p.press("Fees");
  await p.tick("Oskar Lind");
  await p.press("Undo");
  expect(await cameIn("Spring term")).toBe("50");
}));

it("takes a payment of another amount on the member's page", () => club(async (p) => {
  await p.press("Terms"); await p.press("New term"); p.type("name", "Winter"); p.type("starts", "2020-01-06"); p.type("fee", "30"); await p.save();
  await p.press("Members"); await p.press("New member"); p.type("name", "Ida Moss"); p.type("joined", "2020-01-10"); await p.save();
  await p.press("Ida Moss");
  await p.press("Add payment");
  p.type("amount", "25");
  await p.save();
  expect(p.text()).toMatch(/Has paid forWinter/);
  expect(p.list().join("|")).toMatch(/Winter.*25/);
  await p.press("Terms");
  await p.press("Winter");
  expect(p.text()).toMatch(/Came in\D*25/);
  expect(p.list().join("|")).toMatch(/Ida Moss.*25/);
}));

// A family that pays 40 in two halves stood under Paid after the first one, and nobody was asked for the other.
it("takes a fee in parts: the rest stays to pay, a tick is the rest, and taking it off leaves the part", () => club(async (p) => {
  await p.press("Terms"); await p.press("New term"); p.type("name", "Winter"); p.type("starts", "2020-01-06"); p.type("fee", "40"); await p.save();
  await p.press("Members"); await p.press("New member"); p.type("name", "Ida Moss"); p.type("joined", "2020-01-10"); await p.save();
  await p.press("Ida Moss");
  await p.press("Add payment");
  p.type("amount", "15.5");
  p.check("part");
  await p.save();
  expect(p.text()).toMatch(/Has to pay forWinter/);
  expect(p.list().join("|")).toMatch(/Winter.*a part.*15\.50/);
  // The next one starts with what is left.
  await p.press("Add payment");
  expect(p.value("amount")).toBe("24.5");
  await p.press("Cancel");
  await p.press("Fees");
  expect(p.text()).toContain("1 to pay for Winter");
  expect(p.list().join("|")).toMatch(/\$15\.50 came in.*\$24\.50/);
  await p.tick("Ida Moss");
  expect(p.text()).toContain("Everybody has paid for Winter");
  await p.tick("Ida Moss");
  expect(p.list().join("|")).toMatch(/\$15\.50 came in.*\$24\.50/);
  await p.press("Terms");
  await p.press("Winter");
  expect(p.text()).toMatch(/Came in\$15\.50Still to come\$24\.50/);
  await p.press("Add payment");
  p.type("amount", "24.5");
  p.check("part");
  await p.save();
  // Both parts together are the fee.
  expect(p.text()).toMatch(/Paid1of 1Came in\$40Still to come\$0/);
}));

// Parts of 20, 20 and 10 for a fee of 40: a tick taken off said "Not paid" and took 10 away, and the tick stayed.
it("a tick taken off means not paid, also where the parts came to more than the fee", () => club(async (p) => {
  await p.press("Terms"); await p.press("New term"); p.type("name", "Winter"); p.type("starts", "2020-01-06"); p.type("fee", "40"); await p.save();
  await p.press("Members"); await p.press("New member"); p.type("name", "Ida Moss"); p.type("joined", "2020-01-10"); await p.save();
  await p.press("Ida Moss");
  for (const amount of ["20", "20", "10"]) { await p.press("Add payment"); p.type("amount", amount); p.check("part"); await p.save(); }
  await p.press("Fees");
  expect(p.text()).toContain("Everybody has paid for Winter");
  await p.tick("Ida Moss");
  expect(p.list().join("|")).toMatch(/\$20 came in.*\$20/);
  await p.press("Undo");
  expect(p.text()).toContain("Everybody has paid for Winter");
}));

// Two leaders at the door, one of them with no connection: both ticks are kept, and the fee came in twice.
it("counts a fee once that two leaders ticked at once, and one press takes both ticks off", () => desk("members", async (by) => {
  const term = by.kept.terms!.add({ name: "Winter", starts: day(-3), fee: 40 }), ida = by.kept.members!.add({ name: "Ida Moss", state: "Member", joined: day(-300) });
  await drawn();
  await by.press("Fees");
  const box = () => by.win.document.querySelector('[aria-label="Paid: Ida Moss"]') as unknown as HTMLElement;
  box().click();
  await drawn();
  const mine = by.kept.payments!.all().find((p) => p.member === ida.id) as Record<string, unknown>, { id: _id, createdAt: _at, updatedAt: _then, ...same } = mine;
  // What the other one's tick keeps, as it comes in.
  by.kept.payments!.add(same);
  await by.press("Terms");
  await by.open("Winter");
  expect(by.text("main")).toMatch(/Came in\$40Still to come\$0/);
  expect(by.text("main")).toContain("ticked twice, counts once");
  // One that somebody writes down beside it is money that came in.
  by.kept.payments!.add({ member: ida.id, term: term.id, amount: 5, paidOn: day(0) });
  await drawn();
  expect(by.text("main")).toMatch(/Came in\$45/);
  await by.press("Fees");
  box().click();
  await drawn();
  expect(by.kept.payments!.all().filter((p) => p.member === ida.id)).toHaveLength(0);
}));
