// @vitest-environment happy-dom
// Client trips: money with cents.
import { describe, expect, it } from "vitest";
import clienttrips from "../src/core/ready/pages/clienttrips";
import { day } from "./readyDesk";
import { use } from "./readyHands";

describe("Client trips", () => {
  it("does not say that bookings cost more than agreed when they cost just that", { timeout: 60_000 }, async () => {
    await use(clienttrips, async (by) => {
      const { trips, bookings } = by.kept;
      const t = trips?.add({ trip: "Week in Rome", start: day(20), back: day(27), state: "Agreed", price: 660.3 }) as { id: string };
      for (const [what, price] of [["Train there", 110.1], ["Hotel", 440.1], ["Train back", 110.1]] as const) bookings?.add({ trip: t.id, what, price, day: day(21), state: "Booked" });
      await by.open("trips", t.id);
      expect(by.text("#trip")).toContain("660.3");
      expect(by.text("#trip")).not.toContain("more than the price agreed");
      bookings?.add({ trip: t.id, what: "Museum", price: 12.5, day: day(22), state: "Booked" });
      await by.open("trips", t.id);
      expect(by.text("#trip")).toContain("The bookings cost 12.5 more than the price agreed.");
    });
  });
});
