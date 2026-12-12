// Customs, round twenty-one (moonshots.html#customs; LABS-BUILT.md "Customs"): the person's own messages are walled too.
// What they typed in Room A, and what they attached there (a page handed over, a picture), reaches a later run of the same
// chat in Room B only as a customs note naming A. The stop counts them with the results and replies, the same press brings
// them across and "Send them back" walls them again. With no Room (the lab off) nothing changes: the message stays a plain
// string. The chat on screen keeps every message; only the model's copy is walled.
import { describe, expect, it } from "vitest";
import { bringKeptAcross, customsMessageNote, keptRooms, movedTotal, movedWords, sendBack, tagMessage, tagResults, undoSendBack, walledHistory } from "../src/core/customs-results";
import { runTurn } from "../src/core/loop";
import { bringLabel, cleanStop, customsChipText, sendBackLabel } from "../src/core/memory";
import { AgentStore } from "../src/core/store";
import type { ContentBlock, ModelMessage } from "../src/core/types";
import { FakePlatform, done, opts, text } from "./fake";

const PRICE = "Atlas is 400 seats at 12% off";
const inBirch = { context: { room: "rm_birch001", roomName: "Client Birch" } };
const inAtlas = { context: { room: "rm_atlas001", roomName: "Client Atlas" } };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };

const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));
const reads = (h: readonly ModelMessage[], room: string | undefined) => JSON.stringify(walledHistory(h, room).messages);

/** A chat whose first turn the person typed in Atlas, with a picture. */
function atlasChat(): ModelMessage[] {
  return [
    { role: "user", content: tagMessage([{ type: "image", mediaType: "image/png", data: "QVRMQVM=" }, { type: "text", text: PRICE }], ATLAS) },
    { role: "assistant", content: [{ type: "text", text: "Noted." }] },
  ];
}

describe("the person's messages carry their Room (pure)", () => {
  it("tags words and pictures with the run's Room, leaves tool results alone, and changes nothing without a Room", () => {
    expect(tagMessage("hello", undefined)).toBe("hello");
    const blocks: ContentBlock[] = [{ type: "text", text: "hi" }];
    expect(tagMessage(blocks, undefined)).toBe(blocks);
    expect(tagMessage("hello", ATLAS)).toEqual([{ type: "text", text: "hello", room: "rm_atlas001", roomName: "Client Atlas" }]);
    const mixed = tagMessage([{ type: "tool_result", toolUseId: "t1", content: "x" }, { type: "image", mediaType: "image/png", data: "AA==" }], ATLAS) as ContentBlock[];
    expect(mixed[0]).toEqual({ type: "tool_result", toolUseId: "t1", content: "x" });
    expect(mixed[1]).toMatchObject({ type: "image", room: "rm_atlas001" });
    // Already tagged words keep their own Room.
    expect(tagMessage(tagMessage("a", BIRCH), ATLAS)).toEqual([{ type: "text", text: "a", room: "rm_birch001", roomName: "Client Birch" }]);
  });

  it("holds back another Room's message as one note naming the Room, drops its pictures, and counts it", () => {
    const h = atlasChat();
    const w = walledHistory(h, "rm_birch001");
    const out = JSON.stringify(w.messages);
    expect(out).not.toContain("400 seats");
    expect(out).not.toContain("QVRMQVM=");
    expect(out).not.toContain("rm_");
    expect(w.messages[0]).toEqual({ role: "user", content: [{ type: "text", text: customsMessageNote("Client Atlas") }] });
    expect(w.rooms).toEqual([{ room: "rm_atlas001", roomName: "Client Atlas", count: 0, messages: 1 }]);
    expect(reads(h, "rm_atlas001")).toContain("400 seats");
    expect(reads(h, undefined)).toContain("400 seats");
    expect(reads(h, undefined)).not.toContain("rm_");
    expect(JSON.stringify(walledHistory(h, undefined, { hideAllTagged: true }).messages)).not.toContain("400 seats");
  });

  it("walls only the other Room's part of a merged turn, and leaves untagged words (the loop's own) alone", () => {
    const h: ModelMessage[] = [
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: "https://atlas.example" } }] },
      { role: "user", content: [...tagResults<ContentBlock>([{ type: "tool_result", toolUseId: "t1", content: "Atlas portal: 400 seats" }], ATLAS), ...(tagMessage("Now draft Birch's brief", BIRCH) as ContentBlock[]), { type: "text", text: "<verify>check it</verify>" }] },
    ];
    const w = walledHistory(h, "rm_birch001");
    const out = JSON.stringify(w.messages);
    expect(out).not.toContain("400 seats");
    expect(out).toContain("Now draft Birch's brief");
    expect(out).toContain("<verify>");
    expect(w.rooms).toEqual([{ room: "rm_atlas001", roomName: "Client Atlas", count: 1 }]);
    // Seen from Atlas, Birch's words are the walled part; the result is Atlas's own.
    const a = walledHistory(h, "rm_atlas001");
    expect(JSON.stringify(a.messages)).toContain("400 seats");
    expect(JSON.stringify(a.messages)).not.toContain("Now draft");
    expect(a.rooms).toEqual([{ room: "rm_birch001", roomName: "Client Birch", count: 0, messages: 1 }]);
  });

  it("lists the Rooms a history is kept in, for a compaction summary", () => {
    expect(keptRooms([{ role: "user", content: "plain" }])).toEqual([]);
    expect(keptRooms(atlasChat())).toEqual([ATLAS]);
    expect(keptRooms([...atlasChat(), { role: "user", content: tagMessage("b", BIRCH) }])).toEqual([ATLAS, BIRCH]);
  });

  it("words a stop that holds messages, reads it back from storage, and labels the presses", () => {
    expect(customsChipText({ kind: "results", roomName: "Client Atlas", count: 0, messages: 1 })).toBe("1 of your messages written in Client Atlas stays there. The agent did not see it.");
    expect(customsChipText({ kind: "results", roomName: "Client Atlas", count: 2, replies: 1, messages: 3 })).toBe("2 tool results, 1 reply and 3 of your messages from Client Atlas stay there. The agent did not see them.");
    expect(cleanStop({ kind: "results", room: "rm_atlas001", itemId: "conv_1", count: 0, messages: 2 })).toEqual({ kind: "results", room: "rm_atlas001", itemId: "conv_1", count: 0, messages: 2 });
    expect(cleanStop({ kind: "results", room: "rm_atlas001", itemId: "conv_1", count: 1, messages: 1.5 })).not.toHaveProperty("messages");
    expect(bringLabel({ kind: "results", count: 0, messages: 1 })).toBe("Bring it into this room");
    expect(bringLabel({ kind: "results", count: 0, replies: 1, messages: 1 })).toBe("Bring them into this room");
    expect(sendBackLabel({ kind: "results", count: 0, messages: 2, roomName: "Client Atlas" })).toBe("Send them back to Client Atlas");
    expect(movedWords({ results: 0, replies: 1, messages: 1 })).toBe("1 reply and 1 of your messages");
    expect(movedWords({ results: 0, replies: 0 })).toBe("nothing");
  });
});

