// @vitest-environment happy-dom
// Customs, round thirteen (moonshots.html#customs; LABS-BUILT.md "Customs"): the assistant's own replies made in a Room's
// turns are walled like its tool results, and what was brought across can be sent back. A reply written in Room A (its
// words and reasoning) reaches a later run of the same chat in Room B only as a customs note naming A; the stop counts it
// and the same press brings it across. "Send it back to A" walls it in B again, with Undo; sending back never widens what
// a run reads, and only the person's press lets anything in.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { admittedFrom, bringKeptAcross, customsReplyNote, movedWords, sendBack, tagReply, tagResults, undoSendBack, walledHistory } from "../src/core/customs-results";
import { runTurn } from "../src/core/loop";
import { bringLabel, cleanStop, customsChipText, sendBackLabel } from "../src/core/memory";
import { AgentStore } from "../src/core/store";
import type { ContentBlock, Conversation, ModelMessage, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import { FakePlatform, done, opts, text, think } from "./fake";

const SECRET = "Birch renews at 48,000 on 1 March";
const inBirch = { context: { room: "rm_birch001", roomName: "Client Birch" } };
const inAtlas = { context: { room: "rm_atlas001", roomName: "Client Atlas" } };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const OTHER = { id: "rm_other001", name: "Client Other" };

const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));
const reads = (h: readonly ModelMessage[], room: string | undefined) => JSON.stringify(walledHistory(h, room).messages);

/** A chat with a Birch turn: a tool result and a reply (with reasoning) that repeats it. */
function birchChat(): ModelMessage[] {
  return [
    { role: "user", content: "What does the Birch contract say?" },
    { role: "assistant", content: tagReply<ContentBlock>([{ type: "thinking", thinking: "The page says 48,000", signature: "s" }, { type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: "https://birch.example" } }], BIRCH) },
    { role: "user", content: tagResults<ContentBlock>([{ type: "tool_result", toolUseId: "t1", content: SECRET }], BIRCH) },
    { role: "assistant", content: tagReply<ContentBlock>([{ type: "thinking", thinking: "Renewal is 48,000", signature: "s2" }, { type: "text", text: SECRET }], BIRCH) },
  ];
}

describe("replies carry their Room (pure)", () => {
  it("tags a turn's words and reasoning, not its tool calls, and nothing without a Room", () => {
    const blocks: ContentBlock[] = [{ type: "thinking", thinking: "x", signature: "s" }, { type: "text", text: "hi" }, { type: "tool_use", id: "t1", name: "n", input: {} }];
    const tagged = tagReply(blocks, BIRCH);
    expect(tagged[0]).toMatchObject({ type: "thinking", room: "rm_birch001", roomName: "Client Birch" });
    expect(tagged[1]).toEqual({ type: "text", text: "hi", room: "rm_birch001", roomName: "Client Birch" });
    expect(tagged[2]).toBe(blocks[2]);
    expect(tagReply(blocks, undefined)).toEqual(blocks);
  });

  it("holds back another Room's reply as a note naming the Room, drops its reasoning, and counts it", () => {
    const h = birchChat();
    const w = walledHistory(h, "rm_atlas001");
    const out = JSON.stringify(w.messages);
    expect(out).not.toContain("48,000");
    expect(out).not.toContain("rm_");
    expect(out).not.toContain("thinking");
    expect(out).toContain(customsReplyNote("Client Birch"));
    expect(w.rooms).toEqual([{ room: "rm_birch001", roomName: "Client Birch", count: 1, replies: 1 }]);
    // Every turn keeps a block: the tool-call turn keeps its (emptied) call.
    for (const m of w.messages) expect(typeof m.content === "string" || m.content.length > 0).toBe(true);
    // Its own Room and a run with no Room read it; tags still stripped.
    expect(reads(h, "rm_birch001")).toContain("48,000");
    expect(reads(h, undefined)).toContain("48,000");
    expect(reads(h, undefined)).not.toContain("rm_");
    // A summary every Room reads holds back replies too.
    expect(JSON.stringify(walledHistory(h, undefined, { hideAllTagged: true }).messages)).not.toContain("48,000");
  });

  it("words a stop that holds replies, reads it back from storage, and labels the presses", () => {
    expect(customsChipText({ kind: "results", roomName: "Client Birch", count: 0, replies: 1 })).toBe("1 reply written in Client Birch stays there. The agent did not see it.");
    expect(customsChipText({ kind: "results", roomName: "Client Birch", count: 2, replies: 1 })).toBe("2 tool results and 1 reply from Client Birch stay there. The agent did not see them.");
    expect(cleanStop({ kind: "results", room: "rm_birch001", itemId: "conv_1", count: 0, replies: 2 })).toEqual({ kind: "results", room: "rm_birch001", itemId: "conv_1", count: 0, replies: 2 });
    expect(cleanStop({ kind: "results", room: "rm_birch001", itemId: "conv_1", count: 0 })).toMatchObject({ count: 1 }); // nothing at all reads as one result, as before
    expect(cleanStop({ kind: "results", room: "rm_birch001", itemId: "conv_1", count: 1, replies: -3 })).not.toHaveProperty("replies");
    expect(bringLabel({ kind: "results", count: 0, replies: 1 })).toBe("Bring it into this room");
    expect(sendBackLabel({ kind: "results", count: 1, replies: 1, roomName: "Client Birch" })).toBe("Send them back to Client Birch");
    expect(sendBackLabel({ kind: "results", count: 0, replies: 1 })).toBe("Send it back");
    expect(movedWords({ results: 1, replies: 2 })).toBe("1 tool result and 2 replies");
  });
});

