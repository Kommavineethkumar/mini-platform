// Stain (round seventy-eight): the values the Agent wrote into Notes from web pages, read by Mini's own window so Notes can
// mark them in an open note; round seventy-nine: and those it wrote into files through the Editor, with `app: "editor"`.
// Only the person may read it, only this workspace's values gone into that app, only the value and its site, nothing while
// the lab is off, and it writes nothing.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import worker from "../src/worker";
import { STAIN_CARRY_KEY, rememberCarried, type CarriedStain } from "../src/core/stain-carry";
import { STAIN_FORGET_ACTION, STAIN_NOTES_ACTION, carriedInto, forgetAllCarried, forgetCarried, forgetInputOf, notesCarried, stainAppOf } from "../src/core/stain-notes";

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
  entry("code@harbourferries.example", { via: "Editor" }),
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

  it("counts a value that went into Notes and then into another app as gone into both (round seventy-nine)", () => {
    const first = rememberCarried([], [{ value: "pay@harbourferries.example", origin: SITE }], "Notes", "local:ws_1", NOW - 90_000) ?? [];
    const both = rememberCarried(first, [{ value: "pay@harbourferries.example", origin: SITE }], "Editor", "local:ws_1", NOW - 60_000) ?? [];
    expect(both).toEqual([{ value: "pay@harbourferries.example", origin: SITE, via: "Editor", workspace: "local:ws_1", at: NOW - 60_000, earlier: ["Notes"] }]);
    expect(notesCarried(both, "local:ws_1")).toEqual([{ value: "pay@harbourferries.example", origin: SITE }]);
    expect(carriedInto(both, "local:ws_1", "Editor")).toEqual([{ value: "pay@harbourferries.example", origin: SITE }]);
    expect(carriedInto(both, "local:ws_1", "Files")).toEqual([]);
  });

  it("reads the app input: Notes when absent, the Editor by name, nothing else", () => {
    expect(stainAppOf(undefined)).toBe("notes");
    expect(stainAppOf({})).toBe("notes");
    expect(stainAppOf({ app: "editor" })).toBe("editor");
    for (const app of ["Editor", "files", "", 1, null]) expect(stainAppOf({ app })).toBeUndefined();
  });
});

