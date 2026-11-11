// Wave 2 remediation, core: a saved chat is trimmed in its stored copy only (the model still sees this turn's images),
// the latest turn keeps its images while the chat fits near the storage limit, allowlist patterns mean what they say,
// and an Ensemble turn calls tools in the chat's own project with the chat's allowlist.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore, MAX_CONVERSATION_BYTES, MAX_LATEST_TURN_BYTES, storableConversation } from "../src/core/store";
import { filterActions, matchesAllowedAction } from "../src/core/tools";
import type { CompleteRequest, ContentBlock, Conversation, ImageContentBlock, ModelChunk, ModelMessage } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const image = (fill: string, n: number): ImageContentBlock => ({ type: "image", mediaType: "image/png", data: fill.repeat(n) });
const thumb = (label: string, fill: string, n: number) => ({ kind: "image", label, mediaType: "image/png", data: fill.repeat(n) });
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).byteLength;
const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const imagesIn = (m: ModelMessage) => blocks(m).filter((b) => b.type === "image").map((b) => (b.type === "image" ? b.data[0] : ""));

function chatWith(items: Conversation["items"], history: ModelMessage[]): Conversation {
  return { id: "c_img", title: "Images", createdAt: 1, updatedAt: 1, items, history };
}

describe("saving a chat with images", () => {
  it("never changes the caller's chat: only the stored copy is trimmed, older thumbnails first", async () => {
    const store = new AgentStore(new FakePlatform().store);
    const live = chatWith(
      [
        { kind: "user", id: "u1", text: "old", at: 1, attachments: [thumb("old", "O", 200_000)] },
        { kind: "user", id: "u2", text: "new", at: 2, attachments: [thumb("new", "N", 200_000)] },
      ],
      [{ role: "user", content: [image("O", 200_000), { type: "text", text: "old" }] }, { role: "assistant", content: "Seen." }, { role: "user", content: [image("N", 200_000), { type: "text", text: "new" }] }],
    );
    const before = JSON.stringify(live);
    const returned = await store.saveConversation(live);
    expect(JSON.stringify(live)).toBe(before);
    expect(JSON.stringify(returned)).toBe(before); // the result is the chat before trimming
    const saved = (await store.getConversation("c_img"))!;
    expect(bytes(saved)).toBeLessThanOrEqual(MAX_CONVERSATION_BYTES);
    expect(saved.items[0]).toMatchObject({ attachments: [{ kind: "image", label: "old" }] });
    expect((saved.items[0] as { attachments: { data?: string }[] }).attachments[0]!.data).toBeUndefined();
    expect((saved.items[1] as { attachments: { data?: string }[] }).attachments[0]!.data).toHaveLength(200_000);
    expect(imagesIn(saved.history[0]!)).toEqual(["O"]); // enough was saved without touching what the model was shown
    expect(imagesIn(saved.history[2]!)).toEqual(["N"]);
  });

  it("keeps the latest turn's images (and its run's screenshots) up to the hard limit, older ones first to go", () => {
    const c = chatWith(
      [
        { kind: "user", id: "u1", text: "old", at: 1, attachments: [thumb("old", "O", 100_000)] },
        { kind: "user", id: "u2", text: "two", at: 2, attachments: [thumb("a", "A", 120_000), thumb("b", "B", 120_000)] },
      ],
      [
        { role: "user", content: [image("O", 100_000), { type: "text", text: "old" }] },
        { role: "assistant", content: "Seen." },
        { role: "user", content: [image("A", 200_000), image("B", 200_000), { type: "text", text: "two" }] },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "browser__screenshot__v1", input: {} }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: [{ type: "text", text: "shot" }, image("S", 200_000)] }] },
      ],
    );
    const before = JSON.stringify(c);
    const out = storableConversation(c);
    expect(JSON.stringify(c)).toBe(before);
    // Everything older went; the latest turn (840 KB) stays whole, above the usual size but under the hard limit.
    expect(bytes(out)).toBeGreaterThan(MAX_CONVERSATION_BYTES);
    expect(bytes(out)).toBeLessThanOrEqual(MAX_LATEST_TURN_BYTES);
    expect(blocks(out.history[0]!)[0]).toEqual({ type: "text", text: "[earlier image]" });
    expect((out.items[0] as { attachments: { data?: string }[] }).attachments[0]!.data).toBeUndefined();
    expect(imagesIn(out.history[2]!)).toEqual(["A", "B"]);
    const shot = blocks(out.history[4]!)[0]!;
    expect(shot.type === "tool_result" && Array.isArray(shot.content) && shot.content.some((b) => b.type === "image")).toBe(true);
    expect((out.items[1] as { attachments: { data?: string }[] }).attachments.map((a) => a.data?.[0])).toEqual(["A", "B"]);
  });

  it("lets the latest turn give up images only when it alone is over the hard limit: thumbnails first, then its oldest", () => {
    const four = ["A", "B", "C", "D"];
    const c = chatWith(
      [{ kind: "user", id: "u1", text: "four", at: 1, attachments: four.map((x) => thumb(x, x, 300_000)) }],
      [{ role: "user", content: [...four.map((x) => image(x, 300_000)), { type: "text", text: "four" }] }],
    );
    const out = storableConversation(c);
    expect(bytes(out)).toBeLessThanOrEqual(MAX_LATEST_TURN_BYTES);
    expect((out.items[0] as { attachments: { data?: string }[] }).attachments.every((a) => a.data === undefined)).toBe(true);
    expect(blocks(out.history[0]!).map((b) => (b.type === "image" ? b.data[0] : b.type === "text" ? b.text : b.type))).toEqual(["[earlier image]", "B", "C", "D", "four"]);
  });

  it("a small chat is stored as it is", () => {
    const c = chatWith([], [{ role: "user", content: [image("A", 1000), { type: "text", text: "hi" }] }]);
    expect(storableConversation(c)).toBe(c);
  });
});

