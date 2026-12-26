// Something only the person can see, put on a message (a private event picked with "@"): the mark stays with the chip through all that
// happens to a message, and a run that is given it counts as private just as one that read the event itself does.
import { describe, expect, it } from "vitest";
import { listEvents, mayReadPrivate } from "../../schedule/src/agentEvents";
import type { Stored } from "../../schedule/src/model";
import { forkConversation } from "../src/core/branch";
import { bringChat } from "../src/core/chatBring";
import { chatMarkdown } from "../src/core/chat-export";
import { Control } from "../src/core/control";
import { chatKinOfRun } from "../src/core/kinFound";
import { MAX_ATTACHMENTS, mergeAttachments, parseLaunch } from "../src/core/launch";
import { compactChat, runTurn } from "../src/core/loop";
import { runCard, runMayShare, runWasPrivate } from "../src/core/run-card";
import { chatMayBeNamed } from "../src/core/askElsewhere";
import { keptSources } from "../src/core/sources";
import { AgentStore } from "../src/core/store";
import type { ContextAttachment, ConvItem, Run } from "../src/core/types";
import { userContent } from "../src/core/vision";
import { eventsFrom, pickChip } from "../src/ui/appMentions";
import { rewindTo } from "../src/ui/rewind";
import { FakePlatform, done, opts, text } from "./fake";

const NOW = new Date(2026, 11, 24, 9, 30);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const stored = [{ id: "e4", private: true, value: { title: "Dentist", start: new Date(2026, 11, 24, 12).getTime(), end: new Date(2026, 11, 24, 13).getTime(), kind: "meeting", host: { id: "u1", name: "Ana" }, attendees: [], notes: "Bring the card", link: "" } }] as unknown as Stored[];
const picksWith = (settings: unknown) => must(eventsFrom(listEvents(stored, { from: "2026-12-24", to: "2027-01-23", limit: 100 }, NOW.getTime(), {
  // As Schedule's worker decides it for the Agent's own view, which the host names as the app.
  includePrivate: mayReadPrivate({ actor: { kind: "app", appId: "dev.mini.agent" }, settings }), incomplete: false,
}), NOW));

const chip = pickChip(must(picksWith({ chatReadsPrivate: true })[0]), { workspace: "w" });
const open: ContextAttachment = { kind: "doc", label: "Open note", text: "Plain words", untrusted: true };
const reply = (n = 1) => Array.from({ length: n }, () => [text("At noon."), done()]);
const asked = async (attachments: ContextAttachment[], p = new FakePlatform({ script: reply() })) => ({ p, ...(await runTurn(p, { text: "When is it?", attachments, options: opts() })) });
const sent = (items: readonly ConvItem[]) => items.flatMap((i) => (i.kind === "user" ? (i.attachments ?? []).map((a) => [a.label, a.private]) : []));
const runsOf = (...runs: Run[]) => new Map(runs.map((r) => [r.id, r]));

describe("which private events are offered", () => {
  it("only those Schedule hands to Chat with their words: none with the setting off, or with only the one for recipes on", () => {
    expect(picksWith({})).toEqual([]);
    expect(picksWith({ recipesReadPrivate: true })).toEqual([]);
    expect(picksWith({ chatReadsPrivate: "yes" })).toEqual([]);
    expect(picksWith({ chatReadsPrivate: true }).map((p) => [p.title, p.private])).toEqual([["Dentist", true]]);
    expect(chip).toMatchObject({ label: "Dentist", private: true, untrusted: true });
  });

  it("never a busy block, whatever else it says", () => {
    expect(eventsFrom({ events: [{ id: "x", title: "A private event", start: "2026-12-24T12:00", day: "2026-12-24", busy: true, private: true }] }, NOW)).toEqual([]);
  });
});

