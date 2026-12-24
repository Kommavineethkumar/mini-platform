// "Add to the note you collect in" (`notes.collect.v1`): passages from pages and PDFs, one press each, never twice, each taken out alone.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COLLECT_FOR_MS, COLLECT_KEY, readCollecting } from "../src/capture/collect";
import { citesOf } from "../src/sources/parse";
import type { Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type Ctx = ReturnType<typeof fakeCtx>["ctx"];
const VERGE = "https://www.theverge.com/laptops/best", WIRE = "https://wirecutter.com/laptops";
let ctx: Ctx;
const as = (appId: string) => { (ctx as { actor?: unknown }).actor = { kind: "app", appId }; };
const collect = (data: object) => worker["notes.collect.v1"](data as never, ctx as never);
const undo = (r: { undo?: { input: Record<string, unknown> } }) => worker["notes.collect.undo.v1"](r.undo?.input as never, ctx as never);
const note = async (text: string) => {
  const { id } = await worker["notes.create.v1"]({ text }, ctx as never);
  await ctx.cap("storage.kv", "set", { key: COLLECT_KEY, value: { id, at: Date.now() } });
  return id;
};
const textOf = async (id: string) => ((await worker["notes.get.v1"]({ id }, ctx as never)).note as Note).text;

beforeEach(() => { vi.useRealTimers(); ctx = fakeCtx().ctx; as("dev.mini.browser"); });

describe("collecting passages", () => {
  it("names the note, and nothing when there is none, it is in Trash or it was left for weeks", async () => {
    const which = () => worker["notes.collecting.v1"](undefined, ctx as never);
    expect(await which()).toEqual({});
    const id = await note("# Laptops for the team\n\nNotes");
    expect(await which()).toEqual({ note: { id, title: "Laptops for the team" } });
    await worker["notes.delete.v1"]({ id }, ctx as never);
    expect(await which()).toEqual({});
    await expect(collect({ text: "x", url: VERGE })).rejects.toThrow(/pick another/);
    const now = Date.now();
    expect(readCollecting({ id: "n_1", at: now - COLLECT_FOR_MS - 1 }, now)).toBeNull();
    for (const bad of [null, "n_1", {}, { id: "", at: 1 }, { id: "n_1", at: "x" }]) expect(readCollecting(bad, now)).toBeNull();
  });

  it("keeps passages from pages and PDFs as quotes that open again, and those from one page under one source", async () => {
    const id = await note("# Laptops");
    await collect({ text: "Battery life is 14 hours.", title: "Best laptops", url: VERGE, app: "Browser" });
    await collect({ text: "It weighs 1.2 kg.", title: "Best laptops", url: VERGE, app: "Browser" });
    await collect({ text: "Our pick for most people.", title: "The best laptops", url: WIRE, app: "Browser" });
    as("dev.mini.reader");
    await collect({ text: "Memory is soldered.", title: "Service manual", app: "Reader", path: "manuals/t14.pdf", page: 12 });
    const text = await textOf(id);
    expect(text).toBe([
      "# Laptops", "", "> Battery life is 14 hours.", "", "> It weighs 1.2 kg.", "", `> — Source: [Best laptops](${VERGE}) · via Browser`, "",
      "> Our pick for most people.", "", `> — Source: [The best laptops](${WIRE}) · via Browser`, "",
      "> Memory is soldered.", "", "> — Source: Service manual · manuals/t14.pdf, page 12 · via Reader",
    ].join("\n"));
    expect(citesOf(text).map((c) => c.place.kind)).toEqual(["page", "page", "document"]);
  });

  it("never keeps a passage twice, but keeps the same words from another place", async () => {
    const id = await note("# Laptops");
    const p = { text: "Battery life is 14 hours in our test.", title: "Best laptops", url: `${VERGE}?utm_source=x`, app: "Browser" };
    expect(await collect(p)).toMatchObject({ added: true });
    const once = await textOf(id);
    expect(await collect({ ...p, text: "Battery life  is\n14 hours in our test." })).toEqual({ id, title: "Laptops", added: false });
    expect(await collect({ ...p, text: "is 14 hours" })).toMatchObject({ added: false });
    expect(await textOf(id)).toBe(once);
    expect(await collect({ ...p, url: WIRE })).toMatchObject({ added: true });
  });

  it("takes out the last passage alone, also when the note was written on after it", async () => {
    const id = await note("# Laptops\n\nMine\n");
    await collect({ text: "One.", title: "A", url: VERGE, app: "Browser" });
    const before = await textOf(id);
    const r = await collect({ text: "Two.", title: "A", url: VERGE, app: "Browser" });
    const now = await worker["notes.get.v1"]({ id }, ctx as never);
    await worker["notes.update.v1"]({ id, text: `${(now.note as Note).text}\n\nWritten after.` }, ctx as never);
    await undo(r);
    expect(await textOf(id)).toBe(`${before}\n\nWritten after.`);
    await expect(undo(r)).rejects.toThrow(/changed since/);
    const three = await collect({ text: "Three.", title: "A", url: VERGE, app: "Browser" });
    await worker["notes.update.v1"]({ id, text: `Rewritten. ${await textOf(id)}` }, ctx as never);
    await expect(undo(three)).rejects.toThrow(/nothing was taken out/);
  });

  it("adds nothing when the menu named another note, for an agent, or with nothing chosen", async () => {
    const id = await note("# Laptops");
    await expect(collect({ text: "x", url: VERGE, note: "n_other" })).rejects.toThrow(/pick another/);
    await expect(collect({ text: "  ", url: VERGE })).rejects.toThrow(/nothing to add/);
    (ctx as { actor?: unknown }).actor = { kind: "agent", appId: "dev.mini.agent" };
    await expect(collect({ text: "x", url: VERGE })).rejects.toThrow(/notes\.append\.v1/);
    expect(await textOf(id)).toBe("# Laptops");
  });
});
