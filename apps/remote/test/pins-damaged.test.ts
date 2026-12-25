// The actions a person pinned: what cannot be read of them stays, from the worker and from the view.
import { beforeEach, describe, expect, it } from "vitest";
import { PINS_KEY, pinsOver, togglePin } from "../src/model";
import { miniStore, type MiniKv } from "../src/ui/state";
import worker from "../src/worker";

const NOTES = "dev.mini.notes", TERM = "dev.mini.terminal", odd = { v: 2, order: ["terminal.start.v1"] }, NOT_READ = "could not be read. Nothing was changed";
let kept: Map<string, unknown>, down: boolean;
const get = async (key: string) => { if (down) throw new Error("storage is busy"); return kept.get(key); };
const pin = (appId: string, actionId: string) => worker["remote.pin.v1"]({ appId, actionId }, {
  actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => { throw new Error("unexpected"); },
  cap: async (_cap: string, op: string, a: { key: string; value?: unknown }) => { if (op === "get") return { value: await get(a.key) }; kept.set(a.key, a.value); return {}; },
} as never);
const view = () => miniStore({ kv: { get, set: async (k: string, v: unknown) => { kept.set(k, v); } } } as unknown as MiniKv);
beforeEach(() => { kept = new Map(); down = false; });

describe("pinned actions", () => {
  it("pins of another app that cannot be read stay when an agent pins one", async () => {
    kept.set(PINS_KEY, { [TERM]: odd });
    await pin(NOTES, "notes.sync.v1");
    expect(kept.get(PINS_KEY)).toEqual({ [NOTES]: ["notes.sync.v1"], [TERM]: odd });
  });
  it("a read that failed does not cost the pins that are there", async () => {
    kept.set(PINS_KEY, { [TERM]: ["terminal.start.v1"] }); down = true;
    await expect(pin(NOTES, "notes.sync.v1")).rejects.toThrow();
    await expect(view().changePins?.((p) => togglePin(p, NOTES, "notes.sync.v1"))).rejects.toThrow();
    expect(kept.get(PINS_KEY)).toEqual({ [TERM]: ["terminal.start.v1"] });
  });
  it("pins that are no list at all, or of the very app, are not written over", async () => {
    kept.set(PINS_KEY, [odd]);
    await expect(pin(NOTES, "notes.sync.v1")).rejects.toThrow(NOT_READ);
    expect(kept.get(PINS_KEY)).toEqual([odd]);
    expect(() => pinsOver({ [TERM]: odd }, { [TERM]: ["terminal.start.v1"] })).toThrow(NOT_READ);
    expect(pinsOver(undefined, { [TERM]: ["a.v1"] })).toEqual({ [TERM]: ["a.v1"] });
  });
  it("a pin made in the view goes on top of what is stored now", async () => {
    kept.set(PINS_KEY, { [TERM]: odd, [NOTES]: ["notes.create.v1"] });
    expect(await view().changePins?.((p) => togglePin(p, NOTES, "notes.sync.v1"))).toEqual({ [NOTES]: ["notes.create.v1", "notes.sync.v1"] });
    expect(kept.get(PINS_KEY)).toEqual({ [NOTES]: ["notes.create.v1", "notes.sync.v1"], [TERM]: odd });
    const both = view();
    await Promise.all(["notes.a.v1", "notes.b.v1"].map((id) => both.changePins?.((p) => togglePin(p, NOTES, id))));
    expect(kept.get(PINS_KEY)).toMatchObject({ [NOTES]: ["notes.create.v1", "notes.sync.v1", "notes.a.v1", "notes.b.v1"] });
  });
});
