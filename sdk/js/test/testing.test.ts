// `@mini/sdk/testing`: the public test host an app's own tests run their worker against.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CAPABILITY_IDS, notAllowedText } from "@mini/types";
import { isMiniError, toMiniError } from "../src/errors";
import { AUTO_GRANTED, createTestHost } from "../src/testing";
import { defineWorker } from "../src/worker";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../..");

type Actions = {
  "tally.add.v1": { input: { n: number }; output: { total: number; at: number } };
  "tally.fetch.v1": { input: { url: string }; output: { status: number } };
  "tally.share.v1": { input: Record<string, never>; output: { id: string } };
};
/** A small app worker, written as an app writes one. */
const worker = defineWorker<Actions>({
  async "tally.add.v1"(input, ctx) {
    if (!Number.isInteger(input?.n)) throw new Error('"n" must be a whole number');
    const { value } = await ctx.cap<{ value: number | null }>("storage.kv", "get", { key: "total" });
    const total = (value ?? 0) + input.n;
    await ctx.cap("storage.kv", "set", { key: "total", value: total });
    ctx.log("added", input.n);
    return { total, at: Date.now() };
  },
  async "tally.fetch.v1"(input, ctx) {
    return ctx.cap<{ status: number }>("net.fetch", "request", { url: input.url });
  },
  async "tally.share.v1"(_input, ctx) {
    return ctx.invoke<{ id: string }>("notes.create.v1", { text: "Total shared" });
  },
});
const manifest = { id: "dev.acme.tally", name: "Tally", capabilities: [{ id: "storage.kv" }, { id: "net.fetch", hosts: ["example.com"] }] };

