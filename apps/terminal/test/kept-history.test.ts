// The history on disk (the setting "Keep command history"): two Terminals on screen, a read that failed, a line that was taken out.
import { expect, it } from "vitest";
import { CommandHistory } from "../src/history";
import { KeptHistory } from "../src/keptHistory";

function storage(lines?: string[]) {
  const kv = { lines: lines as unknown, down: false, sets: 0,
    get: async () => { if (kv.down) throw new Error("offline"); return structuredClone(kv.lines); },
    set: async (_k: string, v: unknown) => { kv.sets++; kv.lines = structuredClone(v); }, delete: async () => { kv.lines = undefined; } };
  return kv;
}
const view = (kv: ReturnType<typeof storage>, keeps = { on: true }) => { const h = new CommandHistory(); return { h, store: new KeptHistory(kv, h, () => keeps.on), keeps }; };

it("two Terminals keep the commands of both", async () => {
  const kv = storage(["old"]), a = view(kv), b = view(kv);
  await a.store.read(); await b.store.read();
  a.h.add("from a"); await a.store.save();
  b.h.add("from b"); await b.store.save();
  a.h.add("again a"); await a.store.save();
  expect(kv.lines).toEqual(["old", "from a", "from b", "again a"]);
});

it("a history that could not be read at the start is not written over", async () => {
  const kv = storage(["old one", "old two"]), a = view(kv);
  kv.down = true;
  await a.store.read(); a.h.add("new"); await a.store.save();
  expect([kv.sets, kv.lines]).toEqual([0, ["old one", "old two"]]);
  kv.down = false;
  a.h.add("newer"); await a.store.save();
  expect(kv.lines).toEqual(["old one", "old two", "new", "newer"]);
});

it("a line that was taken out does not come back from storage, unless it is run again", async () => {
  const kv = storage(["keep", "rm secret"]), a = view(kv);
  await a.store.read();
  a.h.remove("rm secret"); await a.store.save();
  expect(kv.lines).toEqual(["keep"]);
  a.h.add("rm secret"); await a.store.save();
  expect(kv.lines).toEqual(["keep", "rm secret"]);
});

it("a line taken out in one Terminal goes from the other too", async () => {
  const kv = storage(["keep", "rm secret"]), a = view(kv), b = view(kv);
  await a.store.read(); await b.store.read();
  a.h.remove("rm secret"); await a.store.save();
  b.h.add("ls"); await b.store.save();
  expect([kv.lines, b.h.list()]).toEqual([["keep", "ls"], ["ls", "keep"]]);
});

it("a write that was refused is made again with the next, and turning the setting off and on keeps what is on screen", async () => {
  const kv = storage(["old"]), a = view(kv), set = kv.set;
  await a.store.read(); a.h.add("one");
  kv.set = async () => { throw new Error("no room"); };
  await a.store.save();
  kv.set = set;
  a.h.add("two"); await a.store.save();
  expect(kv.lines).toEqual(["old", "one", "two"]);
  a.keeps.on = false; a.store.drop(); a.keeps.on = true; await a.store.save();
  expect(kv.lines).toEqual(["old", "one", "two"]);
});

it("closing writes at once, and nothing is written once the person keeps no history", async () => {
  const kv = storage(["old"]), a = view(kv);
  await a.store.read();
  a.h.add("last");
  void a.store.save(true); // the page is going: no time to read first
  expect(kv.lines).toEqual(["old", "last"]);
  const saving = a.store.save();
  a.keeps.on = false; a.store.drop();
  await saving;
  expect(kv.lines).toBeUndefined();
});
