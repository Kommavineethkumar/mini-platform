// @vitest-environment happy-dom
// Customs, round fifty-nine: the fresh run in the far Room (moonshots.html#customs; core/customs-arrival.ts). The shell's
// hand-off for a crossing carries a one-time id and the Room it left; the Agent there uses the id once (a Room reopened
// later does not put the question back), says over the new chat where it came from and that only the question crossed,
// and the chat's runs record how it began. "Start fresh in <room>" asks Mini for an empty chat there, with nothing at all.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARRIVALS_KEY, CROSSINGS_KEY, MAX_CROSSINGS, arrivalLine, claimCrossing, cleanArrival, crossedLine, crossingOf, freshDoneText, freshLabel, readArrival, recordArrival } from "../src/core/customs-arrival";
import { carryingLines, carryingNotice, cleanCarrying } from "../src/core/customs-carried";
import { hasLaunch, parseLaunch } from "../src/core/launch";
import { runTurn } from "../src/core/loop";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { CustomsArrivalLine } from "../src/ui/CustomsCarrying";
import { StepRow } from "../src/ui/parts";
import { FakePlatform, done, opts, text } from "./fake";

const Q = "What was Birch's last quote, and for how many seats?";
const ID = "cx_abcdefghij012345";
const ID2 = "cx_zzzzzzzzzz999999";
const BIRCH = { id: "rm_birch001", name: "Client Birch" };

function memKv() {
  const m = new Map<string, unknown>();
  return { m, get: async <T,>(k: string) => m.get(k) as T | undefined, set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)) };
}

