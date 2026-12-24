// Going on where the person stopped: what is kept, for how long, and that a text goes as soon as it is not needed.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { Kept, KEPT_DAYS, KEPT_MAX, KEPT_MS, READ_LIST_KEY, READ_TEXT_PREFIX, readId, readPlaces } from "../src/core/readKept";
import type { ToRead } from "../src/core/readAloud";

function store(fail = false) {
  const data = new Map<string, unknown>();
  const sets: string[] = [];
  return {
    data, sets,
    get: async (k: string) => { if (fail) throw new Error("no store"); return structuredClone(data.get(k)) as never; },
    set: async (k: string, v: unknown) => { if (fail) throw new Error("no store"); sets.push(k); data.set(k, structuredClone(v)); },
    delete: async (k: string) => { data.delete(k); },
  };
}
const text = (n: number): ToRead => ({ title: `Note ${n}`, text: `Text ${n}. More.`, from: "dev.mini.notes", back: { view: "main", params: { noteId: `n${n}` } } });

describe("kept places", () => {
  it("keeps the place and the text once, and opens it as it came", async () => {
    let now = 1000;
    const kv = store(), k = new Kept(kv, () => now);
    await k.keep(text(1), "Note 1", 0, 3);
    now = 2000;
    await k.keep(text(1), "Note 1", 2, 3);
    const [p] = await k.list();
    expect(p).toEqual({ id: readId(text(1)), title: "Note 1", from: "dev.mini.notes", at: 2, of: 3, when: 2000, back: { view: "main", params: { noteId: "n1" } } });
    expect(kv.sets.filter((x) => x.startsWith(READ_TEXT_PREFIX))).toHaveLength(1);
    expect(p && await k.open(p)).toEqual(text(1));
  });
  it("drops the text with the place when it is finished or removed, and leaves no key behind", async () => {
    const kv = store(), k = new Kept(kv, () => 1);
    await k.keep(text(1), "Note 1", 0, 3);
    await k.drop(readId(text(1)));
    expect([...kv.data.keys()]).toEqual([]);
  });
  it("keeps the last five and deletes the text of the one that fell off", async () => {
    let now = 0;
    const kv = store(), k = new Kept(kv, () => ++now);
    for (let i = 1; i <= KEPT_MAX + 2; i++) await k.keep(text(i), `Note ${i}`, 0, 2);
    expect((await k.list()).map((p) => p.title)).toEqual(["Note 7", "Note 6", "Note 5", "Note 4", "Note 3"]);
    expect([...kv.data.keys()].filter((x) => x.startsWith(READ_TEXT_PREFIX))).toHaveLength(KEPT_MAX);
  });
  it("lets go of everything after three days, as the manifest says too", async () => {
    let now = 0;
    const kv = store(), k = new Kept(kv, () => now);
    await k.keep(text(1), "Note 1", 0, 2);
    now = KEPT_MS;
    expect(await k.list()).toEqual([]);
    expect([...kv.data.keys()]).toEqual([]);
    expect(manifest.retention).toContainEqual({ prefix: "voice.read.", class: "transcripts", days: KEPT_DAYS });
    expect([READ_LIST_KEY, READ_TEXT_PREFIX].every((x) => x.startsWith("voice.read."))).toBe(true);
  });
  it("reads whatever is stored without trusting it, and works without a store", async () => {
    const good = { id: "abcd12", title: "T", from: "x", at: 1, of: 2, when: 5 };
    expect(readPlaces([good, good, null, 3, { ...good, id: "../x" }, { ...good, id: "zzzz1", at: 2 }, { ...good, id: "zzzz2", title: "" }, { ...good, id: "zzzz3", when: "now" }], 6)).toEqual([good]);
    for (const raw of [null, {}, "x", undefined]) expect(readPlaces(raw, 0)).toEqual([]);
    const k = new Kept(store(true), () => 1);
    await k.keep(text(1), "Note 1", 0, 2);
    expect(await k.list()).toEqual([]);
    expect(await k.open(good)).toBeNull();
  });
});
