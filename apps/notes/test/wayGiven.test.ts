// A note another app makes at once (`create.note`) keeps the way back it came with, beside the note, and only when an app sent it.
import { readFileSync } from "node:fs";
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import { waysOf } from "../src/wayBack";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const BACK = { view: "main", params: { ref: "f_0123456789abcdef" } };
const FILES = { kind: "app", appId: "dev.mini.files" };
const make = async (actor: unknown, back: unknown, task?: string) => {
  const f = fakeCtx();
  Object.assign(f.ctx, { actor: actor as WorkerCtx["actor"], ...(task ? { task } : {}) });
  const { id, note } = await worker["notes.create.v1"]({ text: "Price list.pdf", back }, f.ctx);
  return { note, way: f.store.get(`way:${id}`) };
};

describe("create.note with a way back", () => {
  it("is passed on by the manifest, and read back as From Files", async () => {
    const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { intents: { intent: string; map?: Record<string, string> }[] };
    expect(m.intents.find((x) => x.intent === "create.note")?.map?.back).toBe("$.back");
    const { note, way } = await make(FILES, BACK);
    expect(waysOf(way)).toEqual([{ app: "dev.mini.files", name: "Files", title: "Price list.pdf", ...BACK }]);
    expect(JSON.stringify(note)).not.toContain("f_0123456789abcdef");
  });
  it("keeps nothing for a person, an agent, an app in an agent's run, or a way back that is not one", async () => {
    expect((await make({ kind: "user" }, BACK)).way).toBeUndefined();
    expect((await make({ kind: "agent", appId: "dev.mini.agent" }, BACK)).way).toBeUndefined();
    expect((await make(FILES, BACK, "t1")).way).toBeUndefined();
    for (const bad of [undefined, null, "main", { view: "main" }, { view: "main", params: [1] }, { view: "main", params: { x: "y".repeat(5000) } }]) expect((await make(FILES, bad)).way).toBeUndefined();
  });
});
