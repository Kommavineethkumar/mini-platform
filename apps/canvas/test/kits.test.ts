import { describe, expect, it } from "vitest";
import { cardSvg, type BoardKit, drawMade, type MadeObject } from "@mini/boardkit";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { cardMarkup, cardOf, readCard, slideOf, slideTo } from "../src/cards";
import { kitInUse, MAX_KITS } from "../src/kits";
import { isDescription, type OutsideEntry } from "../src/liveboard";
import { layCards, validPicture } from "../src/liveboardCards";
import { planDraw } from "../src/outside";
import worker from "../src/worker";

const KETTLE: MadeObject = { name: "kettle", for: "water heated in batches", face: "sky", shapes: [["box", 58, 34, 66, 50, "tom", 14], ["box", 68, 44, 14, 32, "cream", 4]], moves: { as: "fill", shape: 2, about: "how full it is, in %" } };
const KIT: BoardKit = { v: 1, id: "tea-room", name: "Tea room", colors: { sky: "#b0f0ff" }, words: { part: "Station" }, objects: [KETTLE], scenes: [{ name: "Open a shop", use: "a new place is opened", board: { goal: "It is open", picture: { parts: [{ id: "k", kind: "part", title: "Kettle", object: { is: "kettle", value: 20 } }] } } }] };

/** A device's `storage.kv`, as the worker reaches it. */
function device() {
  const kv = new Map<string, unknown>();
  const ctx = { actor: { kind: "user" }, settings: {}, async cap(_c: string, op: string, a: { key: string; prefix: string; value: unknown }) {
    if (op === "get") return { value: kv.has(a.key) ? structuredClone(kv.get(a.key)) : null };
    if (op === "set") { kv.set(a.key, structuredClone(a.value)); return {}; }
    if (op === "delete") return { deleted: kv.delete(a.key) };
    if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(a.prefix)) };
    throw new Error(`unexpected ${op}`);
  } } as unknown as WorkerCtx;
  const act = async (name: "save" | "list" | "use" | "remove", input?: unknown): Promise<Record<string, unknown>> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Record<string, unknown>>>)[`canvas.kit.${name}.v1`](input, ctx);
  return { kv, act, inUse: () => kitInUse({ get: async (k) => kv.get(k) }) };
}

