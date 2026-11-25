// Drafting a bot with one model call: "Describe your bot" (a sentence or two in, the form's fields out) and "Write the
// instructions for me" (a role or a goal in, full instructions out). The reply is never trusted: it is read as data,
// held to the same limits as typed input, and every way it can go wrong ends in a plain sentence and no change.
import { describe, expect, it } from "vitest";
import { BOT_LIMITS, BOT_NAME_MAX } from "../src/core/bot-limits";
import { DESCRIPTION_MAX, type DraftModel, draftBotWith, draftInstructionsWith, readDraftReply, readInstructionsReply } from "../src/core/bot-drafting";
import type { CompleteRequest, ModelChunk } from "../src/core/types";

const MODEL = { provider: "test", model: "fake" };

/** A model that answers with `chunks`, and remembers what it was asked. */
function model(...chunks: ModelChunk[]): DraftModel & { asked: CompleteRequest[] } {
  const asked: CompleteRequest[] = [];
  return {
    asked,
    ...MODEL,
    complete: (req) => {
      asked.push(req);
      return (async function* () { for (const c of chunks) yield c; })();
    },
  };
}
const says = (text: string) => model({ type: "text", text }, { type: "done", stopReason: "end_turn" });

const GOOD = {
  name: "Release Scout",
  tagline: "Finds what changed",
  role: "Release researcher",
  instructions: "Read the release notes and report what changed.",
  greeting: "Hello. Which release should I look into?",
  starters: ["Summarize the latest release", "What broke last week?"],
};

describe("readDraftReply", () => {
  it("reads the fields of a JSON reply", () => {
    expect(readDraftReply(JSON.stringify(GOOD))).toEqual({ ok: true, value: GOOD, left: [] });
  });

  it("reads a reply wrapped in a code fence or in a sentence", () => {
    expect(readDraftReply(`Here is the draft:\n\`\`\`json\n${JSON.stringify(GOOD)}\n\`\`\`\nHope it helps.`)).toMatchObject({ ok: true, value: GOOD });
  });

  it("trims what it reads and drops blank fields", () => {
    const out = readDraftReply(JSON.stringify({ name: "  Scout  ", tagline: "   ", starters: [" One ", "", "  "] }));
    expect(out).toEqual({ ok: true, value: { name: "Scout", starters: ["One"] }, left: [] });
  });

  it("refuses a reply that is not a JSON object", () => {
    for (const text of ["", "I cannot help with that.", "[1, 2]", "\"Scout\"", "{ name: Scout", "null"]) {
      expect(readDraftReply(text), text).toMatchObject({ ok: false, why: "unusable" });
    }
  });

  it("refuses a reply with nothing in it that the form can use", () => {
    expect(readDraftReply(JSON.stringify({ title: "Scout", mood: "happy" }))).toMatchObject({ ok: false, why: "unusable" });
    expect(readDraftReply(JSON.stringify({ name: 7, starters: "one" }))).toMatchObject({ ok: false, why: "unusable" });
  });

  it("leaves out a field of the wrong shape, says so, and keeps the rest", () => {
    const out = readDraftReply(JSON.stringify({ ...GOOD, role: { a: 1 }, starters: "one" }));
    expect(out).toMatchObject({ ok: true, left: ["the role", "the starters"] });
    if (!out.ok) throw new Error("unreachable");
    expect(out.value).toEqual({ name: GOOD.name, tagline: GOOD.tagline, instructions: GOOD.instructions, greeting: GOOD.greeting });
  });

  it("leaves out a field that is over the limit typed input is held to, rather than cutting it", () => {
    const out = readDraftReply(JSON.stringify({
      ...GOOD,
      name: "n".repeat(BOT_NAME_MAX + 1),
      tagline: "t".repeat(BOT_LIMITS.tagline + 1),
      role: "r".repeat(BOT_LIMITS.role + 1),
      instructions: "i".repeat(BOT_LIMITS.instructions + 1),
      greeting: "g".repeat(BOT_LIMITS.greeting + 1),
    }));
    expect(out).toEqual({ ok: true, value: { starters: GOOD.starters }, left: ["the name", "the tagline", "the role", "the instructions", "the greeting"] });
  });

  it("keeps a value that is exactly at its limit", () => {
    const out = readDraftReply(JSON.stringify({ name: "n".repeat(BOT_NAME_MAX), tagline: "t".repeat(BOT_LIMITS.tagline) }));
    expect(out).toMatchObject({ ok: true, left: [] });
  });

  it("keeps the first starters up to the limit, drops one that is too long, and says so", () => {
    const many = ["One", "Two", "Three", "Four", "Five", "Six"].slice(0, BOT_LIMITS.starters + 2);
    expect(readDraftReply(JSON.stringify({ starters: many }))).toEqual({ ok: true, value: { starters: many.slice(0, BOT_LIMITS.starters) }, left: ["some starters"] });
    expect(readDraftReply(JSON.stringify({ starters: ["One", "s".repeat(BOT_LIMITS.starter + 1), 4] }))).toEqual({ ok: true, value: { starters: ["One"] }, left: ["some starters"] });
  });

  it("keeps a name on one line", () => {
    expect(readDraftReply(JSON.stringify({ name: "Release\n  Scout" }))).toMatchObject({ ok: true, value: { name: "Release Scout" } });
  });

  it("never hands back a field the form does not have", () => {
    const out = readDraftReply(JSON.stringify({ ...GOOD, mode: "full", scopes: ["*"], model: "x", look: { picture: true } }));
    if (!out.ok) throw new Error("unreachable");
    expect(Object.keys(out.value).sort()).toEqual(Object.keys(GOOD).sort());
  });
});