describe("a turn with large images", () => {
  it("shows the model every image of the turn, even when the saved chat cannot keep them all", async () => {
    const p = new FakePlatform({ script: [[text("I compared all three."), done()]] });
    const attachments = ["A", "B", "C"].map((x) => ({ kind: "image" as const, label: `${x}.png`, text: "", mediaType: "image/png", data: x.repeat(260_000) }));
    const r = await runTurn(p, { text: "Compare these", attachments, options: opts() });
    expect(imagesIn(p.requests[0]!.messages.at(-1)!)).toEqual(["A", "B", "C"]);
    // The thread shows all three while it is open; storage keeps what fits.
    const shown = p.events.filter((e) => e.type === "conversation").map((e) => (e.type === "conversation" ? e.conversation : undefined)).at(-1)!;
    expect(shown.items.find((i) => i.kind === "user")).toMatchObject({ attachments: attachments.map((a) => ({ label: a.label, data: a.data })) });
    const stored = (await new AgentStore(p.store).getConversation(r.conversation.id))!;
    expect(bytes(stored)).toBeLessThanOrEqual(MAX_LATEST_TURN_BYTES);
    expect(imagesIn(stored.history[0]!)).toEqual(["A", "B", "C"]);
  });

  it("keeps the thumbnail of an image larger than 512 KB in the live thread", async () => {
    const p = new FakePlatform({ script: [[text("A big GIF."), done()]] });
    const gif = { kind: "image" as const, label: "big.gif", text: "", mediaType: "image/gif", data: "G".repeat(600_000) };
    const r = await runTurn(p, { text: "What is this?", attachments: [gif], options: opts() });
    expect(r.conversation.items.find((i) => i.kind === "user")).toMatchObject({ attachments: [{ label: "big.gif", mediaType: "image/gif", data: gif.data }] });
  });
});