describe("the kits on a device", () => {
  it("are kept, chosen, listed and removed", async () => {
    const d = device();
    expect(await d.act("list")).toEqual({ kits: [], using: null });
    expect(await d.act("save", { kit: KIT })).toEqual({ saved: true, id: "tea-room" });
    expect(await d.act("list")).toEqual({ kits: [KIT], using: null }); expect(await d.inUse()).toBeUndefined();
    expect(await d.act("use", { id: "tea-room" })).toEqual({ using: "tea-room" }); expect(await d.inUse()).toEqual(KIT);
    expect(await d.act("save", { kit: { ...KIT, id: "two", name: "Another" }, use: true })).toMatchObject({ saved: true });
    expect(await d.act("list")).toMatchObject({ kits: [{ id: "two" }, { id: "tea-room" }], using: "two" });
    expect(await d.act("list", { inUse: true })).toMatchObject({ kits: [{ id: "two" }], using: "two" });
    expect(await d.act("use", {})).toEqual({ using: null }); expect(await d.inUse()).toBeUndefined();
    await d.act("use", { id: "two" });
    expect(await d.act("remove", { id: "two" })).toEqual({ removed: true }); expect(await d.act("remove", { id: "two" })).toEqual({ removed: false });
    expect(await d.act("list")).toMatchObject({ kits: [{ id: "tea-room" }], using: null });
  });
  it("are answered in words when they cannot be kept, and one that was damaged is as if it were not there", async () => {
    const d = device();
    expect(await d.act("save", { kit: { ...KIT, colors: { sky: "#000000" } } })).toEqual({ saved: false, problems: [expect.stringContaining("too dark")] });
    expect(d.kv.size).toBe(0);
    await expect(d.act("use", { id: "nope" })).rejects.toMatchObject({ code: "not_found" }); await expect(d.act("remove", {})).rejects.toMatchObject({ code: "invalid_input" });
    await d.act("save", { kit: KIT, use: true }); d.kv.set("kits/v1/k/tea-room", { v: 2 });
    expect(await d.inUse()).toBeUndefined(); expect(await d.act("list")).toEqual({ kits: [], using: null, broken: [{ id: "tea-room" }] });
    for (let i = 1; i < MAX_KITS; i++) await d.act("save", { kit: { ...KIT, id: `k${i}` } });
    expect(await d.act("save", { kit: { ...KIT, id: "more" } })).toMatchObject({ saved: false }); expect(await d.act("save", { kit: { ...KIT, id: "k1" } })).toMatchObject({ saved: true });
  });
  it("still work when a later Mini brings a ready object of the same name, and one that can't be read can be taken away", async () => {
    const d = device(), old = { ...KIT, objects: [{ ...KETTLE, name: "store" }], scenes: undefined };
    d.kv.set("kits/v1/k/tea-room", old); d.kv.set("kits/v1/k/later", { v: 2, name: "From\nlater" }); await d.act("use", { id: "tea-room" });
    expect(await d.inUse()).toMatchObject({ objects: [{ name: "store" }] });
    expect(await d.act("list")).toMatchObject({ kits: [{ id: "tea-room" }], broken: [{ id: "later", name: "From later" }] });
    expect(await d.act("save", { kit: old })).toMatchObject({ saved: false, problems: [expect.stringContaining("a ready object")] });
    expect(await d.act("remove", { id: "later" })).toEqual({ removed: true }); expect(await d.act("list")).not.toHaveProperty("broken");
    const plan = planDraw({ title: "Tea", picture: { goal: "g", picture: { parts: [{ id: "k", kind: "part", title: "K", object: { is: "store", value: 3 } }] } } }, undefined, undefined, { ...by, kit: (await d.inUse()) as BoardKit }) as { entry: OutsideEntry };
    expect(validPicture(plan.entry.board)).toBeNull(); expect(isDescription(plan.entry.board)).toBe(true);
  });
  it("are in the manifest", () => { expect(checkManifest(manifest)).toEqual([]); expect(manifest.actions.filter((a) => a.id.startsWith("canvas.kit.")).map((a) => a.handler)).toEqual(Array(4).fill("worker")); });
  it("refuses untrusted callers on remove and rejects malformed kit ids on use", async () => {
    const d = device();
    await d.act("save", { kit: KIT });
    await expect(d.act("use", { id: "../bad/id" })).rejects.toMatchObject({ code: "invalid_input" });
    const untrustedCtx = {
      actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" },
      settings: {},
      cap: async () => ({}),
    } as unknown as WorkerCtx;
    await expect(
      (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<unknown>>)["canvas.kit.remove.v1"]({ id: "tea-room" }, untrustedCtx),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

const by = { who: { key: "outside:a", name: "Codex" }, task: "x.1", now: 1 };
const measure = (t: string, s: number): number => t.length * s * 0.5;
describe("a board drawn with a kit", () => {
  const plan = planDraw({ title: "Tea", picture: { scene: "Open a shop", goal: "Open by May" } }, undefined, undefined, { ...by, kit: KIT }) as { entry: OutsideEntry };
  it("starts from its scene, and keeps its look and the objects it shows", () => {
    expect(plan).toMatchObject({ scene: expect.stringContaining('- k: title "Kettle"') });
    expect(plan.entry.board).toMatchObject({ goal: "Open by May", objects: [KETTLE], kit: { id: "tea-room", colors: KIT.colors, words: KIT.words } });
    expect(validPicture(plan.entry.board)).toBeNull();
    expect(planDraw({}, undefined, undefined, { ...by, kit: KIT })).toMatchObject({ guide: expect.stringContaining("- kettle: ") });
    expect(planDraw({ picture: { scene: "Nope" } }, undefined, undefined, { ...by, kit: KIT })).toMatchObject({ problems: [expect.stringContaining("Open a shop")] });
  });
  it("is drawn from the cards alone, on the board and in an exported picture", () => {
    const { items } = layCards({ picture: plan.entry.board, steps: [], thoughts: [], mood: "work", measure }), card = items.find((i) => i.key === "k:k")?.card;
    expect(card).toMatchObject({ art: KETTLE, color: "#b0f0ff", tag: "Station" });
    const kept = readCard(JSON.parse(JSON.stringify(card)));
    expect(kept).toBeDefined(); if (!kept) return;
    expect(cardSvg(kept, { w: 200 }, measure, { font: "s" }).svg).toContain(drawMade(KETTLE, 20));
    expect(cardMarkup(kept, { w: 200, h: 200 }, { palette: { font: "s" } as never, text: { width: measure } as never, uid: (p) => p })).toContain(drawMade(KETTLE, 20));
    expect(slideOf(kept)).toEqual({ key: "value", now: 20, min: 0, max: 100, step: 1 }); expect(slideTo(kept, 50)).toEqual({ object: { value: 50 } });
  });
  it("is refused where a teammate's app wrote something that cannot be drawn", () => {
    const card = { as: "part", id: "k", kind: "part", title: "K", object: { is: "kettle" } };
    expect(readCard({ ...card, art: KETTLE, color: "#b0f0ff" })).toBeDefined();
    for (const bad of [{ color: 'red" onload="x' }, { color: 4 }, { art: { ...KETTLE, shapes: [["box", 0, 0, 5000, 5, "tom"], ["word", 9, 9, 12, "ink", "<script>"]] } }, { art: "x" }]) expect(readCard({ ...card, ...bad })).toBeUndefined();
    expect(cardOf({ kind: "rect", x: 0, y: 0, w: 9, h: 9, card: { ...card, art: {} } } as never)).toBeUndefined();
    expect(validPicture({ ...plan.entry.board, objects: [{}] })).toContain("made object"); expect(validPicture({ ...plan.entry.board, kit: { colors: { sky: "red" } } })).toContain("kit");
  });
});
