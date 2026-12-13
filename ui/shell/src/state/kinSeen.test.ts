// @vitest-environment happy-dom
// Kin, round one hundred and eighty-six: noting the titles of rows seen (state/kinSeen.ts) and naming a gone relative by them
// (state/rooms.ts `kinGraph`'s `names`).
import { describe, expect, it } from "vitest";
import { KIN_SEEN_TITLE_MAX, noteSeenTitles } from "./kinSeen";
import { closedName, kinGraph, kinMarkLabel } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

const B = "dev.mini.browser";
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, ...extra });
const K = (id: string) => keyOf({ appId: B, id });
const priv = (e: SbEntry) => !!e.private;

describe("noteSeenTitles", () => {
  it("notes each titled row by its key, its newest title, trimmed and cut", () => {
    const a = noteSeenTitles(new Map(), [tab("t1", { title: "  Ring buffers " }), tab("t2", { title: "" }), tab("t3", { title: "x".repeat(300) })], priv);
    expect([...a]).toEqual([[K("t1"), "Ring buffers"], [K("t3"), "x".repeat(KIN_SEEN_TITLE_MAX)]]);
    const b = noteSeenTitles(a, [tab("t1", { title: "Ring buffers, part two" })], priv);
    expect(b.get(K("t1"))).toBe("Ring buffers, part two");
    // A row that has gone keeps what was noted.
    expect(b.get(K("t3"))).toBe("x".repeat(KIN_SEEN_TITLE_MAX));
  });

  it("gives back the same map when nothing changed", () => {
    const a = noteSeenTitles(new Map(), [tab("t1", { title: "Ring buffers" })], priv);
    expect(noteSeenTitles(a, [tab("t1", { title: "Ring buffers" })], priv)).toBe(a);
    expect(noteSeenTitles(a, [], priv)).toBe(a);
  });

  it("never notes a private row, and forgets one that turns private", () => {
    const a = noteSeenTitles(new Map(), [tab("t1", { title: "Ring buffers" }), tab("p", { private: true, title: "Bank" })], priv);
    expect(a.has(K("p"))).toBe(false);
    const b = noteSeenTitles(a, [tab("t1", { private: true, title: "Ring buffers" })], priv);
    expect(b.size).toBe(0);
  });

  it("past the cap lets go of the oldest rows that are no longer open first", () => {
    let m = noteSeenTitles(new Map(), [tab("a"), tab("b"), tab("c")], priv, 3);
    m = noteSeenTitles(m, [tab("a"), tab("d")], priv, 3);
    expect([...m.keys()]).toEqual([K("a"), K("c"), K("d")]);
    m = noteSeenTitles(m, [tab("e"), tab("f"), tab("g"), tab("h")], priv, 3);
    expect(m.size).toBe(3);
    expect([...m.keys()]).toEqual([K("f"), K("g"), K("h")]);
  });
});

describe("kinGraph names a gone relative by the title it had", () => {
  const queues = tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }] });
  const names = new Map([[K("t1"), "Ring buffers"]]);

  it("in the row's mark and the thread", () => {
    const g = kinGraph([queues], [], undefined, names);
    expect(kinMarkLabel(g.of(K("t2")))).toBe("Opened from Ring buffers");
    expect(g.thread(K("t2")).map((r) => [r.title, r.entry])).toEqual([["Ring buffers", null]]);
    // Without names, as before.
    expect(kinMarkLabel(kinGraph([queues], []).of(K("t2")))).toBe("Opened from a closed tab");
    expect(closedName({ key: K("t1") })).toBe("a closed tab");
  });

  it("only for a relative with no row: a live row's own title, or none, stays as it is", () => {
    const g = kinGraph([tab("t1", { title: "" }), queues], [], undefined, names);
    expect(g.of(K("t2"))[0]?.title).toBeNull();
    const live = kinGraph([tab("t1", { title: "Ring buffers today" }), queues], [], undefined, names);
    expect(live.of(K("t2"))[0]?.title).toBe("Ring buffers today");
  });

  it("never a private row's", () => {
    const g = kinGraph([tab("t1", { private: true, title: "Private" }), tab("t4", { from: [{ rel: "opened", id: "t1" }] })], [], undefined, new Map([[K("t1"), "Ring buffers"]]));
    // A live private row is never called by a name noted for its key.
    expect(g.of(K("t4")).map((r) => [r.private, r.title])).toEqual([[true, null]]);
    expect(kinMarkLabel(g.of(K("t4")))).toBe("Opened from a private tab");
  });
});
