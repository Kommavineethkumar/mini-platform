import { describe, expect, it } from "vitest";
import { stillTheirs } from "../src/leaving";
import type { BookingOut } from "../src/worker";

const people = [{ id: "u2", name: "Ben", you: true as const }, { id: "u1", name: "Asha" }];
const book = (id: string, more: object): BookingOut => ({ id, type: "other", title: id, from: "2030-09-12", when: "", over: false, hasCode: false, open: true, ...more });

describe("what somebody does for a shared trip", () => {
  it("is what they bring, will book and still have to do", () => {
    expect(stillTheirs({
      people,
      bring: [{ id: "k1", name: "Tent", amount: 1, packed: true, who: "u2" }, { id: "k2", name: "Rope", amount: 1, packed: false, who: "u1" }, { id: "k3", name: "Map", amount: 1, packed: false }],
      bookings: [book("Car", { taker: "u2" }), book("Bus", {}), book("Boat", { taker: "u1" }), book("Hotel", { open: undefined, who: "u2" })],
      todo: [{ id: "j1", text: "Get euros", done: false, who: "u2" }, { id: "j2", text: "Tell Mia", done: true, who: "u2" }, { id: "j3", text: "Visa", done: false, everyone: { did: [], left: ["u2"] } }],
    }).map((t) => `${t.does} ${t.what}`)).toEqual(["Bring Tent", "Book Car", "Do Get euros"]);
  });
  it("leaves out a booking that is for them alone, and is nothing on a trip of one's own", () => {
    expect(stillTheirs({ people, bookings: [book("Flight", { taker: "u2", for: ["u2"] }), book("Ferry", { taker: "u2", for: ["u1", "u2"] })] }).map((t) => t.what)).toEqual(["Ferry"]);
    expect(stillTheirs({ bookings: [book("Car", {})], todo: [{ id: "j1", text: "Get euros", done: false }] })).toEqual([]);
  });
});
