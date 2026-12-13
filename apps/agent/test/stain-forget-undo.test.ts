// Stain (round ninety-five): Undo for "Forget this value" from a pressed mark. The forget asks with `undo: true`, keeps what
// it removed for two minutes and answers an id; `agent.stain.carried.restore.v1` puts it back once, in its own workspace,
// with the lab on, for the person only. A later forget of the value, or Forget all, drops what was kept for an Undo.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import worker from "../src/worker";
import { STAIN_CARRY_KEY, type CarriedStain } from "../src/core/stain-carry";
import {
  MAX_UNDOS, STAIN_FORGET_ACTION, STAIN_NOTES_ACTION, STAIN_RESTORE_ACTION, STAIN_UNDO_KEY, UNDO_KEEP_MS, cleanUndos, forgetInputOf, restoreInputOf,
} from "../src/core/stain-notes";

const SITE = "harbourferries.example";
const PAY = "pay@harbourferries.example";
const NOW = Date.now();
const entry = (value: string, over: Partial<CarriedStain> = {}): CarriedStain => ({ value, origin: SITE, via: "Notes", workspace: "local:ws_1", at: NOW - 60_000, ...over });
const LIST = [
  entry(PAY, { via: "Editor", earlier: ["Notes"] }),
  entry(PAY, { via: "Memory" }),
  entry(PAY, { origin: "elsewhere.example" }),
  entry(PAY, { workspace: "local:ws_2" }),
  entry("https://harbourferries.example/pay"),
];

