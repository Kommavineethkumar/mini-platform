// @vitest-environment happy-dom
// Event day and Client trips: what is left of an amount, to the cent.
import { expect, it } from "vitest";
import clienttrips from "../src/core/ready/pages/clienttrips";
import runsheet from "../src/core/ready/pages/runsheet";
import type { Kept } from "./readyHands";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

it("Event day: an offer for exactly what is left is not more than is left", { timeout: 60_000 }, () => use(runsheet, async (by) => {
  const e = (by.kept.events as Kept).add({ name: "Fair", day: day(20), budget: 1000.3 }), bookings = by.kept.bookings as Kept;
  bookings.add({ event: e.id, what: "Food", name: "Bakery", state: "Booked", price: 500.1 });
  bookings.add({ event: e.id, what: "Sound", name: "Loud and clear", state: "Offer in", price: 500.2 });
  await by.open("events", e.id);
  expect(by.text("#bookings")).toContain("Loud and clear");
  expect(by.text("#bookings")).not.toContain("more than is left");
  expect(by.text("#bookings")).toMatch(/\D0 left with it/);
}));

it("Client trips: bookings that come to the price agreed do not cost more than it", { timeout: 60_000 }, () => use(clienttrips, async (by) => {
  const t = (by.kept.trips as Kept).add({ trip: "Lisbon", start: day(30), back: day(33), price: 100.3, state: "Agreed" });
  for (const price of [33.1, 33.2, 34]) (by.kept.bookings as Kept).add({ trip: t.id, kind: "Other", what: `Part ${price}`, state: "Booked", price });
  await by.open("trips", t.id);
  await drawn();
  expect(33.1 + 33.2 + 34).toBeGreaterThan(100.3);
  expect(by.text("#trip")).toContain("Costs us100.3");
  expect(by.text("#trip")).not.toContain("more than the price agreed");
}));
