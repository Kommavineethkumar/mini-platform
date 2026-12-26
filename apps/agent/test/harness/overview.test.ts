// Every setup and the work by them, together (core/harness/overview.ts): what one card says, what stays in the Agent, and who may ask.
import { describe, expect, it } from "vitest";
import { readOverview, type WorkRow } from "@mini/types/agentWork";
import { setForPerson } from "../../src/core/harness/app";
import { OWN_SETUPS } from "../../src/core/harness/builtin";
import { chatsShown, readTogether, workRow } from "../../src/core/harness/overview";
import { addNote, addReading, changeWork, fillIn, newWork, openWork } from "../../src/core/harness/work";
import { specOf } from "../../src/core/harness/builtin";
import type { WorkState } from "../../src/core/harness/types";
import { parseLaunch } from "../../src/core/launch";
import { runTurn } from "../../src/core/loop";
import { AgentStore } from "../../src/core/store";
import type { ConversationSummary, Run } from "../../src/core/types";
import worker from "../../src/worker";
import { FakePlatform, done, opts, text } from "../fake";

const PERF = OWN_SETUPS[0]!, SPEC = specOf(PERF.work!), setup = { id: PERF.id, name: PERF.name, spec: SPEC };
const conv = (o: Partial<ConversationSummary> = {}): ConversationSummary => ({ id: "c1", title: "Faster start", updatedAt: 5, lastRunId: "r1", lastStatus: "running", ...o });
const run = (o: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "c1", title: "t", prompt: "p", status: "running", startedAt: 1, mode: "ask", research: false, maxSteps: 25, steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, ...o }) as Run;
const asking = run({ status: "waiting", steps: [{ id: "s", kind: "tool", title: "Ask", status: "waiting", request: "q1", ask: { prompt: "Which  page?", choices: [{ id: "a", label: "Home" }, { id: "b", label: "Search" }], allowText: true } }] as never });
const worked = (): WorkState => {
  let w = fillIn(newWork(PERF.id, 1), SPEC, "targets", "Start under 200 ms");
  for (const [when, v] of [["before", 400], ["after", 300]] as const) w = addReading(w, "Start under 200 ms", { when, values: [v, v, v], unit: "ms", at: 1, run: "r1", step: "s1" })!.work;
  w = addNote(w, { id: "n1", kind: "choice", at: 1, run: "r1", about: "Icons", text: "Keep them in memory", options: [{ label: "Keep them in memory" }, { label: "Load them late" }] });
  return addNote(w, { id: "n2", kind: "saw", at: 1, run: "r1", text: "Icons are read twice" });
};

describe("one card", () => {
  it("says how the work stands, in the words the panel has", () => {
    const r = workRow(conv(), run({ steps: [{ id: "s", kind: "tool", title: "Read the profile", status: "running" }] as never }), worked(), setup);
    expect(r).toMatchObject({ chat: "c1", run: "r1", stands: "working", doing: "Read the profile", setup: { id: PERF.id, name: "Performance" } });
    expect(r.targets).toEqual([{ text: "Start under 200 ms", word: "Closer", tone: "ok", way: 0.5, line: "before 400 ms, now 300 ms", reads: "300 ms", from: "400 ms" }]);
    expect(r.ways).toEqual([{ id: "n1", about: "Icons", text: "Keep them in memory", others: ["Load them late"] }]);
    expect(r.found).toEqual(["Icons are read twice"]);
    expect(r.fill).toEqual([{ id: "targets", label: "Targets", text: "Start under 200 ms" }]);
  });
  it("has the open question with its choices", () => {
    expect(workRow(conv(), asking, undefined, undefined)).toMatchObject({ stands: "asks", ask: { request: "q1", prompt: "Which page?", choices: [{ id: "a", label: "Home" }, { id: "b", label: "Search" }], words: true } });
  });
  it("keeps everything a private task found in the Agent, its question too", () => {
    const r = workRow(conv(), asking, { ...worked(), closed: true, outcome: { text: "Secret words", met: [], left: ["More"], at: 1, run: "r1" } }, setup), all = JSON.stringify(r);
    expect(r).toMatchObject({ hidden: true, signs: [], ways: [], found: [], guesses: [], fill: [], ask: { elsewhere: true, choices: [] } });
    expect(r.targets).toEqual([{ text: "Start under 200 ms", word: "Not measured", tone: "none" }]);
    for (const no of ["Secret words", "Which", "Home", "300", "Icons"]) expect(all).not.toContain(no);
  });
  it("comes through the strict reader as it is, and junk does not", () => {
    const r = workRow(conv(), asking, worked(), setup);
    expect(readOverview({ setups: [], work: [r, { chat: "x" }, 4], gone: ["g", 1] })).toEqual({ setups: [], work: [r], gone: ["g"] });
    expect(readOverview({ work: [] })).toBeNull();
    expect(readOverview("no")).toBeNull();
  });
});

