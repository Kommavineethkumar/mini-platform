// The agent is told what the person's rewinds and undos did to files: a note on the chat, said once with the next message.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { noteFileChange, takeFileNotes } from "../src/core/rewind-files";
import { AgentStore } from "../src/core/store";
import type { Conversation, ModelMessage } from "../src/core/types";
import { FakePlatform, done, opts, text } from "./fake";

const conv = () => ({ id: "c" }) as Conversation;
const textOf = (m: ModelMessage) => (typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join(""));

describe("file notes", () => {
  it("names the files put back, once each, and adds nothing when none changed", () => {
    const c = conv();
    noteFileChange(c, "back", []);
    expect(c.fileNotes).toBeUndefined();
    noteFileChange(c, "back", ["src/a.ts", "src/a.ts", "src/b.ts"]);
    expect(takeFileNotes(c)).toContain("put back to how they were before: src/a.ts, src/b.ts.");
    expect(c.fileNotes).toBeUndefined();
    expect(takeFileNotes(c)).toBeUndefined();
  });

  it("says a long list is cut, and keeps the undo line after the rewind line", () => {
    const c = conv();
    noteFileChange(c, "back", Array.from({ length: 15 }, (_, i) => `f${i}.ts`));
    noteFileChange(c, "again", ["f0.ts"]);
    const note = takeFileNotes(c) ?? "";
    expect(note).toContain("f11.ts and 3 more.");
    expect(note.indexOf("put back")).toBeLessThan(note.indexOf("written again as you left them: f0.ts"));
  });

  it("says nothing of files that were put back and written again before the agent heard of it", () => {
    const c = conv();
    noteFileChange(c, "back", ["src/a.ts"]);
    noteFileChange(c, "back", ["src/b.ts", "src/c.ts"]);
    noteFileChange(c, "again", ["src/c.ts", "src/b.ts"]);
    expect(takeFileNotes(c)).toMatch(/src\/a\.ts\. Read/);
    noteFileChange(c, "back", ["src/a.ts"]);
    noteFileChange(c, "again", ["src/a.ts"]);
    expect(c.fileNotes).toBeUndefined();
  });

  it("goes to the model ahead of the next message, once", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done("end_turn")], [text("ok"), done("end_turn")], [text("ok"), done("end_turn")]] });
    const first = await runTurn(p, { text: "one", options: opts() });
    const store = new AgentStore(p.store);
    await store.modifyConversation(first.conversation.id, (c) => noteFileChange(c, "back", ["src/a.ts"]));
    const second = await runTurn(p, { text: "two", conversationId: first.conversation.id, options: opts() });
    const sent = second.conversation.history.filter((m) => m.role === "user").map(textOf);
    expect(sent[1]).toMatch(/^\[Mini: .*src\/a\.ts.*\]\n\ntwo$/s);
    expect(second.conversation.items.find((i) => i.kind === "user" && i.text === "two")).toBeDefined();
    expect((await store.getConversation(first.conversation.id))?.fileNotes).toBeUndefined();
    const third = await runTurn(p, { text: "three", conversationId: first.conversation.id, options: opts() });
    expect(third.conversation.history.filter((m) => m.role === "user").map(textOf)[2]).toBe("three");
  });
});