type Over = { actor?: unknown; settings?: Record<string, unknown>; workspace?: string };
/** A context over one shared store of keys, so a forget and its Undo see the same storage. */
function store(initial: Record<string, unknown> = { [STAIN_CARRY_KEY]: LIST }) {
  const box = new Map<string, unknown>(Object.entries(structuredClone(initial)));
  const calls: { op: string; key?: string }[] = [];
  const ctx = (over: Over = {}) => ({
    actor: "actor" in over ? over.actor : { kind: "user" },
    context: { workspace: over.workspace ?? "local:ws_1" },
    settings: over.settings ?? { labsStain: true },
    log() {},
    async invoke() { throw new Error("no calls"); },
    async cap(cap: string, op: string, args: { key?: string; value?: unknown } = {}) {
      calls.push({ op, key: args.key });
      if (cap === "storage.kv" && op === "get") return { value: structuredClone(box.get(args.key ?? "")) };
      if (cap === "storage.kv" && op === "set" && args.key) { box.set(args.key, structuredClone(args.value)); return {}; }
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  });
  return { box, calls, ctx };
}
const call = <T>(id: string, input: unknown, ctx: unknown): Promise<T> => {
  const handler = (worker as unknown as Record<string, ((i: unknown, c: never) => Promise<T>) | undefined>)[id];
  if (!handler) throw new Error(`no handler for ${id}`);
  return handler(input, ctx as never);
};
const forget = (ctx: unknown, input: unknown) => call<{ forgot: number; undo?: string }>(STAIN_FORGET_ACTION, input, ctx);
const restore = (ctx: unknown, input: unknown) => call<{ restored: number }>(STAIN_RESTORE_ACTION, input, ctx);
const notes = (ctx: unknown, app?: "editor") => call<{ values: { value: string; origin: string }[] }>(STAIN_NOTES_ACTION, app ? { app } : {}, ctx);
const shape = (list: unknown) => (list as CarriedStain[]).map((e) => [e.value, e.origin, e.workspace, e.via, e.earlier ?? []]);

describe("Undo for Forget this value", () => {
  it("answers an undo id only when asked, and keeps nothing for an Undo without it", async () => {
    const s = store();
    expect(await forget(s.ctx(), { value: PAY, origin: SITE })).toEqual({ forgot: 2 });
    expect(s.box.get(STAIN_UNDO_KEY)).toBeUndefined();
    const t = store();
    const out = await forget(t.ctx(), { value: PAY, origin: SITE, undo: true });
    expect(out.forgot).toBe(2);
    expect(out.undo).toMatch(/^stu_[a-f0-9]{24}$/);
    expect((t.box.get(STAIN_UNDO_KEY) as unknown[]).length).toBe(1);
  });

  it("keeps nothing and answers no id when nothing was forgotten", async () => {
    const s = store();
    expect(await forget(s.ctx(), { value: "nobody@harbourferries.example", origin: SITE, undo: true })).toEqual({ forgot: 0 });
    expect(s.box.get(STAIN_UNDO_KEY)).toBeUndefined();
    expect(s.calls.some((c) => c.op === "set")).toBe(false);
  });

  it("puts the forgotten entries back as they were, and the mark is answered again in notes and files", async () => {
    const s = store();
    const before = shape(s.box.get(STAIN_CARRY_KEY));
    const { undo } = await forget(s.ctx(), { value: PAY, origin: SITE, undo: true });
    expect((await notes(s.ctx())).values.map((v) => `${v.value} ${v.origin}`)).not.toContain(`${PAY} ${SITE}`);
    expect((await notes(s.ctx(), "editor")).values).toEqual([]);
    expect(await restore(s.ctx(), { undo })).toEqual({ restored: 2 });
    // The same entries (app, apps before it, site, workspace), in the order of their times.
    expect(shape(s.box.get(STAIN_CARRY_KEY)).sort()).toEqual(before.sort());
    expect((await notes(s.ctx())).values).toContainEqual({ value: PAY, origin: SITE });
    expect((await notes(s.ctx(), "editor")).values).toEqual([{ value: PAY, origin: SITE }]);
    // Once only: the record is gone.
    expect(s.box.get(STAIN_UNDO_KEY)).toEqual([]);
    expect(await restore(s.ctx(), { undo })).toEqual({ restored: 0 });
  });

  it("brings nothing back in another workspace, for another caller, with the lab off, or for an unknown id", async () => {
    const s = store();
    const { undo } = await forget(s.ctx(), { value: PAY, origin: SITE, undo: true });
    expect(await restore(s.ctx({ workspace: "local:ws_2" }), { undo })).toEqual({ restored: 0 });
    for (const settings of [{}, { labsStain: false }]) expect(await restore(s.ctx({ settings }), { undo })).toEqual({ restored: 0 });
    expect(await restore(s.ctx(), { undo: "stu_000000000000000000000000" })).toEqual({ restored: 0 });
    for (const actor of [{ kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "external" }, undefined]) {
      const calls = s.calls.length;
      await expect(restore(s.ctx({ actor }), { undo })).rejects.toMatchObject({ code: "forbidden" });
      expect(s.calls.length).toBe(calls);
    }
    // Still there for the person, in its own workspace, with the lab on.
    expect(await restore(s.ctx(), { undo })).toEqual({ restored: 2 });
  });

  it("refuses a malformed undo without reading", async () => {
    const s = store();
    for (const input of [undefined, {}, { undo: "" }, { undo: 3 }, { undo: "stu_xyz" }, { undo: "abc_0123456789abcdef" }, { undo: "stu_0123456789abcdef", extra: 1 }]) {
      await expect(restore(s.ctx(), input)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(s.calls).toEqual([]);
    expect(restoreInputOf({ undo: "stu_0123456789abcdef" })).toBe("stu_0123456789abcdef");
  });

  it("takes undo only as true, beside a value and site or beside all", async () => {
    expect(forgetInputOf({ value: PAY, origin: SITE, undo: true })).toEqual({ value: PAY, origin: SITE, undo: true });
    expect(forgetInputOf({ value: PAY, origin: SITE })).toEqual({ value: PAY, origin: SITE });
    // Round one hundred and ninety-one: Forget all in the shell's What Stain kept asks with undo too.
    expect(forgetInputOf({ all: true, undo: true })).toEqual({ all: true, undo: true });
    for (const input of [{ value: PAY, origin: SITE, undo: false }, { value: PAY, origin: SITE, undo: "yes" }, { all: true, undo: false }, { all: true, undo: "yes" }, { undo: true }]) {
      expect(forgetInputOf(input)).toBeUndefined();
      const s = store();
      await expect(forget(s.ctx(), input)).rejects.toMatchObject({ code: "invalid_input" });
      expect(s.calls).toEqual([]);
    }
  });

  it("can no longer be undone after the value is forgotten again or after Forget all", async () => {
    const s = store();
    const first = await forget(s.ctx(), { value: PAY, origin: SITE, undo: true });
    // Another value's forget keeps it; the same value's forget (from the row, without undo) drops it.
    await forget(s.ctx(), { value: "https://harbourferries.example/pay", origin: SITE });
    expect((s.box.get(STAIN_UNDO_KEY) as unknown[]).length).toBe(1);
    await forget(s.ctx(), { value: "PAY@harbourferries.example", origin: SITE });
    expect(await restore(s.ctx(), { undo: first.undo })).toEqual({ restored: 0 });

    const t = store();
    const second = await forget(t.ctx(), { value: PAY, origin: SITE, undo: true });
    const other = await forget(t.ctx({ workspace: "local:ws_2" }), { value: PAY, origin: SITE, undo: true });
    await forget(t.ctx(), { all: true });
    expect(await restore(t.ctx(), { undo: second.undo })).toEqual({ restored: 0 });
    // Another workspace's Undo is not touched by this one's Forget all.
    expect(await restore(t.ctx({ workspace: "local:ws_2" }), { undo: other.undo })).toEqual({ restored: 1 });
  });

  it("keeps Forget all with undo as one record of this workspace and puts every value back once (round one hundred and ninety-one)", async () => {
    const s = store();
    const before = shape(s.box.get(STAIN_CARRY_KEY));
    const out = await forget(s.ctx(), { all: true, undo: true });
    expect(out.forgot).toBe(4);
    expect(out.undo).toMatch(/^stu_[a-f0-9]{24}$/);
    expect((await notes(s.ctx())).values).toEqual([]);
    // Another workspace's value stays, and its Undo cannot reach this record.
    expect(shape(s.box.get(STAIN_CARRY_KEY))).toEqual([[PAY, SITE, "local:ws_2", "Notes", []]]);
    expect(await restore(s.ctx({ workspace: "local:ws_2" }), { undo: out.undo })).toEqual({ restored: 0 });
    expect(await restore(s.ctx({ settings: {} }), { undo: out.undo })).toEqual({ restored: 0 });
    expect(await restore(s.ctx(), { undo: out.undo })).toEqual({ restored: 4 });
    expect(shape(s.box.get(STAIN_CARRY_KEY)).sort()).toEqual(before.sort());
    expect(await restore(s.ctx(), { undo: out.undo })).toEqual({ restored: 0 });
    // Nothing to forget: no id and no record.
    const t = store({ [STAIN_CARRY_KEY]: [] });
    expect(await forget(t.ctx(), { all: true, undo: true })).toEqual({ forgot: 0 });
    expect(t.box.get(STAIN_UNDO_KEY) ?? []).toEqual([]);
  });

  it("works while the lab is off for the forget, but the Undo waits for the lab", async () => {
    const s = store();
    const { undo } = await forget(s.ctx({ settings: {} }), { value: PAY, origin: SITE, undo: true });
    expect(undo).toBeTruthy();
    expect(await restore(s.ctx({ settings: {} }), { undo })).toEqual({ restored: 0 });
    expect(await restore(s.ctx(), { undo })).toEqual({ restored: 2 });
  });

  it("keeps a forget for two minutes, a few at most, and drops broken or future records (pure)", () => {
    const rec = (id: string, at: number, entries: unknown = [entry(PAY)]) => ({ id, workspace: "local:ws_1", at, entries });
    const id = (n: number) => `stu_${String(n).padStart(24, "0")}`;
    expect(cleanUndos([rec(id(1), NOW - UNDO_KEEP_MS - 1), rec(id(2), NOW - UNDO_KEEP_MS + 1_000)], NOW).map((u) => u.id)).toEqual([id(2)]);
    expect(cleanUndos([rec(id(1), NOW + 5 * 60_000), rec("bad", NOW), rec(id(3), NOW, []), rec(id(4), NOW, [entry(PAY, { workspace: "local:ws_2" })]), null, "x"], NOW)).toEqual([]);
    const many = Array.from({ length: MAX_UNDOS + 3 }, (_, i) => rec(id(i), NOW - 1_000 + i));
    expect(cleanUndos(many, NOW).map((u) => u.id)).toEqual(many.slice(-MAX_UNDOS).map((u) => u.id));
    expect(cleanUndos(undefined, NOW)).toEqual([]);
  });

  it("is declared as a local write taking only the undo id, and the forget declares undo", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; handler: string; input: Record<string, unknown>; output: Record<string, unknown> }[] };
    expect(manifest.actions.find((a) => a.id === STAIN_RESTORE_ACTION)).toMatchObject({
      sideEffect: "local", handler: "worker",
      input: { properties: { undo: { type: "string" } }, required: ["undo"], additionalProperties: false },
      output: { properties: { restored: { type: "integer", minimum: 0 } }, required: ["restored"] },
    });
    expect(manifest.actions.find((a) => a.id === STAIN_FORGET_ACTION)).toMatchObject({
      input: { properties: { undo: { type: "boolean", const: true } } },
      output: { properties: { undo: { type: "string" } }, required: ["forgot"] },
    });
  });
});
