// Stain (round one hundred and seven): the places on the shell's "What Stain kept" sheet. Mini's own window asks the Agent,
// as the person, which notes and files it wrote each shown value into (round one hundred and four keeps them). Only the
// person may read it, only this workspace's, only a note's id and short title or a file's path and app (never their text),
// nothing while the lab is off, and it writes nothing.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import worker from "../src/worker";
import { STAIN_CARRY_KEY, type CarriedStain } from "../src/core/stain-carry";
import { MAX_PLACES_ASKED, STAIN_PLACES_ACTION, placesFor, placesInputOf, sameKeptValue } from "../src/core/stain-notes";

const SITE = "harbourferries.example";
const NOW = Date.now();
const WS = "local:ws_1";
const entry = (value: string, over: Partial<CarriedStain> = {}): CarriedStain => ({ value, origin: SITE, via: "Notes", workspace: WS, at: NOW - 60_000, ...over });

const NOTE = { app: "notes" as const, note: "n_ferry1", title: "Ferry refund" };
const NOTE2 = { app: "notes" as const, note: "n_ferry2" };
const FILE = { app: "editor" as const, path: "docs/refund.md" };
const FILES_FILE = { app: "files" as const, path: "refund.txt" };

const STORED: CarriedStain[] = [
  entry("pay@harbourferries.example", { at: NOW - 90_000, spots: [NOTE] }),
  entry("pay@harbourferries.example", { via: "Editor", earlier: ["Notes"], at: NOW - 30_000, spots: [FILE, NOTE] }),
  entry("€22", { spots: [FILES_FILE], via: "Files" }),
  entry("kept@harbourferries.example", { via: "Memory" }),
  entry("plain@harbourferries.example"),
  entry("pay@harbourferries.example", { workspace: "local:ws_2", spots: [NOTE2] }),
  entry("pay@harbourferries.example", { origin: "elsewhere.example", spots: [NOTE2] }),
];