it("shows what is at work and what works by a setup, and what a board asks for however old it is", () => {
  const by = { id: PERF.id, name: "Performance" }, list = [conv({ id: "old", lastStatus: "done", updatedAt: 1 }), conv({ id: "live" }), conv({ id: "set", lastStatus: "done", setup: by }), conv({ id: "gone", archived: true, setup: by }), conv({ id: "bot", bot: true, lastStatus: "done" })];
  expect(chatsShown(list).map((c) => c.id)).toEqual(["live", "set"]);
  expect(chatsShown(list, ["old", "gone"]).map((c) => c.id)).toEqual(["live", "set", "old"]);
});

describe("read from what is kept", () => {
  const chat = async () => {
    const p = new FakePlatform({ actions: [], script: [[text("Hello."), done()]] });
    const r = await runTurn(p, { text: "Make the page fast", options: opts({ setup: PERF, typed: true, harness: { fill: { targets: "Under 200 ms" } } }) });
    return { p, id: r.conversation.id, store: new AgentStore(p.store) };
  };
  it("has every setup, and each chat with the one it works by", async () => {
    const { store, id } = await chat(), seen = await readTogether(store, store.kv, ["never"]);
    expect(seen.setups.map((s) => [s.name, s.from])).toEqual(OWN_SETUPS.map((s) => [s.name, "mini"]));
    expect(seen.setups[0]).toMatchObject({ about: SPEC.about, proposes: 0, learned: [] });
    expect(seen.work.map((w: WorkRow) => [w.chat, w.stands, w.setup?.name])).toEqual([[id, "done", "Performance"]]);
    expect(seen.gone).toEqual(["never"]);
    expect(JSON.stringify(seen)).not.toContain("Hello.");
  });
  it("lets the person turn a choice round and give time from outside the chat, and nothing the panel would not", async () => {
    const { store, id } = await chat();
    await changeWork(store.kv, id, PERF.id, 1, (w) => addNote(w, { id: "n1", kind: "choice", at: 1, run: "r", text: "A", options: [{ label: "B" }] }));
    expect(await setForPerson(store, id, { minutes: 5, choose: { id: "n1", to: "B" }, fill: { nope: "x" } }, 5)).toEqual({ ok: true });
    let w = (await openWork(store.kv, id))!;
    expect(w).toMatchObject({ minutes: 5 });
    expect(w.notes.find((n) => n.id === "n1")!.changed).toEqual({ to: "B", at: 5 });
    // Back to what it was, and no order of one's own.
    await setForPerson(store, id, { choose: { id: "n1", to: "A" } }, 6);
    await setForPerson(store, id, { choose: { id: "n1", to: "Delete it all" } }, 7);
    w = (await openWork(store.kv, id))!;
    expect(w.notes.find((n) => n.id === "n1")!.changed).toEqual({ to: "A", at: 6 });
    expect(await setForPerson(store, "never", { minutes: 5 }, 5)).toMatchObject({ ok: false });
  });
  it("answers the person and Canvas, and no other app or agent", async () => {
    const { p, id } = await chat(), act = worker as unknown as Record<string, (i: unknown, ctx: unknown) => Promise<unknown>>;
    const cap = async (name: string, op: string, a: { key: string; expected?: { present: boolean; value?: unknown }; replacement?: { present: boolean; value?: unknown } }) => {
      if (name !== "storage.kv") return {};
      if (op === "compareExchange") { const now = await p.store.get(a.key); if (JSON.stringify(now) !== JSON.stringify(a.expected?.present ? a.expected.value : undefined)) return { swapped: false }; await p.store.set(a.key, a.replacement?.value); return { swapped: true }; }
      if (op === "get") { const value = await p.store.get(a.key); return { value: value ?? null }; }
      return undefined;
    };
    const ctx = (actor: unknown) => ({ actor, settings: {}, kv: p.store, cap, context: { workspace: "w" } });
    for (const actor of [{ kind: "app", appId: "com.other.app" }, { kind: "agent", appId: "dev.mini.agent" }, undefined]) {
      await expect(act["agent.setups.overview.v1"]!({}, ctx(actor))).rejects.toMatchObject({ code: "denied" });
      await expect(act["agent.work.set.v1"]!({ chat: id, minutes: 1 }, ctx(actor))).rejects.toMatchObject({ code: "denied" });
    }
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.mini.canvas" }]) expect(await act["agent.setups.overview.v1"]!({}, ctx(actor))).toMatchObject({ work: [{ chat: id }] });
  });
});

it("starts a draft with a setup only when the host says Canvas sent it, and never sends it", () => {
  const data = { prompt: "Make it fast", chat: "new", bySetup: "mini-fix", send: true };
  expect(parseLaunch({ intent: "ask.agent", from: "dev.mini.canvas", data })).toMatchObject({ bySetup: "mini-fix", prefill: "Make it fast", send: false, chat: "new" });
  expect(parseLaunch({ intent: "ask.agent", from: "dev.mini.canvas", data: { ...data, prompt: "New task: Fix", blank: true } })).toMatchObject({ bySetup: "mini-fix", prefill: "" });
  expect(parseLaunch({ intent: "ask.agent", from: "com.other.app", data }).bySetup).toBeUndefined();
  expect(parseLaunch({ prompt: "x", bySetup: "mini-fix", source: "intent" }).bySetup).toBeUndefined();
});