describe(STAIN_NOTES_ACTION, () => {
  const run = (ctx: unknown, input: unknown = {}) => {
    const handler = (worker as unknown as Record<string, ((input: unknown, ctx: never) => Promise<{ values: unknown[] }>) | undefined>)[STAIN_NOTES_ACTION];
    if (!handler) throw new Error("no handler");
    return handler(input, ctx as never);
  };

  it("answers the person with this workspace's values gone into Notes, as value and site only", async () => {
    const { ctx, calls } = fakeCtx(STORED);
    const out = await run(ctx);
    expect(out).toEqual({ values: [{ value: "https://harbourferries.example/pay", origin: SITE }, { value: "pay@harbourferries.example", origin: SITE }] });
    expect(JSON.stringify(out)).not.toMatch(/workspace|via|"at"/);
    // It reads only.
    expect(calls.every((c) => c.cap === "storage.kv" && c.op === "get")).toBe(true);
  });

  it("still answers a value the Agent wrote into another app after Notes (round seventy-nine), from a stored list too", async () => {
    // Two entries of one value, as a list kept before round seventy-nine could hold them: read as one, gone into both.
    const { ctx } = fakeCtx([entry("pay@harbourferries.example", { at: NOW - 90_000 }), entry("pay@harbourferries.example", { via: "Files" })]);
    expect(await run(ctx)).toEqual({ values: [{ value: "pay@harbourferries.example", origin: SITE }] });
    const merged = fakeCtx([entry("pay@harbourferries.example", { via: "Editor", earlier: ["Files", "Notes"] })]);
    expect(await run(merged.ctx)).toEqual({ values: [{ value: "pay@harbourferries.example", origin: SITE }] });
    expect(await run(merged.ctx, { app: "editor" })).toEqual({ values: [{ value: "pay@harbourferries.example", origin: SITE }] });
  });

  it("answers the Editor with this workspace's values written into files through it, and only those", async () => {
    const { ctx, calls } = fakeCtx(STORED);
    expect(await run(ctx, { app: "editor" })).toEqual({ values: [{ value: "code@harbourferries.example", origin: SITE }] });
    expect(await run(ctx, { app: "notes" })).toEqual({ values: [{ value: "https://harbourferries.example/pay", origin: SITE }, { value: "pay@harbourferries.example", origin: SITE }] });
    expect(calls.every((c) => c.cap === "storage.kv" && c.op === "get")).toBe(true);
    const other = fakeCtx(STORED, { workspace: "local:ws_2" });
    expect(await run(other.ctx, { app: "editor" })).toEqual({ values: [] });
  });

  it("refuses an app it does not answer for, without reading", async () => {
    for (const app of ["files", "Editor", 3]) {
      const { ctx, calls } = fakeCtx(STORED);
      await expect(run(ctx, { app })).rejects.toMatchObject({ code: "invalid_input" });
      expect(calls).toEqual([]);
    }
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
    for (const actor of [{ kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "dev.mini.editor" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "external" }, undefined]) {
      for (const input of [{}, { app: "editor" }]) {
        const { ctx, calls } = fakeCtx(STORED, { actor });
        await expect(run(ctx, input)).rejects.toMatchObject({ code: "forbidden" });
        expect(calls).toEqual([]);
      }
    }
  });

  it("is declared as a read with no side effect, taking only which app", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; handler: string; input: { properties: Record<string, unknown>; additionalProperties?: boolean; required?: string[] } }[] };
    const declared = manifest.actions.find((a) => a.id === STAIN_NOTES_ACTION);
    expect(declared).toMatchObject({ sideEffect: "none", handler: "worker", input: { properties: { app: { type: "string", enum: ["notes", "editor"] } }, additionalProperties: false } });
    expect(declared?.input.required).toBeUndefined();
  });
});

