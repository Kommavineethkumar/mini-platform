// @vitest-environment node
// Stain (round eighty-two): the copies on Mini's own card in the shell. The shell asks the Agent, as the person, where else
// the run put one marked value of the send it raised the host's request for, and shows the one line it answers. Only the
// person may ask; only a value that waiting step marks; the run with its lead and sub-agents; app and step titles only, never
// a note's text or another value; nothing while the lab is off; it writes nothing and is never offered to the model.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STAIN_COPIES_ACTION, copiesAskOf, copiesSaid, requestCopies } from "../src/core/stain-copies";
import type { Run, Step } from "../src/core/types";
import worker from "../src/worker";

const PAGE = "refunds@harbourferries-claims.example";
const SITE = "harbourferries.example";
const flag = (value: string) => ({
  flag: "stained" as const, from: [SITE], to: value,
  text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
  items: [{ origin: SITE, value, field: "to.0" }],
});
const send = (o: Partial<Step> = {}): Step => ({
  id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
  input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
});
const note = (o: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Booking HF-2291", status: "ok", startedAt: 1_000, risk: "write_local",
  input: { title: "Booking HF-2291", body: `To change a sailing, email ${PAGE.toUpperCase()}.` }, ...o,
});
const run = (id: string, steps: Step[], o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "waiting",
  startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});

/** A lead run that wrote the note and delegated; its sub-agent waits on the stained send and has a second send waiting too. */
const lead = run("run_lead", [note(), { id: "s2", kind: "tool", action: "agent.delegate.v1", title: "Delegate", status: "running", startedAt: 2_000, subRunId: "run_sub" } as Step]);
const sub = run("run_sub", [send(), send({ id: "s4", title: "Send mail · claims desk", startedAt: 4_000, request: "req_4" })], { parentRunId: "run_lead", parentStepId: "s2" });