describe("createTestHost", () => {
  it("an app worker runs against the test host", async () => {
    const host = createTestHost({ manifest, kv: { total: 2 }, settings: { step: 1 } });
    expect((await worker["tally.add.v1"]({ n: 3 }, host.ctx)).total).toBe(5);
    expect((await host.run<{ total: number }>(worker, "tally.add.v1", { n: 1 })).total).toBe(6);
    expect(host.kv.get("total")).toBe(6);
    expect(host.calls.map((c) => `${c.capability}/${c.op}`)).toEqual(["storage.kv/get", "storage.kv/set", "storage.kv/get", "storage.kv/set"]);
    expect(host.calls[1]).toEqual({ capability: "storage.kv", op: "set", args: { key: "total", value: 5 }, at: Date.UTC(2026, 0, 1) });
    expect(host.logs).toEqual([["added", 3], ["added", 1]]);
    expect(host.ctx.actor).toEqual({ kind: "user" });
    expect(host.ctx.settings).toEqual({ step: 1 });
    expect(Object.isFrozen(host.ctx.settings)).toBe(true); // as in the host's runtime
    await expect(worker["tally.add.v1"]({ n: 1.5 }, host.ctx)).rejects.toThrow(/whole number/);
    await expect(host.run(worker, "tally.nope.v1")).rejects.toMatchObject({ code: "not_found", message: "worker does not export action tally.nope.v1" });
  });

  it("a call without the grant fails with the same typed error as the real host", async () => {
    const host = createTestHost({ manifest, grants: [], caps: { "net.fetch": () => ({ status: 200 }) } });
    const refused = await host.run(worker, "tally.fetch.v1", { url: "https://example.com" }).catch((e: unknown) => e) as { status?: number };
    expect(isMiniError(refused)).toBe(true);
    expect(toMiniError(refused)).toEqual({ code: "capability_not_granted", message: "Tally is not allowed to use the network. You can allow it on Tally's page in the Library.", detail: { capability: "net.fetch" } });
    expect(refused.status).toBe(403);
    expect(host.allows("net.fetch")).toBe(false);
    expect(host.calls).toHaveLength(1); // the attempt is on record

    host.grant("net.fetch");
    expect(await worker["tally.fetch.v1"]({ url: "https://example.com" }, host.ctx)).toEqual({ status: 200 });
    host.revoke("net.fetch");
    await expect(worker["tally.fetch.v1"]({ url: "https://example.com" }, host.ctx)).rejects.toMatchObject({ code: "capability_not_granted" });

    // Not in the manifest at all: the other refusal, and a grant does not help.
    host.grant("host.fs");
    await expect(host.ctx.cap("host.fs", "read", { path: "a" })).rejects.toMatchObject({ code: "capability_not_declared", message: "Tally did not declare host.fs in its manifest.", status: 403 });
  });

  it("uses the host's own words and rules for a refusal (pinned to the host's source)", () => {
    const dispatch = readFileSync(join(repo, "crates/mini-host/src/dispatch.rs"), "utf8");
    expect(dispatch).toContain("ErrorCode::CapabilityNotDeclared,\n            format!(\"{} did not declare {capability} in its manifest.\", app.manifest.name),");
    expect(dispatch).toContain("MiniError::new(ErrorCode::CapabilityNotGranted, format!(\"{name} is not allowed to {what}. You can allow it on {name}'{s} page in the Library.\"))\n        .with_detail(json!({ \"capability\": capability }))");
    const contract = readFileSync(join(repo, "crates/mini-contract/src/lib.rs"), "utf8");
    expect(contract).toContain(`pub const AUTO_GRANTED: &[&str] = &[${AUTO_GRANTED.map((c) => `"${c}"`).join(", ")}];`);
    const words = [...(/pub fn capability_use[\s\S]*?_ => return None/.exec(contract)?.[0] ?? "").matchAll(/"([^"]+)" => "([^"]+)"/g)];
    expect(words.map((m) => m[1]).sort()).toEqual([...CAPABILITY_IDS].sort());
    for (const [, id, said] of words) expect(notAllowedText("Tally", id ?? "")).toBe(`Tally is not allowed to ${said}. You can allow it on Tally's page in the Library.`);
    expect(notAllowedText("Habits", "schedule")).toBe("Habits is not allowed to use reminders and schedules. You can allow it on Habits' page in the Library.");
    expect(contract).toMatch(/ErrorCode::CapabilityNotDeclared\s*\|\s*ErrorCode::CapabilityNotGranted\s*\|[^=]*=> 403/);
  });

  it("storage.kv needs no grant once declared, as in the host", async () => {
    const host = createTestHost({ manifest, grants: [] });
    host.revoke("storage.kv");
    expect((await worker["tally.add.v1"]({ n: 1 }, host.ctx)).total).toBe(1);
    const bare = createTestHost({ capabilities: [] });
    await expect(bare.ctx.cap("storage.kv", "get", { key: "a" })).rejects.toMatchObject({ code: "capability_not_declared", message: "Test app did not declare storage.kv in its manifest." });
  });

  it("without a manifest the app declares storage.kv and what `caps` answers", async () => {
    const host = createTestHost({ caps: { "net.fetch": (op, args) => ({ op, url: args.url }) } });
    expect(await host.ctx.cap("net.fetch", "request", { url: "u" })).toEqual({ op: "request", url: "u" });
    expect(await host.ctx.cap("storage.kv", "get", { key: "a" })).toEqual({ value: null });
    const declaredOnly = createTestHost({ capabilities: ["model"] });
    await expect(declaredOnly.ctx.cap("model", "complete", {})).rejects.toThrow(/test host has no answer for model/);
  });

  it("records action calls and answers them from `actions`", async () => {
    const host = createTestHost({ manifest: { ...manifest, capabilities: [...manifest.capabilities, { id: "actions.invoke" }] }, actions: { "notes.create.v1": (input) => ({ id: `n:${input.text}` }) } });
    expect(await worker["tally.share.v1"]({}, host.ctx)).toEqual({ id: "n:Total shared" });
    expect(host.invoked).toEqual([{ action: "notes.create.v1", input: { text: "Total shared" }, at: host.clock.now() }]);
    const none = createTestHost({ manifest });
    await expect(worker["tally.share.v1"]({}, none.ctx)).rejects.toMatchObject({ code: "not_found", message: "No installed app provides notes.create.v1 here." });
    expect(none.invoked).toHaveLength(1);
  });

  it("has a clock the test moves, which Date follows only while installed", async () => {
    const start = Date.UTC(2026, 2, 29, 0, 59);
    const host = createTestHost({ manifest, now: start });
    const realNow = Date.now();
    expect((await worker["tally.add.v1"]({ n: 1 }, host.ctx)).at).toBeGreaterThanOrEqual(realNow);
    const restore = host.clock.install();
    try {
      expect((await worker["tally.add.v1"]({ n: 1 }, host.ctx)).at).toBe(start);
      host.clock.advance(60_000);
      expect(Date.now()).toBe(start + 60_000);
      expect(new Date().toISOString()).toBe("2026-03-29T01:00:00.000Z");
      expect(new Date(0).getTime()).toBe(0);
      expect(new Date(2020, 0, 2).getFullYear()).toBe(2020);
      expect(new Date() instanceof Date).toBe(true);
      host.clock.set(new Date("2027-01-01T00:00:00Z"));
      expect(host.clock.now()).toBe(Date.UTC(2027, 0, 1));
      expect(host.calls.at(-1)?.at).toBe(start);
    } finally { restore(); }
    expect(Math.abs(Date.now() - realNow)).toBeLessThan(60_000);
  });

  it("keeps each workspace's storage apart and lets a second caller share the host", async () => {
    const host = createTestHost({ manifest });
    const other = host.ctxFor({ context: { workspace: "local:ws_2" }, actor: { kind: "agent", agentId: "a1" } as never, task: "run_1" });
    await worker["tally.add.v1"]({ n: 4 }, host.ctx);
    expect((await worker["tally.add.v1"]({ n: 1 }, other)).total).toBe(1);
    expect(host.kv.get("total")).toBe(4);
    expect(host.kvFor("local:ws_2").get("total")).toBe(1);
    expect(other.task).toBe("run_1");
    expect("task" in host.ctx).toBe(false);
    expect((await host.run<{ total: number }>(worker, "tally.add.v1", { n: 1 }, { context: { workspace: "local:ws_2" } })).total).toBe(2);
  });
});