// Round eighty: a Forget in the shell's "What Stain kept" also forgets the value for its site from the kept list, so its mark
// leaves an open note or file. Only the person; this workspace only; every entry of the value and site, whatever app it
// went into; with the lab on or off.
describe(STAIN_FORGET_ACTION, () => {
  function storeCtx(stored: unknown, over: { actor?: unknown; settings?: Record<string, unknown>; workspace?: string } = {}) {
    const box = { value: structuredClone(stored) as unknown };
    const calls: { cap: string; op: string }[] = [];
    const ctx = {
      actor: "actor" in over ? over.actor : { kind: "user" },
      context: { workspace: over.workspace ?? "local:ws_1" },
      settings: over.settings ?? { labsStain: true },
      log() {},
      async invoke() { throw new Error("no calls"); },
      async cap(cap: string, op: string, args: { key?: string; value?: unknown } = {}) {
        calls.push({ cap, op });
        if (cap === "storage.kv" && op === "get") return { value: args.key === STAIN_CARRY_KEY ? structuredClone(box.value) : undefined };
        if (cap === "storage.kv" && op === "set" && args.key === STAIN_CARRY_KEY) { box.value = structuredClone(args.value); return {}; }
        throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      },
    };
    return { ctx, calls, box };
  }
  const forget = (ctx: unknown, input: unknown) => {
    const handler = (worker as unknown as Record<string, ((input: unknown, ctx: never) => Promise<{ forgot: number }>) | undefined>)[STAIN_FORGET_ACTION];
    if (!handler) throw new Error("no handler");
    return handler(input, ctx as never);
  };
  const notes = (ctx: unknown, input: unknown = {}) => (worker as unknown as Record<string, (i: unknown, c: never) => Promise<{ values: unknown[] }>>)[STAIN_NOTES_ACTION]?.(input, ctx as never);
  const PAY = "pay@harbourferries.example";
  const LIST = [
    entry(PAY, { via: "Editor", earlier: ["Files", "Notes"] }),
    entry(PAY, { via: "Memory" }),
    entry(PAY, { via: "Clipboard" }),
    entry(PAY, { origin: "elsewhere.example" }),
    entry(PAY, { workspace: "local:ws_2" }),
    entry("https://harbourferries.example/pay"),
  ];

  it("forgets every entry of the value and site in this workspace, whatever app it went into, and the mark is no longer answered", async () => {
    const { ctx, box } = storeCtx(LIST);
    expect(await notes(ctx)).toEqual({ values: [{ value: "https://harbourferries.example/pay", origin: SITE }, { value: PAY, origin: "elsewhere.example" }, { value: PAY, origin: SITE }] });
    expect(await forget(ctx, { value: PAY, origin: SITE })).toEqual({ forgot: 3 });
    const left = box.value as CarriedStain[];
    expect(left.map((e) => [e.value, e.origin, e.workspace, e.via])).toEqual([
      [PAY, "elsewhere.example", "local:ws_1", "Notes"],
      [PAY, SITE, "local:ws_2", "Notes"],
      ["https://harbourferries.example/pay", SITE, "local:ws_1", "Notes"],
    ]);
    expect(await notes(ctx)).toEqual({ values: [{ value: "https://harbourferries.example/pay", origin: SITE }, { value: PAY, origin: "elsewhere.example" }] });
    expect(await notes(ctx, { app: "editor" })).toEqual({ values: [] });
    // Another workspace still has its own.
    const other = storeCtx(box.value, { workspace: "local:ws_2" });
    expect(await notes(other.ctx)).toEqual({ values: [{ value: PAY, origin: SITE }] });
    // Again: nothing left to forget, and nothing is written.
    const again = storeCtx(box.value);
    expect(await forget(again.ctx, { value: PAY, origin: SITE })).toEqual({ forgot: 0 });
    expect(again.calls.some((c) => c.op === "set")).toBe(false);
  });

  it("matches the value as the sheet shows it: case-blind, without spaces", () => {
    const list = [entry("Pay@HarbourFerries.example"), entry("NL91 ABNA 0417 1643 00"), entry("EUR 22.00")];
    expect(forgetCarried(list, "local:ws_1", "pay@harbourferries.example", SITE).forgot).toBe(1);
    expect(forgetCarried(list, "local:ws_1", "nl91abna0417164300", SITE).forgot).toBe(1);
    expect(forgetCarried(list, "local:ws_1", "EUR 22.01", SITE).forgot).toBe(0);
    expect(forgetCarried(list, "local:ws_2", "EUR 22.00", SITE).forgot).toBe(0);
  });

  it("works with the lab off: forgetting only removes", async () => {
    for (const settings of [{}, { labsStain: false }]) {
      const { ctx, box } = storeCtx(LIST, { settings });
      expect(await forget(ctx, { value: PAY, origin: SITE })).toEqual({ forgot: 3 });
      expect((box.value as CarriedStain[]).length).toBe(3);
    }
  });

  it("refuses an agent run, another app, the Agent itself and an unknown caller, without reading or writing", async () => {
    for (const actor of [{ kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "dev.mini.editor" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "external" }, undefined]) {
      const { ctx, calls, box } = storeCtx(LIST, { actor });
      await expect(forget(ctx, { value: PAY, origin: SITE })).rejects.toMatchObject({ code: "forbidden" });
      expect(calls).toEqual([]);
      expect(box.value).toEqual(LIST);
    }
  });

  it("refuses a malformed value or site without reading", async () => {
    for (const input of [undefined, {}, { value: PAY }, { origin: SITE }, { value: "", origin: SITE }, { value: "  ", origin: SITE }, { value: "x".repeat(201), origin: SITE }, { value: PAY, origin: "Harbour Ferries" }, { value: 3, origin: SITE }]) {
      const { ctx, calls } = storeCtx(LIST);
      await expect(forget(ctx, input)).rejects.toMatchObject({ code: "invalid_input" });
      expect(calls).toEqual([]);
    }
    expect(forgetInputOf({ value: PAY, origin: SITE })).toEqual({ value: PAY, origin: SITE });
  });

  it("is declared as a local write, taking the value and its site, or all alone", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; handler: string; input: { required?: string[]; additionalProperties?: boolean } }[] };
    const action = manifest.actions.find((a) => a.id === STAIN_FORGET_ACTION);
    expect(action).toMatchObject({
      sideEffect: "local", handler: "worker",
      input: {
        properties: { value: { type: "string" }, origin: { type: "string" }, all: { type: "boolean", const: true } },
        oneOf: [
          { required: ["value", "origin"], not: { required: ["all"] } },
          { required: ["all"], not: { anyOf: [{ required: ["value"] }, { required: ["origin"] }] } },
        ],
        additionalProperties: false,
      },
    });
    // The host checks `required` before the worker runs, so none is required at the top: the worker refuses a mix.
    expect(action?.input.required).toBeUndefined();
  });

  // Round eighty-one: the sheet's Forget all asks with `{ all: true }`, which forgets every value kept for this workspace only.
  describe("all", () => {
    it("forgets every entry of this workspace, whatever value, site and app, and no mark is answered any more", async () => {
      const { ctx, box } = storeCtx(LIST);
      expect(await forget(ctx, { all: true })).toEqual({ forgot: 5 });
      expect((box.value as CarriedStain[]).map((e) => [e.value, e.origin, e.workspace])).toEqual([[PAY, SITE, "local:ws_2"]]);
      expect(await notes(ctx)).toEqual({ values: [] });
      expect(await notes(ctx, { app: "editor" })).toEqual({ values: [] });
      // Another workspace still has its own.
      const other = storeCtx(box.value, { workspace: "local:ws_2" });
      expect(await notes(other.ctx)).toEqual({ values: [{ value: PAY, origin: SITE }] });
      // Again: nothing left, and nothing is written.
      const again = storeCtx(box.value);
      expect(await forget(again.ctx, { all: true })).toEqual({ forgot: 0 });
      expect(again.calls.some((c) => c.op === "set")).toBe(false);
    });

    it("is pure and keeps other workspaces' entries as they were", () => {
      const out = forgetAllCarried(LIST, "local:ws_2");
      expect(out.forgot).toBe(1);
      expect(out.list).toEqual(LIST.filter((e) => e.workspace !== "local:ws_2"));
      expect(forgetAllCarried([], "local:ws_1")).toEqual({ list: [], forgot: 0 });
    });

    it("works with the lab off", async () => {
      for (const settings of [{}, { labsStain: false }]) {
        const { ctx, box } = storeCtx(LIST, { settings });
        expect(await forget(ctx, { all: true })).toEqual({ forgot: 5 });
        expect((box.value as CarriedStain[]).length).toBe(1);
      }
    });

    it("refuses every caller but the person, without reading or writing", async () => {
      for (const actor of [{ kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "dev.mini.editor" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "external" }, undefined]) {
        const { ctx, calls, box } = storeCtx(LIST, { actor });
        await expect(forget(ctx, { all: true })).rejects.toMatchObject({ code: "forbidden" });
        expect(calls).toEqual([]);
        expect(box.value).toEqual(LIST);
      }
    });

    it("refuses all beside a value or site, and all that is not true, without reading", async () => {
      for (const input of [{ all: true, value: PAY }, { all: true, origin: SITE }, { all: true, value: PAY, origin: SITE }, { all: false }, { all: false, value: PAY, origin: SITE }, { all: "true" }, { all: 1 }, { all: null }]) {
        const { ctx, calls } = storeCtx(LIST);
        await expect(forget(ctx, input)).rejects.toMatchObject({ code: "invalid_input" });
        expect(calls).toEqual([]);
      }
      expect(forgetInputOf({ all: true })).toEqual({ all: true });
    });
  });
});
