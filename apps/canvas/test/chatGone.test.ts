import { describe, expect, it } from "vitest";
import type { Kv } from "@mini/sdk";
import { goneKey, sweepGone } from "../src/chatGone";

const A = "canvas.session.abc-123", B = "canvas.session.def-456";

function fake(initial: string[]) {
  const keys = new Set(initial);
  const kv = {
    list: async (prefix: string) => [...keys].filter((k) => k.startsWith(prefix)),
    delete: async (k: string) => { keys.delete(k); },
  } as unknown as Kv;
  return { keys, kv };
}

describe("a deleted chat's board that was still open", () => {
  it("is emptied when Canvas next shows another board, with its books and moments", async () => {
    const other = "collab/v1/p/canvas/e/s:1";
    const { keys, kv } = fake([goneKey(A), `collab/v1/p/${A}/e/s:1`, `collab/v1/p/${A}/meta`, "collab/v1/p/canvas-liveboard.abc-123/e/run", "collab/v1/p/canvas.past.chat.abc-123/e/m1", other]);
    await sweepGone(kv, "ws", null);
    expect([...keys]).toEqual([other]);
  });

  it("waits while that board is on screen, and leaves boards whose chat is there", async () => {
    const kept = [goneKey(A), `collab/v1/p/${A}/e/s:1`, `collab/v1/p/${B}/e/s:1`];
    const { keys, kv } = fake(kept);
    await sweepGone(kv, "ws", A);
    expect([...keys]).toEqual(kept);
  });

  it("keeps the note when a delete fails, so the next opening tries again", async () => {
    const { keys, kv } = fake([goneKey(A), `collab/v1/p/${A}/e/s:1`]);
    const broken = { ...kv, delete: async () => { throw new Error("busy"); } } as unknown as Kv;
    await expect(sweepGone(broken, "ws", null)).rejects.toThrow("busy");
    expect(keys.has(goneKey(A))).toBe(true);
  });

  it("ignores a note that names no chat's board", async () => {
    const kept = [goneKey("canvas"), "collab/v1/p/canvas/e/s:1"];
    const { keys, kv } = fake(kept);
    await sweepGone(kv, "ws", null);
    expect([...keys]).toContain("collab/v1/p/canvas/e/s:1");
  });
});