function makeController(o: { answer?: { ok: true } | { ok: false; reason: "declined" | "refused" | "busy" | "failed" } } = {}) {
  const kv = new Map<string, unknown>();
  const commands: ((cmd: { name: string; args?: unknown }) => void)[] = [];
  const askInRoom = vi.fn(async (..._a: unknown[]) => o.answer ?? { ok: true as const });
  const mini = {
    context: { workspace: "w" }, settings: {}, room: { id: "rm_atlas001", name: "Client Atlas" },
    on: (type: string, cb: (cmd: { name: string; args?: unknown }) => void) => { if (type === "command") commands.push(cb); return () => {}; },
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
    invoke: vi.fn(async () => ({ status: "ok", output: {} })),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  const command = (name: string, args: unknown) => { for (const cb of commands) cb({ name, args }); };
  return { c, mini, askInRoom, command };
}

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

describe("reading a crossing from the hand-off (pure)", () => {
  it("only from source customs, only with a well-formed id; counts the question's characters", () => {
    expect(crossingOf({ source: "customs", crossing: ID, from: "Client Atlas" }, Q)).toEqual({ id: ID, from: "Client Atlas", chars: [...Q].length, fresh: false });
    expect(crossingOf({ source: "cable", crossing: ID }, Q)).toBeUndefined();
    expect(crossingOf({ source: "customs", crossing: "cx_short" }, Q)).toBeUndefined();
    expect(crossingOf({ source: "customs", crossing: ID, from: "Client\u0000 Atlas‮" }, Q)?.from).toBe("Client Atlas");
    expect(crossingOf({ source: "customs", crossing: ID }, Q)).not.toHaveProperty("from");
  });

  it("a fresh start carries nothing at all, whatever else the params say, and is still never sent", () => {
    const l = parseLaunch({ source: "customs", crossing: ID, fresh: true, prefill: Q, attachments: [{ kind: "text", text: "Atlas pays 12% off" }], send: true });
    expect(l).toMatchObject({ prefill: "", attachments: [], send: false, crossing: { id: ID, chars: 0, fresh: true } });
    expect(hasLaunch(l)).toBe(true);
    expect(hasLaunch(parseLaunch({ source: "customs", fresh: true }))).toBe(false);
    expect(parseLaunch({ source: "customs", crossing: ID, prefill: Q, send: true })).toMatchObject({ prefill: Q, send: false, crossing: { id: ID, fresh: false } });
  });

  it("an arrival from a record: words cross with characters, a fresh start with none", () => {
    expect(cleanArrival({ from: "Client Atlas", chars: 42, fresh: false })).toEqual({ from: "Client Atlas", chars: 42, fresh: false });
    expect(cleanArrival({ chars: 0, fresh: false })).toBeUndefined();
    expect(cleanArrival({ chars: 9, fresh: true })).toEqual({ chars: 0, fresh: true });
    expect(cleanArrival({ chars: -1, fresh: false })).toBeUndefined();
    expect(cleanArrival({ chars: 1.5, fresh: false })).toBeUndefined();
    expect(cleanArrival("x")).toBeUndefined();
  });

  it("says where it came from in plain words", () => {
    expect(arrivalLine({ from: "Client Atlas", chars: 42, fresh: false })).toBe("Crossed from Client Atlas: only your question, 42 characters. This chat has read nothing else from there.");
    expect(arrivalLine({ chars: 0, fresh: true })).toBe("Started fresh from outside your rooms. Nothing crossed, not even your question.");
    expect(crossedLine({ from: "Client Atlas", chars: 1, fresh: false })).toBe("This chat began with your customs note from Client Atlas: 1 character, and nothing else from there.");
    expect(crossedLine({ from: "Client Atlas", chars: 0, fresh: true })).toBe("This chat began fresh from Client Atlas: nothing crossed.");
    expect(freshLabel({ roomName: "Client Birch" })).toBe("Start fresh in Client Birch");
    expect(freshDoneText({ roomName: "Client Birch" })).toContain("not even your question");
  });
});

describe("a crossing is used once", () => {
  it("the first claim wins, a second is refused, and the record stays bounded", async () => {
    const kv = memKv();
    expect(await claimCrossing(kv, ID)).toBe(true);
    expect(await claimCrossing(kv, ID)).toBe(false);
    for (let i = 0; i < MAX_CROSSINGS + 5; i++) await claimCrossing(kv, `cx_${String(i).padStart(16, "0")}`);
    expect((kv.m.get(CROSSINGS_KEY) as string[]).length).toBe(MAX_CROSSINGS);
  });

  it("a record that cannot be read still lets the question arrive, as a draft only", async () => {
    expect(await claimCrossing({ get: async () => { throw new Error("down"); }, set: async () => {} }, ID)).toBe(true);
  });

  it("a Room reopened with the same params opens as it would and puts nothing in the message box", async () => {
    const { c, command } = makeController();
    c.watchHandoffs();
    command("view.params", { params: { prefill: Q, source: "customs", crossing: ID, from: "Client Atlas" } });
    await settle();
    expect(c.state.prefill?.text).toBe(Q);
    expect(c.state.customsArrival).toEqual({ from: "Client Atlas", chars: [...Q].length, fresh: false });
    c.set({ prefill: undefined, customsArrival: undefined, conv: { id: "c_birch", title: "Birch" } as never });
    // The same hand-off again (the Room's saved arrangement reopened): nothing happens.
    expect(await c.claimArrival(parseLaunch({ prefill: Q, source: "customs", crossing: ID }))).toEqual(parseLaunch({}));
    command("view.params", { params: { prefill: Q, source: "customs", crossing: ID, from: "Client Atlas" } });
    await settle();
    expect(c.state.prefill).toBeUndefined();
    expect(c.state.customsArrival).toBeUndefined();
    expect(c.state.conv?.id).toBe("c_birch");
  });

  it("a fresh start opens an empty new chat: the chat on screen goes, nothing is put in the box or sent", async () => {
    const { c, command } = makeController();
    c.watchHandoffs();
    c.set({ conv: { id: "c_old", title: "Old" } as never, attachments: [{ kind: "text", label: "Atlas notes", text: "Atlas pays 12% off" }] });
    const send = vi.spyOn(c, "send");
    command("view.params", { params: { source: "customs", crossing: ID2, from: "Client Atlas", fresh: true } });
    await settle();
    expect(c.state.conv).toBeUndefined();
    expect(c.state.prefill).toBeUndefined();
    expect(JSON.stringify(c.state.attachments)).not.toContain("12% off");
    expect(c.state.customsArrival).toEqual({ from: "Client Atlas", chars: 0, fresh: true });
    expect(send).not.toHaveBeenCalled();
    // Leaving for another new chat drops the mark.
    c.newChat();
    expect(c.state.customsArrival).toBeUndefined();
  });
});

describe("the chat's runs record how it began", () => {
  it("the first run in a Room keeps the arrival on the chat, and the next run says it too, with no words", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()], [text("ok"), done()]] });
    const ctx = { room: BIRCH.id, roomName: BIRCH.name };
    const first = await runTurn(p, { text: Q, options: opts({ context: { ...ctx, customsCrossed: { from: "Client Atlas", chars: 51, fresh: false } } }) });
    expect(first.run.carrying?.crossed).toEqual({ from: "Client Atlas", chars: 51, fresh: false });
    expect(await readArrival(p.store, first.conversation.id)).toEqual({ from: "Client Atlas", chars: 51, fresh: false });
    const next = await runTurn(p, { text: "And the renewal date?", conversationId: first.conversation.id, options: opts({ context: ctx }) });
    expect(next.run.carrying?.crossed).toEqual({ from: "Client Atlas", chars: 51, fresh: false });
    const c = cleanCarrying(next.run.carrying);
    if (!c) throw new Error("missing carrying");
    expect(carryingLines(c).lines[0]).toEqual({ kind: "crossed", text: "This chat began with your customs note from Client Atlas: 51 characters, and nothing else from there." });
    expect(carryingNotice(c)).toContain("This chat started with only your note from Client Atlas.");
  });

  it("a chat begins once: a later claim does not change it, and a worker run cannot name one", async () => {
    const kv = memKv();
    await recordArrival(kv, "c1", { from: "Client Atlas", chars: 5, fresh: false });
    await recordArrival(kv, "c1", { from: "Elsewhere", chars: 0, fresh: true });
    expect(await readArrival(kv, "c1")).toEqual({ from: "Client Atlas", chars: 5, fresh: false });
    expect(Object.keys(kv.m.get(ARRIVALS_KEY) as object)).toEqual(["c1"]);
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const w = await runTurn(p, { text: "hi", options: opts({ origin: "worker", context: { room: BIRCH.id, roomName: BIRCH.name, customsCrossed: { from: "Client Atlas", chars: 5, fresh: false } } }) });
    expect(w.run.carrying?.crossed).toBeUndefined();
  });

  it("with no Room (the lab off) nothing is recorded", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const r = await runTurn(p, { text: Q, options: opts({ context: { customsCrossed: { from: "Client Atlas", chars: 5, fresh: false } } }) });
    expect(r.run.carrying).toBeUndefined();
    expect(await readArrival(p.store, r.conversation.id)).toBeUndefined();
  });
});

