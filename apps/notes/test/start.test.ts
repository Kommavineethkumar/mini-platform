// What stands on the start page, and in which order.
import { describe, expect, it } from "vitest";
import type { NoteView } from "../src/core";
import { cardOf } from "../src/cards/model";
import { carryOn, dueSoon, openingOf, pinsOf } from "../src/start/model";
import { todosIn } from "../src/todos/model";

const note = (id: string, updatedAt: number, text = `Note ${id}`, pinned = false) => ({ id, text, title: text.split("\n")[0], pinned, createdAt: 1, updatedAt }) as NoteView;

describe("the start page's parts", () => {
  it("carries on with the last note, also a pinned one, and lists the few before it without the pinned", () => {
    const all = [note("a", 1), note("b", 9, "B", true), note("c", 5), note("d", 4, "D", true), note("e", 3), note("f", 2)];
    const { lead, rest } = carryOn(all, new Set());
    expect([lead?.id, rest.map((n) => n.id)]).toEqual(["b", ["c", "e", "f"]]);
    expect(carryOn(all, new Set(["b"])).lead?.id).toBe("c");
    expect(pinsOf(all, new Set(["b"])).map((n) => n.id)).toEqual(["d"]);
    expect(carryOn([], new Set())).toEqual({ lead: undefined, rest: [] });
  });
  it("puts today first, then what is late, then the week; what is long past or far off waits elsewhere", () => {
    const text = ["List", "2026-12-26 today", "2026-12-20 late", "2026-12-24 later late", "2026-12-27 tomorrow", "2027-01-20 far", "2026-02-01 long past", "no date"].map((l, i) => (i ? `- [ ] ${l}` : l)).join("\n");
    const todos = todosIn([note("a", 1, text)], "2026-12-26");
    expect(dueSoon(todos, "2026-12-26", 1).items.map((t) => t.due)).toEqual(["2026-12-26", "2026-12-24", "2026-12-20", "2026-12-27"]);
    expect(dueSoon(todos, "2026-12-26", 1, 2)).toMatchObject({ more: 2 });
    expect(dueSoon([], "2026-12-26", 1)).toEqual({ items: [], more: 0 });
  });
  it("says a note's first words without its marks, its code and what is ticked", () => {
    expect(openingOf(cardOf(note("a", 1, "Trip\n\nTram **early**.\n- [x] Pack\n- [ ] Tickets\n```\ncode\n```")))).toBe("Tram early.");
    expect(openingOf(cardOf(note("a", 1, "Bring\n- [x] Pack\n- [ ] Tickets\n- [ ] Map")))).toBe("Tickets, Map");
    expect(openingOf(cardOf(note("a", 1, "Trip\n\n> [!tip] Bags\n> One only.\n\n> [!columns|2:1]\n> Left\n>\n> ---\n>\n> Right\n\n![[Money#Shared]]")))).toBe("Bags One only. Left Right Money › Shared");
  });
});