describe("draftBotWith", () => {
  it("asks the model once, with the description as the person's message, and returns the draft", async () => {
    const m = says(JSON.stringify(GOOD));
    const out = await draftBotWith(m, "  A bot that reads release notes.  ");
    expect(out).toEqual({ ok: true, value: GOOD, left: [] });
    expect(m.asked).toHaveLength(1);
    expect(m.asked[0]).toMatchObject({ provider: "test", model: "fake", stream: true, messages: [{ role: "user", content: "A bot that reads release notes." }] });
    expect(m.asked[0].tools).toBeUndefined();
    expect(m.asked[0].system).toContain("JSON");
  });

  it("joins a reply that arrives in pieces, and ignores the model's thinking", async () => {
    const text = JSON.stringify(GOOD);
    const m = model({ type: "thinking", text: "{\"name\":\"Wrong\"}" }, { type: "text", text: text.slice(0, 20) }, { type: "text", text: text.slice(20) }, { type: "done" });
    expect(await draftBotWith(m, "A release bot")).toMatchObject({ ok: true, value: GOOD });
  });

  it("does not call the model without a description, and says what to do", async () => {
    const m = says(JSON.stringify(GOOD));
    expect(await draftBotWith(m, "   ")).toMatchObject({ ok: false, why: "empty" });
    expect(m.asked).toHaveLength(0);
  });

  it("does not call the model with a description that is too long", async () => {
    const m = says(JSON.stringify(GOOD));
    const out = await draftBotWith(m, "d".repeat(DESCRIPTION_MAX + 1));
    expect(out).toMatchObject({ ok: false, why: "empty" });
    if (out.ok) throw new Error("unreachable");
    expect(out.message).toContain(DESCRIPTION_MAX.toLocaleString());
    expect(m.asked).toHaveLength(0);
  });

  it("says there is no model when none is set up", async () => {
    const out = await draftBotWith(undefined, "A release bot");
    expect(out).toMatchObject({ ok: false, why: "no-model" });
    if (out.ok) throw new Error("unreachable");
    expect(out.message).toContain("Settings");
  });

  it("reports a model error in the model's words", async () => {
    expect(await draftBotWith(model({ type: "error", message: "rate limited" }), "A release bot")).toEqual({ ok: false, why: "failed", message: "The draft did not arrive: rate limited. Nothing was changed." });
    expect(await draftBotWith(model({ type: "error", error: { code: "x", message: "key rejected" } }), "A release bot")).toMatchObject({ ok: false, why: "failed", message: "The draft did not arrive: key rejected. Nothing was changed." });
    expect(await draftBotWith(model({ type: "error", error: "offline" }), "A release bot")).toMatchObject({ ok: false, why: "failed", message: "The draft did not arrive: offline. Nothing was changed." });
  });

  it("reports a call that throws", async () => {
    const m: DraftModel = { ...MODEL, complete: () => { throw new Error("no route"); } };
    expect(await draftBotWith(m, "A release bot")).toMatchObject({ ok: false, why: "failed", message: "The draft did not arrive: no route. Nothing was changed." });
    const late: DraftModel = { ...MODEL, complete: () => (async function* (): AsyncGenerator<ModelChunk> { yield { type: "text", text: "{" }; throw new Error("dropped"); })() };
    expect(await draftBotWith(late, "A release bot")).toMatchObject({ ok: false, why: "failed" });
  });

  it("says a malformed reply could not be read, and changes nothing", async () => {
    expect(await draftBotWith(says("Sure! Here you go."), "A release bot")).toMatchObject({ ok: false, why: "unusable" });
    expect(await draftBotWith(says(""), "A release bot")).toMatchObject({ ok: false, why: "unusable" });
  });

  it("says so when it was stopped, whatever had arrived", async () => {
    const stop = new AbortController();
    const m: DraftModel = {
      ...MODEL,
      complete: () => (async function* (): AsyncGenerator<ModelChunk> { yield { type: "text", text: JSON.stringify(GOOD) }; stop.abort(); yield { type: "done" }; })(),
    };
    expect(await draftBotWith(m, "A release bot", stop.signal)).toMatchObject({ ok: false, why: "stopped" });
  });

  it("stops reading a reply that never ends", async () => {
    const m: DraftModel = { ...MODEL, complete: () => (async function* (): AsyncGenerator<ModelChunk> { for (;;) yield { type: "text", text: "x".repeat(10_000) }; })() };
    expect(await draftBotWith(m, "A release bot")).toMatchObject({ ok: false, why: "unusable" });
  });
});

