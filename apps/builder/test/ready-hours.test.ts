// @vitest-environment happy-dom
// Client hours: a client's rate goes up, as it does at the turn of a year, while the work before it is still to be invoiced.
import { expect, it, vi } from "vitest";
import { type By, day, desk } from "./readyDesk";

const hours = (as: (by: By) => Promise<void>) => desk("hours", as);
/** A client at 45 with 2 hours to invoice and 1 that is invoiced. */
function client(by: By) {
  const id = by.kept.clients?.add({ name: "Cedar Bakery", hourlyRate: 45 })?.id ?? "";
  by.kept.work?.add({ what: "Menu card", client: id, date: day(-9), hours: 2 });
  by.kept.work?.add({ what: "Price list", client: id, date: day(-40), hours: 1, invoiced: true });
  return id;
}

// It stood as $100 to invoice, and what was invoiced for $45 as $50.
it("a new rate counts for the work from then on", () => hours(async (by) => {
  const id = client(by);
  await by.press("Clients");
  await by.open("Cedar Bakery");
  await by.press("Edit");
  await by.fill({ hourlyRate: "50" });
  expect(by.text("#record-figures")).toContain("To invoice$90");
  await vi.waitFor(() => expect(by.text("[data-mini-toast]")).toContain("2 entries so far stay at $45 an hour"));
  expect(by.rows().find((x) => x.includes("Price list"))).toMatch(/1 hour · \$45 an hour\$45/);
  await by.press("Add entry");
  await by.fill({ what: "New menu", hours: "1" });
  expect(by.text("#record-figures")).toContain("To invoice$140");
  // Once more: the entry at 50 stays at 50.
  await by.press("Edit");
  await by.fill({ hourlyRate: "60" });
  expect(by.text("#record-figures")).toContain("To invoice$140");
  expect(by.kept.work?.all().filter((r) => r.client === id).map((r) => r.rate).sort()).toEqual([45, 45, 50]);
}), 60_000);

it("a rate that was a slip is put right for all of it with Undo, and a first rate is for what is there", () => hours(async (by) => {
  client(by);
  await by.press("Clients");
  await by.open("Cedar Bakery");
  await by.press("Edit");
  await by.fill({ hourlyRate: "54" });
  await vi.waitFor(() => by.press("Undo"));
  expect(by.text("#record-figures")).toContain("To invoice$108");
  const id = by.kept.clients?.add({ name: "Blue Door" })?.id;
  by.kept.work?.add({ what: "Window", client: id, date: day(-1), hours: 3 });
  await by.press("Clients");
  await by.open("Blue Door");
  await by.press("Edit");
  await by.fill({ hourlyRate: "20" });
  expect(by.text("#record-figures")).toContain("To invoice$60");
  // Another name changes no rate.
  await by.press("Edit");
  await by.fill({ name: "Blue Door Studio" });
  expect(by.kept.work?.all().filter((r) => r.client === id).map((r) => r.rate ?? null)).toEqual([null]);
}), 60_000);

// The hours of an archived client stood under To invoice, and what they come to did not.
it("hours still to invoice count with their money, also for a client who was archived", () => hours(async (by) => {
  const id = client(by);
  await by.press("Clients");
  (by.kept.clients as unknown as { archive(id: string): void }).archive(id);
  await by.press("To invoice");
  expect(by.text("#invoice")).toContain("To invoice$902 hours");
  expect(by.text("#invoice")).toContain("What is left is for clients who are archived.");
  expect(by.text("#headline")).toBe("$90 to invoice");
  expect(by.saved("widget")).toMatchObject({ value: "$90" });
}), 60_000);
