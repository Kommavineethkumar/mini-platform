import { expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";
import { makeFs } from "../src/caps";

const DIR = "/granted/src";

function setup(answer: () => Promise<unknown> = async () => ({ watchId: "fsw_1" })) {
  const subs = new Set<(e: MiniEvent) => void>();
  const cap = vi.fn(async (_c: string, op: string) => (op === "watch" ? answer() : { ok: true }));
  const fs = makeFs({ cap } as never, (_t, cb) => { subs.add(cb); return () => { subs.delete(cb); }; });
  const emit = (watchId: string, changes: unknown[]) => { for (const cb of subs) cb({ type: "fs.changed", at: 0, watchId, changes }); };
  return { fs, cap, subs, emit };
}

it("delivers changes of its own watch only, and ends it with unwatch", async () => {
  const { fs, cap, subs, emit } = setup();
  const seen: unknown[] = [];
  const stop = await fs.watch(DIR, (c) => seen.push(c));
  expect(cap).toHaveBeenCalledWith("host.fs", "watch", { path: DIR });
  emit("fsw_2", [{ name: "other", kind: "created" }]);
  emit("fsw_1", [{ name: "a.ts", kind: "modified" }, { kind: "bogus" }]);
  expect(seen).toEqual([[{ name: "a.ts", kind: "modified" }]]);
  stop(); stop();
  expect(subs.size).toBe(0);
  expect(cap.mock.calls.filter((c) => c[1] === "unwatch")).toEqual([["host.fs", "unwatch", { watchId: "fsw_1" }]]);
});

it("keeps what the host reports before its answer arrives", async () => {
  let reply!: (v: unknown) => void;
  const { fs, emit } = setup(() => new Promise((r) => { reply = r; }));
  const seen: unknown[] = [];
  const pending = fs.watch("x", (c) => seen.push(c));
  emit("fsw_1", [{ name: "early", kind: "created" }]);
  reply({ watchId: "fsw_1" });
  await pending;
  expect(seen).toEqual([[{ name: "early", kind: "created" }]]);
});

it("stops listening when the host refuses the watch", async () => {
  const { fs, subs } = setup(async () => { throw new Error("nothing to watch at that path"); });
  await expect(fs.watch("missing", () => {})).rejects.toThrow("nothing to watch");
  expect(subs.size).toBe(0);
});

it("asks for a whole folder tree and says when changes could not be listed", async () => {
  const { fs, cap, emit } = setup(async () => ({ watchId: "fsw_1", recursive: true, overflow: "depth" }));
  const seen: unknown[] = [];
  const over: string[] = [];
  const stop = await fs.watch(DIR, (c) => seen.push(c), { recursive: true, ignore: ["dist"], maxEntries: 500, onOverflow: (r) => over.push(r) });
  expect(cap).toHaveBeenCalledWith("host.fs", "watch", { path: DIR, recursive: true, ignore: ["dist"], maxEntries: 500 });
  expect(over).toEqual(["depth"]);
  emit("fsw_1", [{ name: "src/app/a.ts", kind: "created" }]);
  emit("fsw_1", [{ kind: "overflow", reason: "entries" }]);
  emit("fsw_1", [{ kind: "overflow", reason: "made up" }]);
  emit("fsw_2", [{ kind: "overflow", reason: "changes" }]);
  expect(seen).toEqual([[{ name: "src/app/a.ts", kind: "created" }]]);
  expect(over).toEqual(["depth", "entries"]);
  stop();
});

it("says when the app's folder allowance ran out, at the start and later", async () => {
  const { fs, emit } = setup(async () => ({ watchId: "fsw_1", recursive: true, overflow: "folders" }));
  const over: string[] = [];
  const stop = await fs.watch(DIR, () => {}, { recursive: true, onOverflow: (r) => over.push(r) });
  emit("fsw_1", [{ kind: "overflow", reason: "recovered" }]);
  emit("fsw_1", [{ kind: "overflow", reason: "folders" }]);
  expect(over).toEqual(["folders", "recovered", "folders"]);
  stop();
});

it("sends no tree options for a plain watch", async () => {
  const { fs, cap } = setup();
  await fs.watch(DIR, () => {}, { ignore: ["dist"], maxDepth: 2 });
  expect(cap).toHaveBeenCalledWith("host.fs", "watch", { path: DIR });
});