describe("Start fresh in the other Room", () => {
  const run = (): Run => ({
    id: "run_1", conversationId: "c1", title: "t", prompt: Q, origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10,
    steps: [stopStep()], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [],
    context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" },
  }) as unknown as Run;
  function stopStep(): Step {
    return { id: "step_1", kind: "tool", action: "agent.memory.recall.v1", title: "Recall", status: "ok", startedAt: 1, input: {}, output: {}, customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "m_b" } } as Step;
  }

  it("asks Mini for an empty chat there, with no words at all", async () => {
    const { c, askInRoom, mini } = makeController();
    c.set({ runs: { run_1: run() } });
    await c.openCrossing("run_1", "step_1");
    expect(await c.startFresh()).toBe(true);
    expect(askInRoom).toHaveBeenCalledWith(BIRCH.id, "", { fresh: true });
    expect(c.state.customsCrossing).toMatchObject({ state: "started", fresh: true });
    expect(mini.invoke).not.toHaveBeenCalled();
  });

  it("a Cancel on Mini's card leaves the note as it was", async () => {
    const { c } = makeController({ answer: { ok: false, reason: "declined" } });
    c.set({ runs: { run_1: run() } });
    await c.openCrossing("run_1", "step_1");
    expect(await c.startFresh()).toBe(false);
    expect(c.state.customsCrossing).toMatchObject({ state: "editing", declined: true, text: Q });
  });

  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });

  it("the customs note offers it beside Ask and Copy, and says what happened", async () => {
    const fake = (crossing: object) => ({
      state: { runs: { run_1: { id: "run_1", steps: [stopStep()] } }, customs: {}, customsCrossing: crossing },
      bringAcross: vi.fn(), openCrossing: vi.fn(async () => true), editCrossing: vi.fn(), crossOver: vi.fn(async () => true), copyCrossing: vi.fn(async () => true), closeCrossing: vi.fn(),
      startFresh: vi.fn(async () => true), canAskAcross: vi.fn(() => true),
    });
    const base = { runId: "run_1", stepId: "step_1", room: BIRCH.id, roomName: BIRCH.name, text: Q };
    const c = fake({ ...base, state: "editing" });
    await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
    const buttons = () => [...root.querySelectorAll(".customs-note button")] as HTMLButtonElement[];
    expect(buttons().map((b) => b.textContent)).toEqual(["Ask in Client Birch", "Copy", "Start fresh in Client Birch", "Cancel"]);
    await act(() => buttons()[2]?.click());
    expect(c.startFresh).toHaveBeenCalledTimes(1);
    const done2 = fake({ ...base, state: "started", fresh: true });
    await act(() => render(<StepRow step={stopStep()} c={done2 as never} />, root));
    expect(root.querySelector(".customs-note [role=status]")?.textContent).toBe(freshDoneText({ roomName: "Client Birch" }));
  });

  it("the arrival line over the new chat", async () => {
    await act(() => render(<CustomsArrivalLine arrival={{ from: "Client Atlas", chars: 0, fresh: true }} />, root));
    expect(root.textContent).toBe("Started fresh from Client Atlas. Nothing crossed, not even your question.");
  });
});