describe("bringing across and sending back (pure)", () => {
  it("brings results and replies in on the press, sends them back, and Undo restores exactly that press", () => {
    const h = birchChat();
    expect(bringKeptAcross([h], "rm_birch001", ATLAS, 10)).toEqual({ results: 1, replies: 1 });
    expect(reads(h, "rm_atlas001")).toContain("48,000");
    expect(admittedFrom(h, "rm_birch001", "rm_atlas001")).toBe(true);
    // Also let into a third Room, which sending back from Atlas leaves alone.
    bringKeptAcross([h], "rm_birch001", OTHER, 11);
    expect(sendBack([h], "rm_birch001", "rm_atlas001", 20)).toEqual({ results: 1, replies: 1 });
    expect(reads(h, "rm_atlas001")).not.toContain("48,000");
    expect(reads(h, "rm_other001")).toContain("48,000");
    expect(reads(h, "rm_birch001")).toContain("48,000"); // still in its own Room
    expect(admittedFrom(h, "rm_birch001", "rm_atlas001")).toBe(false);
    expect(sendBack([h], "rm_birch001", "rm_atlas001", 21)).toEqual({ results: 0, replies: 0 }); // nothing left to send
    expect(undoSendBack([h], "rm_birch001", "rm_atlas001", 99)).toEqual({ results: 0, replies: 0 }); // not that press
    expect(undoSendBack([h], "rm_birch001", "rm_atlas001", 20)).toEqual({ results: 1, replies: 1 });
    expect(reads(h, "rm_atlas001")).toContain("48,000");
  });

  it("never widens: sending back or undoing lets nothing in that was not let in before", () => {
    const h = birchChat();
    expect(sendBack([h], "rm_birch001", "rm_atlas001", 5)).toEqual({ results: 0, replies: 0 });
    expect(undoSendBack([h], "rm_birch001", "rm_atlas001", 5)).toEqual({ results: 0, replies: 0 });
    expect(reads(h, "rm_atlas001")).not.toContain("48,000");
    // A later Birch turn after a send-back stays walled when the earlier send-back is undone.
    bringKeptAcross([h], "rm_birch001", ATLAS, 1);
    sendBack([h], "rm_birch001", "rm_atlas001", 2);
    h.push({ role: "user", content: "More" }, { role: "assistant", content: tagReply<ContentBlock>([{ type: "text", text: "Birch also owes 7,000" }], BIRCH) });
    undoSendBack([h], "rm_birch001", "rm_atlas001", 2);
    expect(reads(h, "rm_atlas001")).toContain("48,000");
    expect(reads(h, "rm_atlas001")).not.toContain("7,000");
    // Bringing again after a send-back lets them in anew, without piling up admissions.
    sendBack([h], "rm_birch001", "rm_atlas001", 3);
    expect(bringKeptAcross([h], "rm_birch001", ATLAS, 4)).toEqual({ results: 1, replies: 2 });
    const admitted = (h[2]!.content as (ContentBlock & { admitted?: unknown[] })[])[0]!.admitted;
    expect(admitted).toEqual([{ room: "rm_atlas001", at: 4 }]);
  });
});