function fakeCtx(stored: unknown, over: { actor?: unknown; settings?: Record<string, unknown>; workspace?: string } = {}) {
  const calls: { cap: string; op: string; args: { key?: string } }[] = [];
  const ctx = {
    actor: "actor" in over ? over.actor : { kind: "user" },
    context: { workspace: over.workspace ?? WS },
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

const run = (ctx: unknown, input: unknown) => {
  const handler = (worker as unknown as Record<string, ((input: unknown, ctx: never) => Promise<{ places: unknown[] }>) | undefined>)[STAIN_PLACES_ACTION];
  if (!handler) throw new Error("no handler");
  return handler(input, ctx as never);
};

describe("placesInputOf", () => {
  it("takes values alone, 1 to 50 of a value and a lower-case site", () => {
    expect(placesInputOf({ values: [{ value: "pay@harbourferries.example", origin: SITE }] })).toEqual([{ value: "pay@harbourferries.example", origin: SITE }]);
    const many = Array.from({ length: MAX_PLACES_ASKED }, (_, i) => ({ value: `v${i}@site.example`, origin: SITE }));
    expect(placesInputOf({ values: many })).toHaveLength(MAX_PLACES_ASKED);
  });

  it("refuses anything else", () => {
    const ok = { value: "pay@harbourferries.example", origin: SITE };
    for (const bad of [
      undefined, null, "x", [], {}, { values: [] }, { values: "x" }, { values: [ok], more: 1 },
      { values: Array.from({ length: MAX_PLACES_ASKED + 1 }, () => ok) },
      { values: [{ value: "x".repeat(201), origin: SITE }] }, { values: [{ value: "   ", origin: SITE }] },
      { values: [{ value: "a", origin: "Harbour.Example" }] }, { values: [{ value: "a" }] }, { values: [{ value: 3, origin: SITE }] },
      { values: [{ ...ok, app: "notes" }] }, { values: [ok, null] }, { values: [[ok]] },
    ]) expect(placesInputOf(bad)).toBeUndefined();
  });
});

describe("placesFor", () => {
  it("answers each asked value's notes and files in this workspace, newest first, once each, with the value as asked", () => {
    expect(placesFor(STORED, WS, [{ value: "Pay@HarbourFerries.example", origin: SITE }])).toEqual([
      { value: "Pay@HarbourFerries.example", origin: SITE, spots: [FILE, NOTE] },
    ]);
  });

  it("finds an amount however it is written, as the sheet's row shows it", () => {
    expect(sameKeptValue("€22", "EUR 22.00")).toBe(true);
    expect(sameKeptValue("€22", "€23")).toBe(false);
    expect(placesFor(STORED, WS, [{ value: "EUR 22.00", origin: SITE }])).toEqual([{ value: "EUR 22.00", origin: SITE, spots: [FILES_FILE] }]);
  });

  it("leaves out a value with no places, another site's, another workspace's, and asks twice only once", () => {
    const asked = [
      { value: "kept@harbourferries.example", origin: SITE },
      { value: "plain@harbourferries.example", origin: SITE },
      { value: "nobody@harbourferries.example", origin: SITE },
      { value: "pay@harbourferries.example", origin: "third.example" },
      { value: "pay@harbourferries.example", origin: "elsewhere.example" },
      { value: "pay@harbourferries.example", origin: "elsewhere.example" },
    ];
    expect(placesFor(STORED, WS, asked)).toEqual([{ value: "pay@harbourferries.example", origin: "elsewhere.example", spots: [NOTE2] }]);
    expect(placesFor(STORED, "local:ws_2", [{ value: "pay@harbourferries.example", origin: SITE }])).toEqual([{ value: "pay@harbourferries.example", origin: SITE, spots: [NOTE2] }]);
    expect(placesFor(STORED, "local:ws_3", [{ value: "pay@harbourferries.example", origin: SITE }])).toEqual([]);
  });
});

describe(STAIN_PLACES_ACTION, () => {
  it("answers the person with the places only: ids, a short title and paths, never the workspace, apps' words or times", async () => {
    const { ctx, calls } = fakeCtx(STORED);
    const out = await run(ctx, { values: [{ value: "pay@harbourferries.example", origin: SITE }, { value: "€22", origin: SITE }] });
    expect(out).toEqual({ places: [
      { value: "pay@harbourferries.example", origin: SITE, spots: [FILE, NOTE] },
      { value: "€22", origin: SITE, spots: [FILES_FILE] },
    ] });
    expect(JSON.stringify(out)).not.toMatch(/workspace|via|earlier|"at"/);
    expect(calls.every((c) => c.cap === "storage.kv" && c.op === "get")).toBe(true);
  });

  it("answers none, without reading, while the lab is off", async () => {
    for (const settings of [{}, { labsStain: false }, { labsStain: "yes" }]) {
      const { ctx, calls } = fakeCtx(STORED, { settings });
      expect(await run(ctx, { values: [{ value: "pay@harbourferries.example", origin: SITE }] })).toEqual({ places: [] });
      expect(calls).toEqual([]);
    }
  });

  it("answers none when what is stored is broken, missing or unreadable", async () => {
    for (const stored of [undefined, "nope", [{ value: 3 }], [entry("pay@harbourferries.example", { spots: [{ app: "notes", note: "../x" }] as never })]]) {
      const { ctx } = fakeCtx(stored);
      expect(await run(ctx, { values: [{ value: "pay@harbourferries.example", origin: SITE }] })).toEqual({ places: [] });
    }
    const { ctx } = fakeCtx(STORED);
    ctx.cap = async () => { throw new Error("storage away"); };
    expect(await run(ctx, { values: [{ value: "pay@harbourferries.example", origin: SITE }] })).toEqual({ places: [] });
  });

  it("refuses a malformed ask without reading", async () => {
    for (const input of [undefined, {}, { values: [] }, { values: [{ value: "a", origin: "NOT A SITE" }] }]) {
      const { ctx, calls } = fakeCtx(STORED);
      await expect(run(ctx, input)).rejects.toMatchObject({ code: "invalid_input" });
      expect(calls).toEqual([]);
    }
  });

  it("refuses an agent run, another app, the Agent itself and an unknown caller, without reading", async () => {
    for (const actor of [{ kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "external" }, undefined]) {
      const { ctx, calls } = fakeCtx(STORED, { actor });
      await expect(run(ctx, { values: [{ value: "pay@harbourferries.example", origin: SITE }] })).rejects.toMatchObject({ code: "forbidden" });
      expect(calls).toEqual([]);
    }
  });

  it("is declared as a read with no side effect, taking only the values", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; handler: string; input: { properties: Record<string, unknown>; additionalProperties?: boolean; required?: string[] } }[] };
    const declared = manifest.actions.find((a) => a.id === STAIN_PLACES_ACTION);
    expect(declared).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(Object.keys(declared?.input.properties ?? {})).toEqual(["values"]);
    expect(declared?.input.required).toEqual(["values"]);
    expect(declared?.input.additionalProperties).toBe(false);
  });
});
