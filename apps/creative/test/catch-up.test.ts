// Catch up (Labs): what came in since you were last in a session, worked out from the room alone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catchUpLab, catchUpOf, catchUpText, markText, namesText, stepLabel } from "../src/catchUp";
import { boardOf, type Entry, type Item } from "../src/model";

const me = { id: "me", name: "Rico" };
const asha = { id: "asha", name: "Asha" };
const ben = { id: "ben", name: "Ben" };
const card = (id: string, by: { id: string; name: string }, at: number, lane = "ideas"): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane, by, at } });
const vote = (c: string, by: { id: string; name: string }, at: number): Entry<Item> => ({ id: `v:${c}:${by.id}`, value: { t: "vote", card: c, by, at } });

describe("catch up", () => {
  it("has its own switch in the manifest, off by default, named in plain words", () => {
    const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings?: { key: string; type: string; title: string; default: unknown }[] };
    expect(m.settings?.find((x) => x.key === "labsCatchUp")).toMatchObject({ type: "boolean", default: false, title: "Labs: Catch up on a session" });
  });

  it("is on only when its switch is exactly true", () => {
    expect(catchUpLab(undefined)).toBe(false);
    expect(catchUpLab({ labsCatchUp: "yes" })).toBe(false);
    expect(catchUpLab({ labsCatchUp: true })).toBe(true);
  });

  it("finds other people's new cards and votes, in board order, and who", () => {
    const entries = [card("a", me, 10), card("b", asha, 20), card("c", ben, 120), card("d", me, 130), vote("b", ben, 110), vote("b", asha, 140), vote("a", me, 150), vote("a", ben, 30)];
    const board = boardOf(entries, "brainstorm", me.id);
    const c = catchUpOf(entries, board, me.id, 100, false);
    expect(c).not.toBeNull();
    expect([...(c?.cards ?? [])]).toEqual(["c"]);
    expect(c?.voteCount).toBe(2);
    expect(c?.votes.get("b")).toBe(2);
    expect(c?.steps).toEqual(["b", "c"]);
    expect(c?.people).toEqual(["Asha", "Ben"]);
    if (c) expect(catchUpText(c)).toBe("Since you were here: 1 new card and 2 votes, from Asha and Ben.");
  });

  it("leaves votes out while they are hidden, and is quiet when nothing came in", () => {
    const entries = [card("a", asha, 10), vote("a", ben, 200)];
    const board = boardOf(entries, "brainstorm", me.id);
    expect(catchUpOf(entries, board, me.id, 100, true)).toBeNull();
    expect(catchUpOf(entries, board, me.id, 100, false)?.voteCount).toBe(1);
    expect(catchUpOf([card("a", me, 200)], boardOf([card("a", me, 200)], "brainstorm", me.id), me.id, 100, false)).toBeNull();
  });

  it("says the words plainly", () => {
    expect(namesText(["Asha"])).toBe("Asha");
    expect(namesText(["Asha", "Ben", "Cy"])).toBe("Asha, Ben and 1 other");
    expect(namesText(["Asha", "Ben", "Cy", "Dee"])).toBe("Asha, Ben and 2 others");
    expect(stepLabel(0, 3)).toBe("Show me");
    expect(stepLabel(1, 3)).toBe("Next (2 of 3)");
    expect(stepLabel(3, 3)).toBe("Done");
    expect(markText(true, 0)).toBe("New");
    expect(markText(false, 1)).toBe("1 new vote");
    for (const s of [stepLabel(0, 1), markText(false, 3)]) expect(s).not.toContain("!");
  });
});