describe("allowlist patterns", () => {
  const create = action("notes.create.v1", "local");
  it("a trailing * is a prefix and * alone is any action", () => {
    expect(matchesAllowedAction(create, ["*"])).toBe(true);
    expect(matchesAllowedAction(create, ["notes.*"])).toBe(true);
    expect(matchesAllowedAction(create, ["notes*"])).toBe(true);
    expect(matchesAllowedAction(create, ["notes__create__v1"])).toBe(true);
    expect(matchesAllowedAction(create, ["mail.*", "notes.delete.v1"])).toBe(false);
    expect(filterActions([create, action("mail.send.v1", "external")], { mode: "full", allowedActions: ["*"] }).map((a) => a.id)).toEqual(["notes.create.v1", "mail.send.v1"]);
  });
});

/** Members check one read tool, then answer; every request they make is kept with the tools it offered. */
class ToolEnsemble extends FakePlatform {
  memberTools: string[][] = [];
  override async *complete(req: CompleteRequest): AsyncIterable<ModelChunk> {
    this.requests.push(structuredClone(req));
    if (req.maxTokens === 1600 && req.thinking === "off") { yield text("Both teams agree."); yield done(); return; }
    if (req.messages.length === 1) {
      this.memberTools.push((req.tools ?? []).map((t) => t.name));
      yield tool(`t${this.requests.length}`, "notes__list__v1", {});
      yield done("tool_use");
      return;
    }
    yield text(`Answer ${this.requests.length}: the notes list has one item, checked in the project.`);
    yield done();
  }
}

describe("an Ensemble turn uses the chat's scope and allowlist", () => {
  const actions = () => [action("notes.list.v1"), action("notes.delete.v1", "destructive"), { ...action("agent.conversations.list.v1"), appId: "dev.mini.agent" }];

  it("a chat scoped to a project runs every member's tool calls in that project", async () => {
    const p = new ToolEnsemble({ actions: actions() });
    await new AgentStore(p.store).saveConversation({ id: "conv_p", title: "Atlas", createdAt: 1, updatedAt: 1, items: [], history: [], project: "Atlas", projectId: "proj_atlas", projectWorkspace: "ws_atlas" });
    await runTurn(p, { text: "team: What changed in the notes?", conversationId: "conv_p", options: opts({ context: { workspace: "ws_view", project: "proj_view" } }) });
    const reads = p.invocations.map((x, i) => ({ ...x, context: p.contexts[i] })).filter((x) => x.action === "notes.list.v1");
    expect(reads).toHaveLength(4);
    for (const r of reads) expect(r.context).toEqual({ workspace: "ws_atlas", project: "proj_atlas" });
    // Read-only tools a run of this chat would get: never a change, never the Agent's own actions.
    for (const names of p.memberTools) {
      expect(names).toContain("notes__list__v1");
      expect(names).not.toContain("notes__delete__v1");
      expect(names).not.toContain("agent__conversations__list__v1");
    }
  });

  it("a bot's team turn runs in the bot's context and keeps reads under its allowlist", async () => {
    const p = new ToolEnsemble({ actions: actions() });
    await new AgentStore(p.store).saveConversation({ id: "conv_bot", title: "Scout", createdAt: 1, updatedAt: 1, items: [], history: [], bot: true, botAllowedActions: ["teamboard.*"] });
    const r = await runTurn(p, { text: "team: Summarize the notes", conversationId: "conv_bot", options: opts({ context: { workspace: "ws_view", project: "proj_view" } }) });
    expect(r.run.status).toBe("done");
    const contexts = p.invocations.map((x, i) => (x.action === "notes.list.v1" ? p.contexts[i] : null)).filter(Boolean);
    expect(contexts.length).toBeGreaterThan(0);
    for (const ctx of contexts) expect(ctx).toEqual({ workspace: "ws_view", project: "proj_view" });
    for (const names of p.memberTools) expect(names).toContain("notes__list__v1"); // reads stay available under a bot allowlist
  });
});