describe("bringing the person's messages across and sending them back (pure)", () => {
  it("brings them in on the press, sends them back, and Undo restores exactly that press", () => {
    const h = atlasChat();
    const moved = bringKeptAcross([h], "rm_atlas001", BIRCH, 10);
    expect(moved).toEqual({ results: 0, replies: 0, messages: 1 });
    expect(movedTotal(moved)).toBe(1);
    expect(reads(h, "rm_birch001")).toContain("400 seats");
    expect(sendBack([h], "rm_atlas001", "rm_birch001", 20)).toEqual({ results: 0, replies: 0, messages: 1 });
    expect(reads(h, "rm_birch001")).not.toContain("400 seats");
    expect(reads(h, "rm_atlas001")).toContain("400 seats");
    expect(undoSendBack([h], "rm_atlas001", "rm_birch001", 20)).toEqual({ results: 0, replies: 0, messages: 1 });
    expect(reads(h, "rm_birch001")).toContain("400 seats");
  });
});

describe("a chat begun in Atlas, continued in Birch", () => {
  it("does not show the person's Atlas question or what they attached to the run in Birch, and counts it on the stop", async () => {
    const p = new FakePlatform({ script: [[text("Noted."), done()]] });
    const first = await runTurn(p, {
      text: `Remember: ${PRICE}`,
      attachments: [{ kind: "page", label: "Atlas portal", text: "Seats: 400, renews 1 June", url: "https://atlas.example/portal" }],
      options: opts(inAtlas),
    });
    const stored = await new AgentStore(p.store).getConversation(first.conversation.id);
    expect(JSON.stringify(stored?.history)).toContain("rm_atlas001");
    // The chat on screen keeps the message.
    expect(stored?.items.some((i) => i.kind === "user" && i.text.includes("400 seats"))).toBe(true);
    const from = p.requests.length;
    p.script.push([text("I can't see that here."), done()]);
    const second = await runTurn(p, { text: "Draft Birch's brief", conversationId: first.conversation.id, options: opts(inBirch) });
    const birch = sent(p, from);
    expect(birch).not.toContain("400");
    expect(birch).not.toContain("12%");
    expect(birch).not.toContain("atlas.example");
    expect(birch).not.toContain("rm_atlas001");
    expect(birch).toContain("the person's message here was written in another room (Client Atlas)");
    expect(birch).toContain("Draft Birch's brief");
    const stops = second.run.steps.filter((s) => s.customs?.kind === "results");
    expect(stops).toHaveLength(1);
    expect(stops[0]?.customs).toEqual({ kind: "results", room: "rm_atlas001", roomName: "Client Atlas", itemId: first.conversation.id, count: 0, replies: 1, messages: 1 });
    expect(stops[0]?.summary).toBe("1 reply and 1 of your messages from Client Atlas");
    // Back in Atlas, and with the lab off, it is read as before; with no Room the new message stays a plain string.
    let at = p.requests.length;
    p.script.push([text("ok"), done()]);
    await runTurn(p, { text: "Again?", conversationId: first.conversation.id, options: opts(inAtlas) });
    expect(sent(p, at)).toContain("400 seats");
    at = p.requests.length;
    p.script.push([text("ok"), done()]);
    await runTurn(p, { text: "Once more", conversationId: first.conversation.id, options: opts() });
    expect(sent(p, at)).toContain("400 seats");
    const last = (await new AgentStore(p.store).getConversation(first.conversation.id))?.history ?? [];
    expect(last.some((m) => m.role === "user" && m.content === "Once more")).toBe(true);
  });

  it("leaves a chat with no Room exactly as before", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const r = await runTurn(p, { text: "Plain question", options: opts() });
    const stored = await new AgentStore(p.store).getConversation(r.conversation.id);
    expect(stored?.history[0]).toEqual({ role: "user", content: "Plain question" });
  });
});
