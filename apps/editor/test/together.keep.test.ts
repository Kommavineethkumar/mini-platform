// Edit together (Labs, `labsTogether`): the notes of words nobody else has yet (src/together/keep.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { lostWords, type Note, Notes } from "../src/together/keep";

const kv = vi.hoisted(() => ({ kept: new Map<string, unknown>(), sets: 0, slow: null as Promise<void> | null }));
vi.mock("@mini/sdk", () => ({ mini: { kv: {
  list: async (p = "") => [...kv.kept.keys()].filter((k) => k.startsWith(p)), get: async (k: string) => kv.kept.get(k),
  set: async (k: string, v: unknown) => { kv.sets++; await kv.slow; kv.kept.set(k, structuredClone(v)); }, delete: async (k: string) => { kv.kept.delete(k); },
} } }));
const note = (over: Partial<Note> = {}): Note => ({ id: "text000001", me: "writer0001", name: "cart.js", owner: "Ben Ito", n: 3, sent: "sent", waiting: "waiting", aside: "", at: Date.now(), ...over });
const settle = () => new Promise((ok) => { setTimeout(ok, 5); });
beforeEach(() => { kv.kept.clear(); kv.sets = 0; kv.slow = null; });

it("says what never arrived, by the last step of that writer in the text", () => {
  expect(lostWords(note(), 2)).toBe("sent\nwaiting");
  expect(lostWords(note(), 3)).toBe("waiting");
  expect(lostWords(note(), 4)).toBe("");
  expect(lostWords(note({ aside: "aside" }), 4)).toBe("aside");
  expect(lostWords(note())).toBe("sent\nwaiting");
});

describe("the notes", () => {
  const here = { key: "w:a", workspaceId: "a" }, notes = () => new Notes(here);
  it("writes the first at once and then only the newest, and a drop is the last word", async () => {
    let go = () => {};
    kv.slow = new Promise((ok) => { go = ok; });
    const n = notes();
    for (const waiting of ["a", "ab", "abc"]) n.keep(note({ waiting }));
    expect(kv.sets).toBe(1);
    go(); await settle();
    expect([kv.sets, (await n.all()).map((x) => x.waiting)]).toEqual([2, ["abc"]]);
    n.keep(note({ waiting: "abcd" })); n.drop(note());
    await settle();
    expect(await n.all()).toEqual([]);
  });
  it("gives back only those of the same place, the latest first, and none that is not a note or months old", async () => {
    const n = notes();
    n.keep(note({ at: Date.now() - 1_000 })); n.keep(note({ me: "writer0002" })); n.keep(note({ me: "writer0003", at: 5 }));
    new Notes({ key: "w:ab", workspaceId: "a" }).keep(note({ me: "writer0004" }));
    await settle();
    const [key] = kv.kept.keys();
    kv.kept.set(`${key}x`, { ...note(), n: "3" }); kv.kept.set(`${key}y`, null); kv.kept.set(`${key}z`, note({ me: "no such id!" }));
    expect((await n.all()).map((x) => x.me)).toEqual(["writer0002", "writer0001"]);
  });
});