describe("a chat answered in Birch, continued in Atlas", () => {
  it("does not show Birch's reply or its reasoning to the run in Atlas, and records one stop that counts it", async () => {
    const p = new FakePlatform({ script: [[think("Renewal is 48,000"), text(SECRET), done()]] });
    const first = await runTurn(p, { text: "Remind me of the Birch renewal", options: opts(inBirch) });
    const stored = await new AgentStore(p.store).getConversation(first.conversation.id);
    expect(JSON.stringify(stored?.history)).toContain("rm_birch001");
    const from = p.requests.length;
    p.script.push([text("I can't see that here."), done()]);
    const second = await runTurn(p, { text: "What was the figure?", conversationId: first.conversation.id, options: opts(inAtlas) });
    const atlas = sent(p, from);
    expect(atlas).not.toContain("48,000");
    expect(atlas).not.toContain("rm_birch001");
    expect(atlas).toContain("your reply here was written in another room (Client Birch)");
    const stops = second.run.steps.filter((s) => s.customs?.kind === "results");
    expect(stops).toHaveLength(1);
    // Round twenty-one: the question the person typed in Birch is walled too.
    expect(atlas).not.toContain("Remind me of the Birch renewal");
    expect(stops[0]!.customs).toEqual({ kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: first.conversation.id, count: 0, replies: 1, messages: 1 });
    expect(stops[0]!.summary).toBe("1 reply and 1 of your messages from Client Birch");
    // Back in Birch, and with the lab off, it is read as before.
    let at = p.requests.length;
    p.script.push([text("ok"), done()]);
    await runTurn(p, { text: "Again?", conversationId: first.conversation.id, options: opts(inBirch) });
    expect(sent(p, at)).toContain("48,000");
    at = p.requests.length;
    p.script.push([text("ok"), done()]);
    await runTurn(p, { text: "Once more", conversationId: first.conversation.id, options: opts() });
    expect(sent(p, at)).toContain("48,000");
  });
});

function controller() {
  const kv = new Map<string, unknown>();
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {}, room: { id: "rm_atlas001", name: "Client Atlas" },
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, capStream: async function* () {},
    cap: async (cap: string, op: string, arg?: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange" || !arg) return {};
      const expected = arg.expected.present ? arg.expected.value : undefined;
      if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
      if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
      return { swapped: true };
    },
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  return new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
}

