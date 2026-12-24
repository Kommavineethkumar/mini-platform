// `editor.saved`: what the Editor tells Terminal's "Run again when you save", and that Terminal reads it.
import { beforeEach, expect, it, vi } from "vitest";
import type { ProvideOptions } from "@mini/sdk/link";

const f = vi.hoisted(() => ({ id: "", o: null as unknown, told: [] as unknown[], write: vi.fn(async (_p: string, _t: string) => {}) }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: { write: f.write }, on: () => () => {},
  link: { provide: (id: string, o: unknown) => { f.id = id; f.o = o; return { publish: (s: unknown) => { f.told.push(s); }, signal: () => {}, close: () => {} }; } },
} }));
const { provideSaved } = await import("../src/saved");
const { fsx } = await import("../src/files");
const { parseSaved } = await import("../../terminal/src/repeatSaves");
const TERMINAL = { appId: "dev.mini.terminal", version: "1.0.0" };
const o = () => f.o as ProvideOptions;
const soon = () => new Promise((r) => setTimeout(r, 5));
beforeEach(() => { f.told = []; });

it("tells Terminal, and only Terminal, that a file was saved, and only while it listens", async () => {
  const off = provideSaved();
  expect(f.id).toBe("editor.saved");
  expect(o().onOpen?.({ appId: "com.other.app", version: "1.0.0" })).toBe(false);
  await fsx.write("src/a.ts", "text"); await soon();
  expect(f.told).toEqual([]);
  expect(o().onOpen?.(TERMINAL)).toBe(true); await soon();
  const base = parseSaved(f.told[0]);
  expect(f.told).toHaveLength(1); // where the count stands
  await fsx.write("src/cart.ts", "secret words");
  expect(f.told[1]).toEqual({ count: (base?.count ?? 0) + 1, at: expect.any(Number), path: "src/cart.ts" });
  expect(parseSaved(f.told[1])).toMatchObject({ count: (base?.count ?? 0) + 1 });
  await fsx.write(".env.local", "KEY=1");
  expect(f.told[2]).toEqual({ count: (base?.count ?? 0) + 2, at: expect.any(Number) });
  f.write.mockRejectedValueOnce(new Error("disk full"));
  await expect(fsx.write("src/cart.ts", "x")).rejects.toThrow("disk full");
  o().onClose?.(TERMINAL);
  await fsx.write("src/cart.ts", "x");
  expect(f.told).toHaveLength(3);
  off();
});
