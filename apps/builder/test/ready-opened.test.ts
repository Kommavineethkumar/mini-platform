// @vitest-environment happy-dom
// What is pressed is what opens, also while a search or "Only mine" hides it from its list.
import { describe, expect, it } from "vitest";
import garage from "../src/core/ready/pages/garage";
import homes from "../src/core/ready/pages/homes";
import hotel from "../src/core/ready/pages/hotel";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

describe("what is pressed is what opens", () => {
  it("Homes: a request of somebody else, from the page of its home, with Only mine on", { timeout: 60_000 }, async () => {
    await use(homes, async (by) => {
      const { homes: all, requests } = by.kept;
      const h = all?.add({ home: "4 Mill Lane", tenant: "Mia Berg" }) as { id: string };
      requests?.add({ home: h.id, what: "A lamp is out", who: "Tom Reed", state: "Open", told: day(-3) });
      requests?.add({ home: h.id, what: "The tap drips", who: "Leo Berg", state: "Open", told: day(-3) });
      await drawn();
      await by.press("Only mine");
      expect(by.text("#requests")).not.toContain("The tap drips");
      await by.open("homes", h.id);
      await by.press("The tap drips");
      expect(by.text("#request h2")).toBe("The tap drips");
    });
  });
  it("Car workshop: a job from Mini's search while another word stands in the search box", { timeout: 60_000 }, async () => {
    await use(garage, async (by) => {
      const { cars, jobs } = by.kept;
      const [a, b] = ["AB 123", "XY 987"].map((plate) => cars?.add({ plate })) as { id: string }[];
      jobs?.add({ car: a?.id, what: "New tyres", day: day(0), state: "Here", who: "Tom Reed" });
      const brakes = jobs?.add({ car: b?.id, what: "Brakes squeak", day: day(0), state: "Here", who: "Tom Reed" }) as { id: string };
      await drawn();
      by.type("#find-jobs", "AB 123");
      await drawn();
      await by.open("jobs", brakes.id);
      expect(by.text("#job h2")).toBe("Brakes squeak");
    });
  });
  it("Guest rooms: the room of a request, with Only mine on, and a request that was done weeks ago", { timeout: 60_000 }, async () => {
    await use(hotel, async (by) => {
      const { rooms, asks } = by.kept;
      rooms?.add({ room: "101", plan: "Leaves", planFor: day(0), state: "To clean", who: "Tom Reed" });
      const other = rooms?.add({ room: "102", plan: "Leaves", planFor: day(0), state: "To clean", who: "Leo Berg" }) as { id: string };
      asks?.add({ what: "More towels", room: other.id });
      const old = asks?.add({ what: "A taxi at six", done: true, on: `${day(-20)}T18:00` }) as { id: string };
      await drawn();
      await by.open("asks", old.id);
      expect(by.text("#asks-past")).toContain("A taxi at six");
      await by.press("Rooms");
      await by.press("Only mine");
      expect(by.text("#rooms")).not.toContain("102");
      await by.open("rooms", other.id);
      expect(by.text("#room h2")).toBe("Room 102");
    });
  });
});
