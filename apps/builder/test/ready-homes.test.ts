// @vitest-environment happy-dom
// Homes: who asked for something stays who it was when somebody else moves in.
import { describe, expect, it } from "vitest";
import homes from "../src/core/ready/pages/homes";
import { day } from "./readyDesk";
import { use } from "./readyHands";

describe("Homes", () => {
  it("keeps who told us of a repair when the home has another tenant", { timeout: 60_000 }, async () => {
    await use(homes, async (by) => {
      const { homes: all, requests } = by.kept;
      const h = all?.add({ home: "4 Mill Lane", tenant: "Mia Berg", rooms: "Hall" }) as { id: string };
      const old = requests?.add({ home: h.id, what: "The tap drips", state: "Done", told: day(-30), closedOn: day(-20) }) as { id: string };
      const said = requests?.add({ home: h.id, what: "A lamp is out", from: "The caretaker", state: "Open", told: day(-3) }) as { id: string };
      await by.open("homes", h.id);
      await by.press("Change");
      await by.fill({ tenant: "Leo Martins" });
      await by.open("requests", old.id);
      expect(by.text("#request")).toContain("Mia Berg told us");
      expect(by.text("#request")).not.toContain("Leo Martins told us");
      expect(requests?.get(said.id)?.from).toBe("The caretaker");
      // A name that is only written better is no other tenant.
      await by.open("homes", h.id);
      await by.press("Change");
      await by.fill({ tenant: "Leo Martins Silva" });
      expect(requests?.all().some((r) => r.from === "Leo Martins")).toBe(false);
    });
  });
  it("calls the inspections of a home by its new name", { timeout: 60_000 }, async () => {
    await use(homes, async (by) => {
      const { homes: all, checks, rooms, requests } = by.kept;
      const h = all?.add({ home: "4 Mill Lane", tenant: "Mia Berg", rooms: "Hall" }) as { id: string };
      const c = checks?.add({ name: "Regular: 4 Mill Lane", home: h.id, kind: "Regular", day: day(-1) }) as { id: string };
      const hall = rooms?.add({ check: c.id, room: "Hall", state: "Damaged" }) as { id: string };
      const r = requests?.add({ home: h.id, what: "Paint the hall", state: "Open", told: day(-1), seen: hall.id }) as { id: string };
      await by.open("homes", h.id);
      await by.press("Change");
      await by.fill({ home: "4a Mill Lane" });
      expect(checks?.get(c.id)?.name).toBe("Regular: 4a Mill Lane");
      await by.open("requests", r.id);
      expect(by.text("#request")).toContain("Hall, Regular: 4a Mill Lane");
    });
  });
});
