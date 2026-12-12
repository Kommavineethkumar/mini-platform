// @vitest-environment happy-dom
// Customs, the real crossing (moonshots.html#customs; LABS-BUILT.md "Customs"): with the lab on, the customs note's press
// asks Mini to take the question to the other Room (`mini.ui.askInRoom`, bridge `room.ask`). The Agent never switches
// anything itself: Mini shows its own card, and only the person's press there moves the window and hands the question to
// the Agent in that Room, which starts a new chat with it as a draft and sends nothing. When Mini refuses, or the lab is
// off, the note falls back to copying.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crossingAskLabel, crossingAskedText, crossingRefusedText } from "../src/core/memory";
import { parseLaunch } from "../src/core/launch";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";

const QUESTION = "What was the last quote we gave them, and for how many seats?";
const ATLAS_REPLY = "Atlas pays for 400 seats at 12% off; the Birch side is kept in Client Birch.";
type Answer = { ok: true } | { ok: false; reason: "declined" | "refused" | "busy" | "failed" };

function makeController(o: { room?: { id: string; name: string } | null; answer?: Answer | (() => Promise<Answer>); noHelper?: boolean } = {}) {
  const kv = new Map<string, unknown>();
  const commands: ((cmd: { name: string; args?: unknown }) => void)[] = [];
  const askInRoom = vi.fn(async () => (typeof o.answer === "function" ? o.answer() : o.answer ?? { ok: true }));
  const mini = {
    context: { workspace: "w" }, settings: {}, room: o.room === undefined ? { id: "rm_atlas001", name: "Client Atlas" } : o.room,
    on: (type: string, cb: (cmd: { name: string; args?: unknown }) => void) => { if (type === "command") commands.push(cb); return () => {}; },
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView: vi.fn(), ...(o.noHelper ? {} : { askInRoom }) },
    invoke: vi.fn(async () => ({ status: "ok", output: {} })),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  const command = (name: string, args: unknown) => commands.forEach((cb) => cb({ name, args }));
  return { c, mini, askInRoom, command };
}

function stopStep(): Step {
  return { id: "step_1", kind: "tool", action: "agent.memory.recall.v1", title: "Recall", status: "ok", startedAt: 1, input: { query: "Birch last quote" }, output: { text: "Customs: kept in another room (Client Birch)." }, customs: { room: "rm_birch001", roomName: "Client Birch", itemId: "m_b" } };
}
function atlasRun(): Run {
  return {
    id: "run_1", conversationId: "c1", title: "t", prompt: QUESTION, origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10,
    steps: [stopStep()], segments: [{ type: "text", text: ATLAS_REPLY }], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [],
    context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" },
  } as unknown as Run;
}

let clipboard: string[];
beforeEach(() => {
  clipboard = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { clipboard.push(t); } } });
});

async function opened(o: Parameters<typeof makeController>[0] = {}) {
  const k = makeController(o);
  k.c.set({ runs: { run_1: atlasRun() } });
  expect(await k.c.openCrossing("run_1", "step_1")).toBe(true);
  return k;
}

describe("asking Mini to take the question across", () => {
  it("sends only the Room and the edited question, and on Mini's yes says it waits there unsent; nothing copied, run or sent here", async () => {
    const { c, mini, askInRoom } = await opened();
    expect(c.canAskAcross()).toBe(true);
    const send = vi.spyOn(c, "send");
    c.editCrossing("What was Birch's last quote, and for how many seats?\u0007");
    expect(await c.crossOver()).toBe(true);
    expect(askInRoom).toHaveBeenCalledTimes(1);
    expect(askInRoom).toHaveBeenCalledWith("rm_birch001", "What was Birch's last quote, and for how many seats?");
    expect(JSON.stringify(askInRoom.mock.calls)).not.toContain("400 seats");
    expect(c.state.customsCrossing).toMatchObject({ state: "asked" });
    expect(c.crossingDone()).toBe(crossingAskedText({ roomName: "Client Birch" }));
    expect(clipboard).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(mini.ui.openView).not.toHaveBeenCalled();
    expect(mini.invoke).not.toHaveBeenCalled();
  });

  it("holds the note while Mini's card is up: no second ask, no edits", async () => {
    let answer!: (a: Answer) => void;
    const { c, askInRoom } = await opened({ answer: () => new Promise<Answer>((r) => { answer = r; }) });
    const first = c.crossOver();
    await Promise.resolve();
    expect(c.state.customsCrossing?.state).toBe("asking");
    expect(await c.crossOver()).toBe(false);
    c.editCrossing("changed");
    expect(c.state.customsCrossing?.text).toBe(QUESTION);
    answer({ ok: true });
    expect(await first).toBe(true);
    expect(askInRoom).toHaveBeenCalledTimes(1);
  });

  it("a Cancel on Mini's card leaves the note as it was; a busy card says so", async () => {
    const declined = await opened({ answer: { ok: false, reason: "declined" } });
    expect(await declined.c.crossOver()).toBe(false);
    expect(declined.c.state.customsCrossing).toMatchObject({ state: "editing", declined: true, text: QUESTION });
    expect(declined.c.canAskAcross()).toBe(true); // they may ask again
    const busy = await opened({ answer: { ok: false, reason: "busy" } });
    expect(await busy.c.crossOver()).toBe(false);
    expect(busy.c.state.customsCrossing).toMatchObject({ state: "failed", error: "Mini is already asking about another room. Answer that first." });
  });

  it("falls back to copying when Mini refuses or fails, and then only copies", async () => {
    for (const reason of ["refused", "failed"] as const) {
      const { c, askInRoom } = await opened({ answer: { ok: false, reason } });
      expect(await c.crossOver()).toBe(false);
      expect(c.state.customsCrossing).toMatchObject({ state: "editing", noAsk: true, error: crossingRefusedText({ roomName: "Client Birch" }) });
      expect(c.canAskAcross()).toBe(false);
      c.editCrossing("Edited after the refusal");
      expect(c.state.customsCrossing?.noAsk).toBe(true);
      expect(await c.crossOver()).toBe(true);
      expect(clipboard.at(-1)).toBe("Edited after the refusal");
      expect(askInRoom).toHaveBeenCalledTimes(1);
    }
  });

  it("with the lab off (no Room from Mini) or an older SDK, the press copies and never asks", async () => {
    for (const o of [{ room: null }, { noHelper: true }]) {
      const { c, askInRoom } = await opened(o);
      expect(c.canAskAcross()).toBe(false);
      expect(await c.crossOver()).toBe(true);
      expect(c.state.customsCrossing?.state).toBe("copied");
      expect(askInRoom).not.toHaveBeenCalled();
    }
    expect(clipboard).toEqual([QUESTION, QUESTION]);
  });

  it("Copy stays at hand beside the ask", async () => {
    const { c, askInRoom } = await opened();
    expect(await c.copyCrossing()).toBe(true);
    expect(clipboard).toEqual([QUESTION]);
    expect(askInRoom).not.toHaveBeenCalled();
  });
});

