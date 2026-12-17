// The side panel's chat switcher heads its recent chats as Pinned, Today, Yesterday and Earlier.
import { expect, it } from "vitest";
import { chatDayGroups } from "../src/ui/Panel";

it("groups chats by pin, then by the day they were last active", () => {
  const now = new Date(2026, 11, 17, 15, 0).getTime();
  const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
  const chats = [
    { id: "p", pinned: true, updatedAt: at(1, 9) },
    { id: "t", updatedAt: at(17, 9) },
    { id: "y", updatedAt: at(16, 23) },
    { id: "e", updatedAt: at(15, 12) },
  ];
  expect(chatDayGroups(chats, now).map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([["Pinned", ["p"]], ["Today", ["t"]], ["Yesterday", ["y"]], ["Earlier", ["e"]]]);
  expect(chatDayGroups([{ updatedAt: at(17, 1) }], now).map((g) => g.label)).toEqual(["Today"]);
  expect(chatDayGroups([], now)).toEqual([]);
});
