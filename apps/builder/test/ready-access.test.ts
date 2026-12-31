// @vitest-environment happy-dom
// Access desk: a system that gets another name, and what was answered long ago.
import { describe, expect, it } from "vitest";
import access from "../src/core/ready/pages/access";
import { drawn, use } from "./readyHands";

const kept = (table: string, id: string, fields: object, days = -40) => { const at = Date.now() + days * 86_400_000; return { [`tb:${table}:${id}`]: { id, createdAt: at, updatedAt: at, ...fields } }; };

describe("Access desk", () => {
  it("calls requests and what people have by the new name of a system", { timeout: 60_000 }, async () => {
    await use(access, async (by) => {
      const { systems, asks, access: has } = by.kept;
      const s = systems?.add({ name: "Shop admin", owner: "Tom Reed" }) as { id: string };
      const r = asks?.add({ title: "Shop admin for Mira Olsen", who: "Mira Olsen", system: s.id, why: "Pictures", askedBy: "Mira Olsen", state: "Waiting" }) as { id: string };
      const a = has?.add({ title: "Shop admin for Leo Berg", who: "Leo Berg", system: s.id, state: "Has it" }) as { id: string };
      await drawn();
      await by.open("systems", s.id);
      await by.press("Change");
      await by.fill({ name: "Store desk" });
      await by.press("Requests");
      expect(by.text("#waiting")).toContain("Store desk for Mira Olsen");
      expect(asks?.get(r.id)?.title).toBe("Store desk for Mira Olsen");
      expect(has?.get(a.id)?.title).toBe("Store desk for Leo Berg");
    });
  });
  it("shows every request that was answered, not only the last thirty", { timeout: 60_000 }, async () => {
    const asks = Object.assign({}, ...Array.from({ length: 40 }, (_, i) => kept("asks", `a${i}`, { title: `Till for Person ${i}`, who: `Person ${i}`, system: "s9", why: "Work", askedBy: `Person ${i}`, state: "Sent back" }, -i)));
    await use(access, async (by) => {
      await drawn();
      expect(by.text("#over")).toContain("Till for Person 39");
    }, { ...kept("systems", "s9", { name: "Till", owner: "Tom Reed" }), ...asks });
  });
});
