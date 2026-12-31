// @vitest-environment happy-dom
// An edit in Files is kept at each pause in the typing, so a reload or a crash does not take it, also when Mini was away then.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ kv: new Map<string, unknown>(), up: true, full: false, sets: 0 }));
vi.mock("@mini/sdk", () => {
  const net = <T,>(work: () => T) => async () => { if (!host.up) throw Object.assign(new Error("away"), { code: "network_error" }); return work(); };
  return { mini: {
    context: { workspace: "one" }, on: () => () => {}, onResync: () => () => {},
    kv: {
      get: (key: string) => net(() => host.kv.get(key))(),
      set: (key: string, value: unknown) => net(() => { host.sets++; if (host.full) throw Object.assign(new Error("database or disk is full"), { code: "internal" }); host.kv.set(key, value); })(),
      delete: (key: string) => net(() => { host.kv.delete(key); })(),
    },
  } };
});
import { draftKey, KEEP_AFTER_MS, useDraftKeep, type KeptDraft } from "../src/draftKeep";

let root: HTMLElement;
function Edit({ text, dirty = true, path = "a.txt" }: { text: string; dirty?: boolean; path?: string }) {
  const { unkept } = useDraftKeep(dirty, text, () => (dirty ? { path, text, base: "old", workspace: "one" } : null));
  return <p>{unkept ? "not kept" : ""}</p>;
}
const draw = (props: { text: string; dirty?: boolean; path?: string }) => act(() => render(<Edit {...props} />, root));
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const kept = (path = "a.txt") => (host.kv.get(draftKey(path)) as KeptDraft | undefined)?.text;
beforeEach(() => { vi.useFakeTimers(); host.kv.clear(); host.up = true; host.full = false; host.sets = 0; root = document.createElement("div"); });
afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); });

it("keeps the edit once the typing rests, not at every letter, and lets it go once it is saved", async () => {
  for (const text of ["a", "ab", "abc"]) { draw({ text }); await pass(100); }
  expect(kept()).toBeUndefined();
  await pass(KEEP_AFTER_MS);
  expect(kept()).toBe("abc");
  expect(host.sets).toBe(1);
  draw({ text: "abc", dirty: false });
  await pass(0);
  expect(kept()).toBeUndefined();
});

it("keeps the newest text once Mini can be reached again", async () => {
  host.up = false;
  draw({ text: "on a train" });
  await pass(5_000);
  draw({ text: "on a train, still" });
  await pass(20_000);
  host.up = true;
  await pass(30_000);
  expect(kept()).toBe("on a train, still");
});

it("moves with the file when it is renamed", async () => {
  draw({ text: "x" });
  await pass(KEEP_AFTER_MS);
  draw({ text: "xy", path: "b.txt" });
  await pass(KEEP_AFTER_MS);
  expect([kept(), kept("b.txt")]).toEqual([undefined, "xy"]);
});

it("lets the kept copy go when the edit ends right after a rename, which had taken that copy along", async () => {
  draw({ text: "x" });
  await pass(KEEP_AFTER_MS);
  host.kv.set(draftKey("b.txt"), { ...(host.kv.get(draftKey("a.txt")) as KeptDraft), path: "b.txt" }); // what files.rename.v1 does with it
  host.kv.delete(draftKey("a.txt"));
  draw({ text: "x", path: "b.txt" });
  await pass(KEEP_AFTER_MS / 2);
  draw({ text: "x", path: "b.txt", dirty: false });
  await pass(0);
  expect([kept(), kept("b.txt")]).toEqual([undefined, undefined]);
});

it("says so while the edit can't be kept, and keeps it as soon as it can, also when nothing more is typed", async () => {
  host.full = true;
  draw({ text: "x" });
  await pass(KEEP_AFTER_MS);
  expect([kept(), root.textContent]).toEqual([undefined, "not kept"]);
  host.full = false;
  await pass(60_000);
  expect([kept(), root.textContent]).toEqual(["x", ""]);
  host.full = true;
  draw({ text: "xy" });
  await pass(KEEP_AFTER_MS);
  expect(root.textContent).toBe("not kept");
  draw({ text: "xy", dirty: false });
  await pass(0);
  expect(root.textContent).toBe("");
  const { sets } = host;
  await pass(120_000);
  expect(host.sets).toBe(sets);
});