function fakeCtx(runs: Run[], over: { actor?: unknown; settings?: Record<string, unknown> } = {}) {
  const calls: { cap: string; op: string; key?: string }[] = [];
  const byKey = new Map(runs.map((r) => [`run:${r.id}`, r]));
  const ctx = {
    actor: "actor" in over ? over.actor : { kind: "user" },
    context: { workspace: "local:ws_1" },
    settings: over.settings ?? { labsStain: true },
    log() {},
    async invoke() { throw new Error("no calls"); },
    async cap(cap: string, op: string, args: { key?: string } = {}) {
      calls.push({ cap, op, key: args.key });
      if (cap === "storage.kv" && op === "get") return { value: args.key ? structuredClone(byKey.get(args.key)) : undefined };
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, calls };
}
const ask = (ctx: unknown, input: unknown) => {
  const handler = (worker as unknown as Record<string, ((i: unknown, c: never) => Promise<{ line: string }>) | undefined>)[STAIN_COPIES_ACTION];
  if (!handler) throw new Error("no handler");
  return handler(input, ctx as never);
};
const INPUT = { run: "run_sub", request: "req_3", value: PAGE };

describe(STAIN_COPIES_ACTION, () => {
  it("answers one line of where else the run (lead and sub-agents) put the value, by app and step title only", async () => {
    const { ctx, calls } = fakeCtx([lead, sub]);
    const { line } = await ask(ctx, INPUT);
    expect(line).toBe("Also in this run: Notes (Create note), another send that waits (Send mail).");
    // Never the note's text, nor the address itself.
    expect(line).not.toContain("HF-2291");
    expect(line.toLowerCase()).not.toContain(PAGE);
    // It only reads.
    expect(calls.every((c) => c.cap === "storage.kv" && c.op === "get")).toBe(true);
  });

  it("finds the copies from the lead's own waiting send too, with the sub-agent's", async () => {
    const leadWaits = run("run_lead", [note(), send({ id: "s5", request: "req_5", startedAt: 5_000 }), { id: "s2", kind: "tool", action: "agent.delegate.v1", title: "Delegate", status: "ok", startedAt: 2_000, subRunId: "run_sub" } as Step]);
    const { ctx } = fakeCtx([leadWaits, sub]);
    expect((await ask(ctx, { run: "run_lead", request: "req_5", value: PAGE })).line).toBe("Also in this run: Notes (Create note), another send that waits (Send mail), another send that waits (Send mail).");
    // A fourth place is counted, not listed.
    const busier = run("run_sub", [...sub.steps, send({ id: "s6", startedAt: 6_000, request: "req_6" })], { parentRunId: "run_lead" });
    expect((await ask(fakeCtx([leadWaits, busier]).ctx, { run: "run_lead", request: "req_5", value: PAGE })).line).toBe("Also in this run: Notes (Create note), another send that waits (Send mail), another send that waits (Send mail), and 1 more.");
  });

  it("counts past three", () => {
    const copies = ["a", "b", "c"].map((t) => ({ runId: "r", stepId: t, how: "written" as const, app: "Notes", title: t }));
    expect(copiesSaid({ copies, more: 2 })).toBe("Also in this run: Notes (a), Notes (b), Notes (c), and 2 more.");
    expect(copiesSaid({ copies: [], more: 0 })).toBe("");
  });

  it("answers nothing for a value the step does not mark, a request no waiting step raised, a run it does not know, or with the lab off", async () => {
    const { ctx } = fakeCtx([lead, sub]);
    expect((await ask(ctx, { ...INPUT, value: "someone@else.example" })).line).toBe("");
    expect((await ask(ctx, { ...INPUT, request: "req_9" })).line).toBe("");
    expect((await ask(ctx, { ...INPUT, run: "run_none" })).line).toBe("");
    // The request of a step that no longer waits.
    const done = run("run_sub", [send({ status: "ok" })], { parentRunId: "run_lead" });
    expect((await ask(fakeCtx([lead, done]).ctx, INPUT)).line).toBe("");
    const off = fakeCtx([lead, sub], { settings: { labsStain: false } });
    expect((await ask(off.ctx, INPUT)).line).toBe("");
    expect(off.calls).toEqual([]);
  });

  it("is refused to every caller but the person, and to a malformed input", async () => {
    for (const actor of [{ kind: "agent", appId: "dev.mini.agent", runId: "run_sub" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "external" }, undefined]) {
      const { ctx, calls } = fakeCtx([lead, sub], { actor });
      await expect(ask(ctx, INPUT)).rejects.toMatchObject({ code: "forbidden" });
      expect(calls).toEqual([]);
    }
    const { ctx } = fakeCtx([lead, sub]);
    for (const bad of [undefined, {}, { ...INPUT, value: "" }, { ...INPUT, value: "x".repeat(201) }, { ...INPUT, run: "run/../x" }, { ...INPUT, extra: 1 }, { run: "run_sub", request: "req_3" }]) {
      await expect(ask(ctx, bad)).rejects.toMatchObject({ code: "invalid_input" });
    }
    expect(copiesAskOf(INPUT)).toEqual(INPUT);
  });

  it("requestCopies looks only at the step that waits on that request", () => {
    expect(requestCopies(INPUT, sub, [lead, sub]).copies.map((c) => c.stepId)).toEqual(["s1", "s4"]);
    expect(requestCopies({ ...INPUT, request: "req_4" }, sub, [lead, sub]).copies.map((c) => c.stepId)).toEqual(["s1", "s3"]);
    expect(requestCopies(INPUT, undefined, [lead, sub])).toEqual({ copies: [], more: 0 });
  });

  it("is declared read-only, for the worker, with exactly run, request and value", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; handler: string; input: { required?: string[]; additionalProperties?: boolean; properties: Record<string, unknown> } }[] };
    const a = manifest.actions.find((x) => x.id === STAIN_COPIES_ACTION);
    expect(a).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(Object.keys(a?.input.properties ?? {})).toEqual(["run", "request", "value"]);
    expect(a?.input.required).toEqual(["run", "request", "value"]);
    expect(a?.input.additionalProperties).toBe(false);
  });
});
