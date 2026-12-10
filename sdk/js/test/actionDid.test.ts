// Recipes by doing, actions done in an app's own screen (`mini.actions.did`, CONTRACT § 5): the message an app sends is checked
// here with the shell's own check, and the input is checked against the action's schema the way the shell checks it.
import { describe, expect, it } from "vitest";
import { ACTION_DID_INPUT_MAX, checkActionInput, parseActionDid, parseActionDidId } from "@mini/types/actionDid";
import { createMini } from "../src/mini";
import { makeActionDid } from "../src/actionDid";
import { makeFetch, makeShell, readyMini } from "./harness";

const NOTE_SCHEMA = {
  type: "object",
  properties: { text: { type: "string", description: "Note text" }, pinned: { type: "boolean" } },
  required: ["text"],
};

describe("parseActionDid (the shell's check of the message)", () => {
  it("keeps the action id and a fresh copy of the input, and nothing else", () => {
    const input = { text: "Plan", tags: ["a", "b"], n: 2, ok: true, none: null, deep: { x: 1 } };
    const m = parseActionDid({ action: "notes.create.v1", input, extra: "dropped" });
    expect(m).toEqual({ action: "notes.create.v1", input });
    expect(m?.input).not.toBe(input);
    expect(parseActionDid({ action: "focus.session.start.v1" })).toEqual({ action: "focus.session.start.v1", input: {} });
  });

  it("refuses an id that is not an action's, and input that is not plain JSON data", () => {
    expect(parseActionDidId("notes.create.v1")).toBe("notes.create.v1");
    for (const bad of ["notes", "notes.create", "notes create.v1", "", 3, `a.${"b".repeat(130)}.v1`]) expect(parseActionDid({ action: bad, input: {} })).toBeNull();
    expect(parseActionDid({ action: "notes.create.v1", input: ["x"] })).toBeNull();
    expect(parseActionDid({ action: "notes.create.v1", input: "x" })).toBeNull();
    expect(parseActionDid({ action: "notes.create.v1", input: { when: new Date(0) } })).toBeNull();
    expect(parseActionDid({ action: "notes.create.v1", input: { n: Number.NaN } })).toBeNull();
    expect(parseActionDid({ action: "notes.create.v1", input: { f: () => 1 } })).toBeNull();
    expect(parseActionDid({ action: "notes.create.v1", input: JSON.parse('{"__proto__": {"polluted": true}}') })).toBeNull();
    expect(parseActionDid({ action: "notes.create.v1", input: { text: "x".repeat(ACTION_DID_INPUT_MAX) } })).toBeNull();
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 10; i++) deep = { d: deep };
    expect(parseActionDid({ action: "notes.create.v1", input: deep })).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("checkActionInput (the input against the action's own schema)", () => {
  it("takes input the action takes", () => {
    expect(checkActionInput(NOTE_SCHEMA, { text: "Plan" })).toBeNull();
    expect(checkActionInput(NOTE_SCHEMA, { text: "Plan", pinned: false })).toBeNull();
    expect(checkActionInput({ type: "object", properties: { title: { type: "string" }, minutes: { type: "integer", minimum: 15, maximum: 180 } } }, { title: "Write", minutes: 25 })).toBeNull();
    expect(checkActionInput({ type: "object", properties: {} }, {})).toBeNull();
  });

  it("refuses a missing required field, a wrong type, a value out of range or off the list, and a field the action forbids", () => {
    expect(checkActionInput(NOTE_SCHEMA, {})).toMatch(/text: missing/);
    expect(checkActionInput(NOTE_SCHEMA, { text: 3 })).toMatch(/must be string/);
    expect(checkActionInput({ type: "object", properties: { minutes: { type: "integer", minimum: 15 } } }, { minutes: 5 })).toMatch(/below 15/);
    expect(checkActionInput({ type: "object", properties: { minutes: { type: "integer" } } }, { minutes: 2.5 })).toMatch(/integer/);
    expect(checkActionInput({ type: "object", properties: { mode: { type: "string", enum: ["a", "b"] } } }, { mode: "c" })).toMatch(/choices/);
    expect(checkActionInput({ type: "object", properties: { s: { type: "string", maxLength: 3 } } }, { s: "four" })).toMatch(/too long/);
    expect(checkActionInput({ type: "object", properties: { s: { type: "string", pattern: "^[a-z]+$" } } }, { s: "A1" })).toMatch(/pattern/);
    expect(checkActionInput({ type: "object", properties: { l: { type: "array", items: { type: "string" }, maxItems: 1 } } }, { l: ["a", 2] })).toMatch(/too many items|must be string/);
    expect(checkActionInput({ type: "object", properties: { a: { type: "string" } }, additionalProperties: false }, { a: "x", b: 1 })).toMatch(/not one of the action's fields/);
  });

  it("refuses what it cannot check rather than guess", () => {
    expect(checkActionInput({ type: "object", properties: { a: { $ref: "#/x" } } }, { a: 1 })).toMatch(/cannot be checked/);
    expect(checkActionInput({ type: "object", oneOf: [{}] }, {})).toMatch(/cannot be checked/);
    expect(checkActionInput({ type: "object", properties: { s: { type: "string", pattern: "(" } } }, { s: "x" })).toMatch(/cannot be checked/);
    expect(checkActionInput({ type: "array" }, {})).toMatch(/not an object/);
    expect(checkActionInput(undefined, { a: 1 })).toMatch(/declares no input/);
    expect(checkActionInput(undefined, {})).toBeNull();
    expect(checkActionInput(NOTE_SCHEMA, ["x"])).toMatch(/object/);
  });

  it("checks every bundled app's declared actions as plain objects it can read", async () => {
    const { readFileSync, readdirSync, existsSync } = await import("node:fs");
    const apps = new URL("../../../apps/", import.meta.url);
    let readable = 0;
    for (const dir of readdirSync(apps)) {
      const f = new URL(`${dir}/manifest.json`, apps);
      if (!existsSync(f)) continue;
      const m = JSON.parse(readFileSync(f, "utf8")) as { actions?: { input?: unknown }[] };
      for (const a of m.actions ?? []) {
        // An empty object is never refused for a reason other than a required field or a schema keyword it cannot read.
        const p = checkActionInput(a.input, {});
        if (p === null || /missing/.test(p)) readable++;
      }
    }
    expect(readable).toBeGreaterThan(100);
  });
});

describe("mini.actions.did", () => {
  it("sends only a checked message", () => {
    const sent: [string, Record<string, unknown>][] = [];
    const did = makeActionDid((t, p) => { sent.push([t, p]); return true; });
    expect(did.did("notes.create.v1", { text: "Plan" })).toBe(true);
    expect(did.did("focus.session.start.v1")).toBe(true);
    expect(did.did("not an action", {})).toBe(false);
    expect(did.did("notes.create.v1", { at: new Date(0) } as unknown as Record<string, unknown>)).toBe(false);
    expect(sent).toEqual([["action.did", { action: "notes.create.v1", input: { text: "Plan" } }], ["action.did", { action: "focus.session.start.v1", input: {} }]]);
  });

  it("posts action.did to the shell after ready(), and nothing before", async () => {
    const shell = makeShell();
    const f = makeFetch(() => ({ json: {} }));
    const mini = createMini({ bridge: shell.bridge, fetch: f.fetch });
    expect(mini.actions.did("notes.create.v1", { text: "early" })).toBe(false);
    await mini.ready();
    expect(mini.actions.did("notes.create.v1", { text: "Plan" })).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    const did = shell.fromApp.filter((m) => m?.type === "action.did");
    expect(did).toEqual([{ mini: 1, type: "action.did", action: "notes.create.v1", input: { text: "Plan" } }]);
    shell.close();
  });

  it("keeps mini.actions.list", async () => {
    const { mini, calls, shell } = await readyMini(() => ({ json: [{ id: "notes.create.v1" }] }));
    expect(await mini.actions.list()).toEqual([{ id: "notes.create.v1" }]);
    expect(calls.at(-1)?.url).toContain("/api/v1/actions?context=current");
    shell.close();
  });
});