describe("a run that is given a private thing", () => {
  it("counts as private, as one that read it does: no sharing, no sources, no name of its chat", async () => {
    const { run, conversation } = await asked([open, chip]);
    expect(run.private).toBe(true);
    expect([runWasPrivate(run), runMayShare(run), runCard(run).private, runCard(run).title]).toEqual([true, false, true, ""]);
    expect(run.sources).toHaveLength(1);
    expect(keptSources(run, runWasPrivate)).toEqual([]);
    expect(chatKinOfRun(run)).toBeUndefined();
    expect(chatMayBeNamed(conversation, { [run.id]: run })).toBe(false);
    expect(bringChat(conversation, runsOf(run), { max: 1000 })).toMatchObject({ ok: false, why: "private" });
  });

  it("is still private when it is read back, and so is one that was steered with it", async () => {
    const { p, run } = await asked([chip]);
    expect(runWasPrivate(must(await new AgentStore(p.store).getRun(run.id)))).toBe(true);
    const control = new Control(), q = new FakePlatform({ script: [() => { control.steer({ text: "This one", attachments: [chip] }); return [text("Hm."), done()]; }, ...reply(2)] });
    const steered = await runTurn(q, { text: "When is it?", options: opts({ control }) });
    expect(steered.run.segments.some((s) => s.type === "steer")).toBe(true);
    expect(runWasPrivate(steered.run)).toBe(true);
  });

  it("changes nothing for a message without one, nor for the next message of the chat", async () => {
    const plain = await asked([open]);
    expect(plain.run).not.toHaveProperty("private");
    expect([runMayShare(plain.run), sent(plain.conversation.items)]).toEqual([true, [["Open note", undefined]]]);
    const first = await asked([chip], new FakePlatform({ script: reply(2) }));
    const second = await runTurn(first.p, { text: "Thanks", conversationId: first.conversation.id, options: opts() });
    // The rule of a step: a run is private by what it was given or read itself. The chat is not shared, as one of its runs may not be.
    expect(runMayShare(second.run)).toBe(true);
    expect(bringChat(second.conversation, runsOf(first.run, second.run), { max: 1000 })).toMatchObject({ ok: false, why: "private" });
  });
});

describe("the mark stays", () => {
  it("on the message as it is saved, in a fork, after a compaction and in an export", async () => {
    const { p, run, conversation } = await asked([chip, open], new FakePlatform({ script: reply(8) }));
    const store = new AgentStore(p.store), marks = [["Dentist", true], ["Open note", undefined]];
    expect(sent(must(await store.getConversation(conversation.id)).items)).toEqual(marks);
    const fork = await forkConversation(store, conversation.id);
    if (!fork.ok) throw new Error(fork.reason);
    expect(sent(fork.conversation.items)).toEqual(marks);
    expect(bringChat(fork.conversation, runsOf(run), { max: 1000 })).toMatchObject({ ok: false, why: "private" });
    for (let i = 0; i < 5; i++) await runTurn(p, { text: `More ${i}`, conversationId: conversation.id, options: opts() });
    expect(await compactChat(p, { conversationId: conversation.id, model: "m" })).toBeDefined();
    const after = must(await store.getConversation(conversation.id));
    expect(JSON.stringify(after.history)).not.toContain("Bring the card");
    expect(sent(after.items)).toEqual(marks);
    expect(chatMarkdown(after, {}, { steps: true })).toContain("_Attached: Dentist (private), Open note_");
  });

  it("when the message is taken back to be sent again, and only on its own chip", async () => {
    const { run, conversation } = await asked([open, chip]);
    const back = rewindTo(conversation, must(conversation.items[0]).id, { [run.id]: run });
    if (!back.ok) throw new Error(back.reason);
    expect(back.rewind.attachments.map((a) => [a.label, a.private])).toEqual([["Open note", undefined], ["Dentist", true]]);
    const again = await asked(back.rewind.attachments);
    expect(runWasPrivate(again.run)).toBe(true);
  });

  it("is not told to the model, whose words are as before", () => {
    const { private: _mark, ...bare } = chip;
    expect(userContent("Go", [chip])).toBe(userContent("Go", [bare]));
  });
});

describe("what another app hands over", () => {
  const from = (o: Record<string, unknown>) => parseLaunch({ attachments: [{ kind: "text", label: "x", text: "words", ...o }] }).attachments[0];
  it("may say a thing is private, and only `true` says it", () => {
    expect(from({ private: true })?.private).toBe(true);
    for (const v of [false, "true", 1, {}, null, undefined]) expect(from({ private: v })).not.toHaveProperty("private");
    expect(parseLaunch({ page: { url: "https://a.example/", text: "x", private: true } }).attachments[0]?.private).toBe(true);
    expect(parseLaunch({ attachments: [{ kind: "image", mediaType: "image/png", data: "AAAA", private: true }] }).attachments[0]?.private).toBe(true);
  });

  it("can never take the mark off a chip", () => {
    const text: ContextAttachment = { kind: "text", label: "x", text: "words", private: true };
    expect(mergeAttachments([text], [must(from({ private: false }))])).toEqual([text]);
    const page = { kind: "page" as const, label: "a", text: "x", url: "https://a.example/" };
    expect(mergeAttachments([{ ...page, private: true }], [page])).toEqual([{ ...page, private: true }]);
    expect(mergeAttachments([page], [{ ...page, private: true }])).toEqual([{ ...page, private: true }]);
    expect(mergeAttachments([], Array.from({ length: 9 }, (_, i) => ({ ...page, text: `${i}` })))).toHaveLength(MAX_ATTACHMENTS);
  });
});