describe("sending back, from the chip's controller", () => {
  const conv = (lastStatus: Run["status"]): Conversation => ({ id: "conv_1", title: "t", createdAt: 1, updatedAt: 1, items: [], lastStatus, history: birchChat() });
  const stop: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 1, replies: 1 } };
  const run = { id: "run_1", conversationId: "conv_1", steps: [stop], segments: [], sources: [], context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" } } as unknown as Run;
  const atlasReads = async (c: Controller) => reads((await c.store.getConversation("conv_1"))!.history, "rm_atlas001");

  it("brings both in, sends both back, and Undo lets them in again, all on presses", async () => {
    const c = controller();
    await c.store.saveConversation(conv("done"));
    c.set({ runs: { ...c.state.runs, run_1: run } });
    expect(await c.sendBack("run_1", "step_1")).toMatchObject({ status: "duplicate" }); // nothing brought yet
    expect(await atlasReads(c)).not.toContain("48,000");
    expect((await c.bringAcross("run_1", "step_1")).status).toBe("saved");
    expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Brought 1 tool result and 1 reply into Client Atlas. The next run here reads them." });
    expect(await atlasReads(c)).toContain("48,000");
    expect((await c.sendBack("run_1", "step_1")).status).toBe("saved");
    expect(c.state.customs?.step_1).toMatchObject({ state: "sent", text: "Sent 1 tool result and 1 reply back to Client Birch. Runs here no longer read them." });
    expect(c.state.customs?.step_1?.back).toBeGreaterThan(0);
    expect(await atlasReads(c)).not.toContain("48,000");
    expect((await c.undoSendBack("run_1", "step_1")).status).toBe("saved");
    expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Undone. The next run here reads them again." });
    expect(await atlasReads(c)).toContain("48,000");
    expect((await c.undoSendBack("run_1", "step_1")).status).toBe("refused"); // one Undo per press
  });

  it("refuses while the chat runs, and offers send back after a reload from the chat on screen", async () => {
    const c = controller();
    await c.store.saveConversation(conv("done"));
    c.set({ runs: { ...c.state.runs, run_1: run } });
    await c.bringAcross("run_1", "step_1");
    const saved = await c.store.getConversation("conv_1");
    await c.store.saveConversation({ ...saved!, lastStatus: "running" });
    expect((await c.sendBack("run_1", "step_1")).status).toBe("refused");
    expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Wait until this chat's run ends, then send them back." });
    expect(await atlasReads(c)).toContain("48,000");
    // A fresh controller (a reload) reads the chat on screen.
    const d = controller();
    d.set({ runs: { run_1: run }, conv: { ...saved!, lastStatus: "done" } });
    expect(d.customsAdmitted("run_1", "step_1")).toBe(true);
    d.set({ conv: conv("done") });
    expect(d.customsAdmitted("run_1", "step_1")).toBe(false);
  });
});

describe("the chip", () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
  });
  const step: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 1, replies: 1 } };
  const buttons = () => [...root.querySelectorAll(".step-customs button")].map((b) => b.textContent);
  const press = async (label: string) => act(() => ([...root.querySelectorAll(".step-customs button")].find((b) => b.textContent === label) as HTMLButtonElement).click());

  it("offers Send them back once brought, and Undo once sent back", async () => {
    const sendBackFn = vi.fn(async () => ({ status: "saved" as const }));
    const undo = vi.fn(async () => ({ status: "saved" as const }));
    const mk = (customs: unknown) => ({ state: { runs: { run_1: { id: "run_1", steps: [step] } }, customs }, bringAcross: vi.fn(), openCrossing: vi.fn(), sendBack: sendBackFn, undoSendBack: undo, customsAdmitted: () => false });
    await act(() => render(<StepRow step={step} c={mk({}) as never} />, root));
    expect(root.textContent).toContain("1 tool result and 1 reply from Client Birch stay there.");
    expect(buttons()).toContain("Bring them into this room");
    expect(buttons()).not.toContain("Send them back to Client Birch");
    await act(() => render(<StepRow step={step} c={mk({ step_1: { state: "brought", text: "Brought." } }) as never} />, root));
    expect(buttons()).toContain("Send them back to Client Birch");
    await press("Send them back to Client Birch");
    expect(sendBackFn).toHaveBeenCalledWith("run_1", "step_1");
    await act(() => render(<StepRow step={step} c={mk({ step_1: { state: "sent", text: "Sent back.", back: 5 } }) as never} />, root));
    expect(root.textContent).toContain("Sent back.");
    await press("Undo");
    expect(undo).toHaveBeenCalledWith("run_1", "step_1");
  });

  it("offers Send them back after a reload when the chat says they are in this room", async () => {
    const c = { state: { runs: { run_1: { id: "run_1", steps: [step] } }, customs: {} }, bringAcross: vi.fn(), openCrossing: vi.fn(), sendBack: vi.fn(), undoSendBack: vi.fn(), customsAdmitted: () => true };
    await act(() => render(<StepRow step={step} c={c as never} />, root));
    expect(root.textContent).toContain("Already in this room.");
    expect(buttons()).toContain("Send them back to Client Birch");
    expect(buttons()).not.toContain("Bring them into this room");
  });
});