describe("the Agent in the other Room", () => {
  it("never sends a customs hand-off, whatever its params say", () => {
    expect(parseLaunch({ prefill: QUESTION, source: "customs", send: true })).toMatchObject({ prefill: QUESTION, send: false, source: "customs" });
  });

  it("takes the question as a draft in a new chat: the chat on screen gets nothing and nothing is sent", async () => {
    const { c, command } = makeController();
    c.watchHandoffs();
    c.set({ conv: { id: "c_atlas", title: "Atlas pricing" } as never, attachments: [{ kind: "text", label: "Atlas notes", text: "Atlas pays 12% off" }] });
    const send = vi.spyOn(c, "send");
    command("view.params", { params: { prefill: QUESTION, source: "customs" } });
    expect(c.state.conv).toBeUndefined();
    expect(c.state.prefill?.text).toBe(QUESTION);
    expect(JSON.stringify(c.state.attachments)).not.toContain("12% off");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("the customs note with the crossing", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });

  const fakeCtl = (crossing: object, canAsk = true) => ({
    state: { runs: { run_1: { id: "run_1", steps: [stopStep()] } }, customs: {}, customsCrossing: crossing },
    bringAcross: vi.fn(), openCrossing: vi.fn(async () => true), editCrossing: vi.fn(), crossOver: vi.fn(async () => true), copyCrossing: vi.fn(async () => true), closeCrossing: vi.fn(),
    canAskAcross: vi.fn(() => canAsk),
  });
  const base = { runId: "run_1", stepId: "step_1", room: "rm_birch001", roomName: "Client Birch", text: QUESTION };
  const buttons = () => [...root.querySelectorAll(".customs-note button")] as HTMLButtonElement[];

  it("offers Ask in Client Birch first, with Copy and Cancel beside it", async () => {
    const c = fakeCtl({ ...base, state: "editing" });
    await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
    // Round fifty-nine: "Start fresh in Client Birch" sits beside them (test/customs-arrival.test.tsx).
    expect(buttons().map((b) => b.textContent)).toEqual([crossingAskLabel({ roomName: "Client Birch" }), "Copy", "Start fresh in Client Birch", "Cancel"]);
    expect(root.querySelector(".customs-note")!.textContent).toContain("Mini asks you before it opens Client Birch.");
    await act(() => buttons()[0]!.click());
    expect(c.crossOver).toHaveBeenCalledTimes(1);
    await act(() => buttons()[1]!.click());
    expect(c.copyCrossing).toHaveBeenCalledTimes(1);
  });

  it("while Mini's card is up, holds every button and points to the card", async () => {
    const c = fakeCtl({ ...base, state: "asking" });
    await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
    expect(buttons().every((b) => b.disabled)).toBe(true);
    expect(root.querySelector(".customs-note [role=status]")!.textContent).toBe("Answer Mini's card to go to Client Birch.");
  });

  it("once asked, says the question waits there unsent and offers Done", async () => {
    const c = fakeCtl({ ...base, state: "asked" });
    await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
    expect(root.querySelector(".customs-note [role=status]")!.textContent).toBe(crossingAskedText({ roomName: "Client Birch" }));
    expect(buttons().map((b) => b.textContent)).toEqual(["Done"]);
  });

  it("after a refusal, offers copying only and says why", async () => {
    const c = fakeCtl({ ...base, state: "editing", noAsk: true, error: crossingRefusedText({ roomName: "Client Birch" }) }, false);
    await act(() => render(<StepRow step={stopStep()} c={c as never} />, root));
    expect(buttons().map((b) => b.textContent)).toEqual(["Copy for Client Birch", "Cancel"]);
    expect(root.querySelector(".customs-note")!.textContent).toContain("Mini could not open Client Birch from here.");
  });
});
