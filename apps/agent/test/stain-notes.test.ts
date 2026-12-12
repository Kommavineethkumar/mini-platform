// Stain (round seventy-eight): the values the Agent wrote into Notes from web pages, read by Mini's own window so Notes can
// mark them in an open note. Only the person may read it, only this workspace's values gone into Notes, only the value and
// its site, nothing while the lab is off, and it writes nothing.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import worker from "../src/worker";
import { STAIN_CARRY_KEY, type CarriedStain } from "../src/core/stain-carry";
import { STAIN_NOTES_ACTION, notesCarried } from "../src/core/stain-notes";

const SITE = "harbourferries.example";
const NOW = Date.now();
const entry = (value: string, over: Partial<CarriedStain> = {}): CarriedStain => ({ value, origin: SITE, via: "Notes", workspace: "local:ws_1", at: NOW - 60_000, ...over });

function fakeCtx(stored: unknown, over: { actor?: unknown; settings?: Record<string, unknown>; workspace?: string } = {}) {
  const calls: { cap: string; op: string; args: { key?: string } }[] = [];
  const ctx = {
    actor: "actor" in over ? over.actor : { kind: "user" },
    context: { workspace: over.workspace ?? "local:ws_1" },
    settings: over.settings ?? { labsStain: true },
    log() {},
    async invoke() { throw new Error("no calls"); },
    async cap(cap: string, op: string, args: { key?: string } = {}) {
      calls.push({ cap, op, args });
      if (cap === "storage.kv" && op === "get") return { value: args.key === STAIN_CARRY_KEY ? structuredClone(stored) : undefined };
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, calls };
}

const STORED = [
  entry("pay@harbourferries.example", { at: NOW - 90_000 }),
  entry("https://harbourferries.example/pay"),
  entry("file@harbourferries.example", { via: "Files" }),
  entry("pasted@harbourferries.example", { via: "Clipboard" }),
  entry("kept@harbourferries.example", { via: "Memory" }),
  entry("other@harbourferries.example", { workspace: "local:ws_2" }),
  entry("old@harbourferries.example", { at: NOW - 8 * 24 * 60 * 60 * 1000 }),
];

describe("notesCarried", () => {
  it("keeps only values gone into Notes in this workspace, newest first, once each per value and site", () => {
    const list = [entry("a@site.example", { at: 1 }), entry("A@site.example", { at: 2 }), entry("a@site.example", { at: 3, origin: "else.example" }), entry("b@site.example", { via: "Files" })];
    expect(notesCarried(list, "local:ws_1")).toEqual([{ value: "a@site.example", origin: "else.example" }, { value: "A@site.example", origin: SITE }]);
    expect(notesCarried(list, "local:ws_2")).toEqual([]);
  });
});

describe(STAIN_NOTES_ACTION, () => {
  const run = (ctx: unknown) => {
    const handler = (worker as unknown as Record<string, ((input: unknown, ctx: never) => Promise<{ values: unknown[] }>) | undefined>)[STAIN_NOTES_ACTION];
    if (!handler) throw new Error("no handler");
    return handler({}, ctx as never);
  };

  it("answers the person with this workspace's values gone into Notes, as value and site only", async () => {
    const { ctx, calls } = fakeCtx(STORED);
    const out = await run(ctx);
    expect(out).toEqual({ values: [{ value: "https://harbourferries.example/pay", origin: SITE }, { value: "pay@harbourferries.example", origin: SITE }] });
    expect(JSON.stringify(out)).not.toMatch(/workspace|via|"at"/);
    // It reads only.
    expect(calls.every((c) => c.cap === "storage.kv" && c.op === "get")).toBe(true);
  });

  it("answers a value the Agent wrote into another app after Notes as gone there (round thirty-two keeps one entry a value)", async () => {
    const { ctx } = fakeCtx([entry("pay@harbourferries.example", { at: NOW - 90_000 }), entry("pay@harbourferries.example", { via: "Files" })]);
    expect(await run(ctx)).toEqual({ values: [] });
  });

  it("answers another workspace with its own values only", async () => {
    const { ctx } = fakeCtx(STORED, { workspace: "local:ws_2" });
    expect(await run(ctx)).toEqual({ values: [{ value: "other@harbourferries.example", origin: SITE }] });
  });

  it("answers none, without reading, while the lab is off", async () => {
    for (const settings of [{}, { labsStain: false }, { labsStain: "yes" }]) {
      const { ctx, calls } = fakeCtx(STORED, { settings });
      expect(await run(ctx)).toEqual({ values: [] });
      expect(calls).toEqual([]);
    }
  });

  it("answers none when what is stored is broken or missing", async () => {
    for (const stored of [undefined, "nope", [{ value: 3 }], [entry("x")]]) {
      const { ctx } = fakeCtx(stored);
      expect(await run(ctx)).toEqual({ values: [] });
    }
  });

  it("refuses an agent run, another app, the Agent itself and an unknown caller", async () => {
    for (const actor of [{ kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "external" }, undefined]) {
      const { ctx, calls } = fakeCtx(STORED, { actor });
      await expect(run(ctx)).rejects.toMatchObject({ code: "forbidden" });
      expect(calls).toEqual([]);
    }
  });

  it("is declared as a read with no side effect and no input", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; handler: string; input: { properties: Record<string, unknown>; additionalProperties?: boolean } }[] };
    const declared = manifest.actions.find((a) => a.id === STAIN_NOTES_ACTION);
    expect(declared).toMatchObject({ sideEffect: "none", handler: "worker", input: { properties: {}, additionalProperties: false } });
  });
});
