import { describe, expect, it } from "vitest";
import { SIDE_SYSTEM, askAside, sideTranscript } from "../src/core/side-chat";
import type { CompleteRequest, ConvItem, ModelChunk } from "../src/core/types";

const items: ConvItem[] = [
  { kind: "user", id: "u1", text: "Fix the cart total", at: 1 },
  { kind: "run", id: "i1", runId: "r1", at: 2 },
  { kind: "note", id: "n1", text: "Earlier messages were summarized", at: 3 },
  { kind: "run", id: "i2", runId: "gone", at: 4 },
];
const runs = { r1: { segments: [{ type: "thinking" as const, text: "hmm" }, { type: "text" as const, text: "Rounded in cart.ts." }] } };
const model = (chunks: ModelChunk[], seen: CompleteRequest[] = []) => async function* (req: CompleteRequest) { seen.push(req); for (const c of chunks) yield c; };

describe("side chat", () => {
  it("reads the chat as what was said and answered, without thinking, notes or runs it cannot find", () => {
    expect(sideTranscript(items, runs)).toBe("Person: Fix the cart total\n\nAssistant: Rounded in cart.ts.");
  });

  it("keeps the newest end of a long chat and says the start was left out", () => {
    const t = sideTranscript([{ kind: "user", id: "a", text: "x".repeat(50), at: 1 }, { kind: "user", id: "b", text: "the end", at: 2 }], {}, 20);
    expect(t.startsWith("(earlier messages left out)")).toBe(true);
    expect(t.endsWith("the end")).toBe(true);
  });

  it("asks once with no tools, the chat as material and the question after it", async () => {
    const seen: CompleteRequest[] = [];
    const heard: string[] = [];
    const out = await askAside(model([{ type: "thinking", text: "…" }, { type: "text", text: "In " }, { type: "text", text: "cart.ts" }, { type: "done" }], seen),
      { provider: "p", model: "m", transcript: "Person: hi", question: "  Which file?  ", onText: (t) => heard.push(t) });
    expect(out).toEqual({ ok: true, text: "In cart.ts" });
    expect(heard).toEqual(["In ", "In cart.ts"]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ provider: "p", model: "m", system: SIDE_SYSTEM, thinking: "off" });
    expect(seen[0].tools).toBeUndefined();
    expect(seen[0].messages).toEqual([{ role: "user", content: "<conversation>\nPerson: hi\n</conversation>\n\nSide question: Which file?" }]);
  });

  it("asks nothing for an empty question, and reports an error, an empty answer or a stop as such", async () => {
    const seen: CompleteRequest[] = [];
    expect(await askAside(model([], seen), { transcript: "", question: "  " })).toEqual({ ok: false, error: "Type a question first." });
    expect(seen).toHaveLength(0);
    expect(await askAside(model([{ type: "error", message: "No key" }]), { transcript: "", question: "q" })).toEqual({ ok: false, error: "No key" });
    expect(await askAside(model([{ type: "done" }]), { transcript: "", question: "q" })).toEqual({ ok: false, error: "The model gave no answer." });
    const stop = new AbortController();
    stop.abort();
    expect(await askAside(model([{ type: "text", text: "late" }]), { transcript: "", question: "q", signal: stop.signal })).toEqual({ ok: false, stopped: true });
  });
});