describe("readInstructionsReply", () => {
  it("takes the reply as the instructions, without a code fence around it", () => {
    expect(readInstructionsReply("  Read the notes.\nReport what changed.  ")).toEqual({ ok: true, value: "Read the notes.\nReport what changed.", left: [] });
    expect(readInstructionsReply("```markdown\nRead the notes.\n```")).toEqual({ ok: true, value: "Read the notes.", left: [] });
  });

  it("refuses an empty reply and one over the instructions limit", () => {
    expect(readInstructionsReply("  \n ")).toMatchObject({ ok: false, why: "unusable" });
    const long = readInstructionsReply("i".repeat(BOT_LIMITS.instructions + 1));
    expect(long).toMatchObject({ ok: false, why: "unusable" });
    if (long.ok) throw new Error("unreachable");
    expect(long.message).toContain(BOT_LIMITS.instructions.toLocaleString());
  });
});

describe("draftInstructionsWith", () => {
  it("asks with the bot's name, role and goal, and returns the text", async () => {
    const m = says("Read the notes. Report what changed.");
    const out = await draftInstructionsWith(m, { name: "Scout", role: "Release researcher", goal: "Tell me what shipped" });
    expect(out).toEqual({ ok: true, value: "Read the notes. Report what changed.", left: [] });
    const asked = String(m.asked[0].messages[0].content);
    expect(asked).toContain("Scout");
    expect(asked).toContain("Release researcher");
    expect(asked).toContain("Tell me what shipped");
  });

  it("hands over what is written already, to build on", async () => {
    const m = says("Better instructions.");
    await draftInstructionsWith(m, { name: "Scout", role: "", goal: "", current: "Only look at tests." });
    expect(String(m.asked[0].messages[0].content)).toContain("Only look at tests.");
  });

  it("needs a role, a goal or something written to start from", async () => {
    const m = says("x");
    expect(await draftInstructionsWith(m, { name: "Scout", role: " ", goal: "" })).toMatchObject({ ok: false, why: "empty" });
    expect(m.asked).toHaveLength(0);
  });

  it("fails the same ways the bot draft does", async () => {
    const about = { name: "Scout", role: "Researcher", goal: "" };
    expect(await draftInstructionsWith(undefined, about)).toMatchObject({ ok: false, why: "no-model" });
    expect(await draftInstructionsWith(model({ type: "error", message: "rate limited" }), about)).toMatchObject({ ok: false, why: "failed" });
    expect(await draftInstructionsWith(says("   "), about)).toMatchObject({ ok: false, why: "unusable" });
    expect(await draftInstructionsWith(says("i".repeat(BOT_LIMITS.instructions + 1)), about)).toMatchObject({ ok: false, why: "unusable" });
  });
});
