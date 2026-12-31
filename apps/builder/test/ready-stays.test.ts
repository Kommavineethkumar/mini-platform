// @vitest-environment happy-dom
// What is only put under something stays when that is removed: a guest without a table is still invited, and money spent is still spent.
import { expect, it } from "vitest";
import { type By, day, desk } from "./readyDesk";
import { drawn } from "./readyHands";

/** Removes the open record. Mini says first what stays, in a window of its own. */
async function remove(by: By) {
  const windows: ShadowRoot[] = [], page = (by.win as unknown as { Element: typeof Element }).Element.prototype, attach = page.attachShadow;
  page.attachShadow = function (how) { const made = attach.call(this, how); windows.push(made); return made; };
  await by.press("Edit");
  await by.press("Remove");
  const asked = windows.map((w) => w.querySelector("dialog[open]")).find(Boolean) as HTMLElement;
  const said = asked.textContent ?? "";
  [...asked.querySelectorAll("button")].find((b) => b.textContent === "Remove")?.click();
  await drawn();
  return said;
}

it("Guest list: removing a table leaves its guests, who then have no table, with Undo", { timeout: 60_000 }, () => desk("guests", async (by) => {
  const table = by.kept.tables?.add({ name: "Window table", seats: 8 })?.id;
  const guest = by.kept.guests?.add({ name: "Ana Costa", howMany: 2, reply: "Coming", table })?.id;
  await by.press("Tables");
  await by.open("Window table");
  expect(await remove(by)).toMatch(/1 guest.*Stay/);
  expect(by.kept.tables?.get(table as string)).toBeNull();
  await by.press("Replies");
  expect(by.rows().join()).toContain("Ana Costa");
  await by.press("Undo");
  expect(by.kept.guests?.get(guest as string)?.table).toBe(table);
  expect(by.kept.tables?.get(table as string)?.name).toBe("Window table");
}));

it("Monthly budget: removing a category leaves what was spent in it, and the month's sum", { timeout: 60_000 }, () => desk("budget", async (by) => {
  const category = by.kept.categories?.add({ name: "Travel", monthlyLimit: 200 })?.id;
  by.kept.spending?.add({ what: "Train", amount: 45, date: day(0), category, paid: "Paid" });
  await by.press("Categories");
  await by.open("Travel");
  expect(await remove(by)).toMatch(/1 expense.*Stay/);
  await by.press("Overview");
  expect(by.text("main")).toContain("$45");
  expect(by.text("main")).toContain("No category");
}));