describe("the test host's storage.kv behaves as the host's (crates/mini-caps/src/kv.rs)", () => {
  const kv = (host = createTestHost()) => ({ host, call: <T = unknown>(op: string, args?: unknown) => host.ctx.cap<T>("storage.kv", op, args) });

  it("stores JSON copies, lists in key order and reads in bulk", async () => {
    const { host, call } = kv();
    const value = { a: [1, { b: undefined, c: new Date(0) }] };
    expect(await call("set", { key: "b:1", value })).toEqual({ ok: true });
    value.a.length = 0;
    expect(await call("get", { key: "b:1" })).toEqual({ value: { a: [1, { c: "1970-01-01T00:00:00.000Z" }] } });
    await call("set", { key: "a:1" });
    expect(host.kv.get("a:1")).toBeNull();
    expect(await call("setMany", { entries: { "b:0": 0, "c:1": "x" } })).toEqual({ ok: true, count: 2 });
    expect(await call("list", { prefix: "b:" })).toEqual({ keys: ["b:0", "b:1"] });
    expect(await call("list")).toEqual({ keys: ["a:1", "b:0", "b:1", "c:1"] });
    expect(await call("getMany", { keys: ["c:1", "nope", "a:1"] })).toEqual({ values: { "c:1": "x", "a:1": null } });
    expect((await call<{ entries: unknown[] }>("getPrefix", { prefix: "b:", limit: 1 })).entries).toEqual([{ key: "b:0", value: 0 }]);
    expect((await call<{ entries: unknown[] }>("getPrefix", {})).entries).toHaveLength(4);
    expect(await call("deleteMany", { keys: ["b:0", "nope"] })).toEqual({ ok: true, deleted: 1 });
    expect(await call("delete", { key: "b:1" })).toEqual({ ok: true });
    expect([...host.kv.keys()].sort()).toEqual(["a:1", "c:1"]);
  });

  it("swaps only when what is stored is what was expected", async () => {
    const { host, call } = kv(createTestHost({ kv: { k: { a: 1, b: 2 } } }));
    expect(await call("compareExchange", { key: "k", expected: { present: false }, replacement: { present: true, value: 1 } })).toEqual({ swapped: false });
    expect(await call("compareExchange", { key: "k", expected: { present: true, value: { b: 2, a: 1 } }, replacement: { present: true, value: 1 } })).toEqual({ swapped: true });
    expect(await call("compareExchange", { key: "k", expected: { present: true, value: 1 }, replacement: { present: false } })).toEqual({ swapped: true });
    expect(host.kv.has("k")).toBe(false);
    await expect(call("compareExchange", { key: "k", expected: { present: true }, replacement: { present: false } })).rejects.toMatchObject({ code: "invalid_input", message: "invalid expected wrapper" });

    host.kv.set("x", null);
    const batch = { checks: { x: { present: true, value: null }, y: { present: false } }, entries: { y: 1 }, deleteKeys: ["x"] };
    expect(await call("compareExchangeMany", batch)).toEqual({ swapped: true });
    expect([...host.kv]).toEqual([["y", 1]]);
    expect(await call("compareExchangeMany", batch)).toEqual({ swapped: false });
    expect([...host.kv]).toEqual([["y", 1]]);
    await expect(call("compareExchangeMany", { checks: {}, deleteKeys: Array(501).fill("k") })).rejects.toThrow("a conditional batch may name at most 500 keys");
  });

  it("refuses a conditional batch over the host's 4 MiB, counted as the host counts it (pinned to the host's source)", async () => {
    const { host, call } = kv();
    const MIB = 1024 * 1024;
    const text = (rawBytes: number) => "x".repeat(rawBytes - 2); // a string is stored with its two quotes
    // The host's count: 64, then key + value + 8 per entry, key + value + 32 per check (4 for an absent value), key + 4 per delete.
    const fits = { checks: { k: { present: false } }, entries: { a: text(MIB), b: text(MIB), c: text(MIB), d: text(MIB - 64 - 4 * 9 - (1 + 4 + 32) - (1 + 4)) }, deleteKeys: ["z"] };
    expect(await call("compareExchangeMany", fits)).toEqual({ swapped: true });
    expect(host.kv.size).toBe(4);
    host.kv.clear();
    const over = { ...fits, deleteKeys: ["zz"] };
    await expect(call("compareExchangeMany", over)).rejects.toMatchObject({ code: "invalid_input", message: "a conditional batch may be at most 4 MiB" });
    expect(host.kv.size).toBe(0); // a refused batch writes nothing
    // What a check expects counts too, and the limit is asked before the checks are compared.
    const value = text(MIB);
    for (const key of ["a", "b", "c", "d"]) host.kv.set(key, "old");
    await expect(call("compareExchangeMany", { checks: { a: { present: true, value }, b: { present: true, value }, c: { present: true, value }, d: { present: true, value } } })).rejects.toThrow("a conditional batch may be at most 4 MiB");
    await expect(call("compareExchangeMany", { checks: { a: { present: true, value: text(MIB + 1) } } })).rejects.toThrow("value is larger than 1 MB");
    const source = readFileSync(join(repo, "crates/mini-caps/src/kv.rs"), "utf8");
    for (const words of [
      "const MAX_BATCH_BYTES: usize = 4 * 1024 * 1024;",
      "let mut approx_bytes = 64usize;",
      "let val_len = expected.as_ref().map_or(4, json_byte_len);",
      "if val_len > MAX_VALUE_BYTES {\n                return Err(MiniError::invalid(\"value is larger than 1 MB\"));",
      "approx_bytes = approx_bytes.saturating_add(key.len() + val_len + 32);",
      "approx_bytes = approx_bytes.saturating_add(key.len() + raw.len() + 8);",
      "approx_bytes = approx_bytes.saturating_add(key.len() + 4);",
      "if approx_bytes > MAX_BATCH_BYTES {\n        return Err(MiniError::invalid(\"a conditional batch may be at most 4 MiB\"));",
    ]) expect(source).toContain(words);
  });

  it("refuses what the host refuses, with the host's code and words", async () => {
    const { host, call } = kv();
    await expect(call("set", { key: "big", value: "x".repeat(1024 * 1024) })).rejects.toMatchObject({ code: "invalid_input", message: "value is larger than 1 MB", detail: { size: 1024 * 1024 + 2 } });
    await expect(call("set", { key: "", value: 1 })).rejects.toThrow("`key` must be 1–512 bytes");
    await expect(call("get", { key: "k".repeat(513) })).rejects.toThrow("`key` must be 1–512 bytes");
    await expect(call("getMany", { keys: Array(501).fill("k") })).rejects.toThrow("`keys` may contain at most 500 items");
    await expect(call("setMany", { entries: { ok: 1, bad: "x".repeat(1024 * 1024) } })).rejects.toThrow("value is larger than 1 MB");
    expect(host.kv.size).toBe(0); // a refused batch writes nothing
    await expect(call("rename", {})).rejects.toMatchObject({ code: "invalid_input", message: "storage.kv has no operation `rename`" });
    await expect(call("getGuarded", { key: "a" })).rejects.toThrow("storage.kv requires expectedWorkspace");
    await expect(call("set", { key: "a", value: 1, expectedWorkspace: "local:other" })).rejects.toThrow("storage.kv workspace changed; retry in the original workspace");
    expect(await call("setGuarded", { key: "a", value: 1, expectedWorkspace: "local:ws_1" })).toEqual({ ok: true });
    const old = kv(createTestHost({ kvWithout: ["compareExchangeMany"] }));
    await expect(old.call("compareExchangeMany", { checks: {} })).rejects.toMatchObject({ code: "invalid_input", message: "storage.kv has no operation `compareExchangeMany`" });
    const source = readFileSync(join(repo, "crates/mini-caps/src/kv.rs"), "utf8");
    for (const words of ["value is larger than 1 MB", "storage.kv requires expectedWorkspace", "storage.kv workspace changed; retry in the original workspace", "a conditional batch may name at most 500 keys", "`keys` may contain at most 500 items"]) expect(source).toContain(words);
    const list = /fn ops\(&self\)[\s\S]*?&\[\s*("[\s\S]*?)\]/.exec(source)?.[1] ?? "";
    const ops = [...list.matchAll(/"(\w+)"/g)].map((m) => String(m[1]));
    expect(ops).toHaveLength(14);
    for (const op of ops) expect(String(await call(op, {}).catch((e) => e.message)), op).not.toMatch(/has no operation/);
  });
});

describe("the package", () => {
  const pkg = JSON.parse(readFileSync(join(here, "../package.json"), "utf8"));
  it("exports the test host as @mini/sdk/testing, code and types", () => {
    expect(pkg.exports["./testing"]).toEqual({ types: "./src/testing.ts", default: "./src/testing.ts" });
  });
  it("keeps it out of everything an app ships: no other SDK module imports it", () => {
    const src = join(here, "../src");
    const importers = readdirSync(src).filter((f) => f !== "testing.ts" && /\.tsx?$/.test(f) && /from\s+["']\.\/testing(\.ts)?["']|import\(["']\.\/testing/.test(readFileSync(join(src, f), "utf8")));
    expect(importers).toEqual([]);
    const own = readFileSync(join(src, "testing.ts"), "utf8").match(/from "([^"]+)"/g);
    expect(own).toEqual(['from "@mini/types"', 'from "./errors"', 'from "./worker"']); // nothing from a test runner or Node
  });
});

describe("calling another app's action", () => {
  const events = { "schedule.events.list.v1": () => ({ events: [] }) };
  const manifest = (invoke?: object) => ({ name: "Standup", actions: [{ id: "standup.own.v1" }], capabilities: [{ id: "storage.kv" }, ...(invoke ? [{ id: "actions.invoke", ...invoke }] : [])] });
  const call = (options: Parameters<typeof createTestHost>[0], action = "schedule.events.list.v1") => createTestHost({ actions: events, ...options }).ctx.invoke(action, {});

  it("goes through when the manifest allows it, by its id or by the end of it", async () => {
    await expect(call({ manifest: manifest({}) })).resolves.toEqual({ events: [] });
    await expect(call({ manifest: manifest({ actions: ["schedule.events.list.v1"] }) })).resolves.toEqual({ events: [] });
    await expect(call({ manifest: manifest({ actions: ["*.events.list.v1"] }) })).resolves.toEqual({ events: [] });
    await expect(call({})).resolves.toEqual({ events: [] });
  });
  it("fails as in Mini when it is not declared, not allowed or not on the list", async () => {
    await expect(call({ manifest: manifest() })).rejects.toMatchObject({ code: "capability_not_declared", message: "Standup did not declare actions.invoke in its manifest." });
    await expect(call({ manifest: manifest({}), grants: [] })).rejects.toMatchObject({ code: "capability_not_granted", message: "Standup has not been allowed to use actions.invoke." });
    await expect(call({ manifest: manifest({ actions: ["notes.create.v1"] }) })).rejects.toMatchObject({ code: "forbidden", detail: { reason: "action_not_declared" } });
  });
  it("needs nothing for the app's own actions, and still says when no app answers", async () => {
    await expect(call({ manifest: manifest(), actions: { "standup.own.v1": () => 1 } }, "standup.own.v1")).resolves.toBe(1);
    await expect(call({ manifest: manifest() }, "notes.create.v1")).rejects.toMatchObject({ code: "not_found" });
  });
});
