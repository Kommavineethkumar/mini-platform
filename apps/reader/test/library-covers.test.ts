// @vitest-environment happy-dom
// The library's pictures of first pages (library/covers.ts): never of a PDF that asks for a password.
import { expect, it, vi } from "vitest";
import { coverKey, Covers } from "../src/library/covers";
import type { Kv } from "../src/library/store";

it("draws no cover from a PDF that was opened with a password, and lets go of one that was kept", async () => {
  const PNG = "data:image/jpeg;base64,AAAA", m = new Map<string, unknown>([[coverKey("w", "pay.pdf"), { v: 1, src: PNG, tall: 1.4, at: 1 }]]);
  const kv = { get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => { m.set(k, v); }, delete: async (k: string) => { m.delete(k); } } as unknown as Kv;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect: () => {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(PNG);
  const doc = { getPage: vi.fn(async () => ({ getViewport: () => ({ width: 100, height: 140 }), render: () => ({ promise: Promise.resolve() }) })) };
  const covers = new Covers(kv, "w", {} as never);
  await covers.fromOpen("pay.pdf", doc as never, true);
  expect(doc.getPage).not.toHaveBeenCalled();
  expect(covers.at("pay.pdf")).toBeNull();
  expect([...m.keys()]).toEqual([]);
  await covers.fromOpen("open.pdf", doc as never, false);
  expect(covers.at("open.pdf")?.src).toBe(PNG);
  expect([...m.keys()]).toEqual([coverKey("w", "open.pdf")]);
});
