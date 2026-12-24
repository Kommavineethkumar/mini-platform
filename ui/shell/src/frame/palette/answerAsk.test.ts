import { afterEach, describe, expect, it, vi } from "vitest";
import { api, HostError, readEvents } from "../../api/client";
import { askModel, type AnswerApi } from "./answerAsk";

const CAT = { models: [{ provider: "p", kind: "ollama", id: "m", default: true }], textOnlyOnce: true };
const host = (chunks: unknown[] | (() => AsyncGenerator<unknown>), catalog: unknown = CAT) => {
  const sent: unknown[] = [];
  const h = {
    appToken: async () => ({ token: "t" }), settings: async () => ({}), capAs: async () => catalog,
    capStreamAs: async function* (_t: string, cap: string, op: string, body: unknown) { sent.push({ cap, op, body }); if (typeof chunks === "function") yield* chunks(); else yield* chunks; },
  } as unknown as AnswerApi;
  return { h, sent };
};
const told = () => { const t = { text: vi.fn(), model: vi.fn() }; return t; };
const ask = (h: AnswerApi, t = told(), signal = new AbortController().signal) => askModel("dev.mini.agent", { question: "Why?" }, [{ q: "Why?", a: "", state: "asking" }], t, signal, h);
afterEach(() => vi.unstubAllGlobals());

describe("asking the model", () => {
  it("holds the call to words: an exact model, no tools, text only", async () => {
    const { h, sent } = host([{ type: "text", text: "Be" }, { type: "text", text: "cause." }, { type: "done", stopReason: "end_turn" }]), t = told();
    expect(await ask(h, t)).toEqual({ done: true });
    expect(t.text.mock.calls).toEqual([["Be"], ["Because."]]);
    expect(sent).toEqual([{ cap: "model", op: "complete", body: expect.objectContaining({ provider: "p", model: "m", tools: [], textOnly: true, messages: [{ role: "user", content: "Why?" }] }) }]);
  });
  it("sends nothing when no model is connected", async () => {
    const { h, sent } = host([], { models: [], textOnlyOnce: true });
    expect(await ask(h)).toMatchObject({ problem: { ways: ["connect"] } });
    expect(sent).toEqual([]);
  });
  it("says why when the model stops, says nothing or the host refuses", async () => {
    expect(await ask(host([{ type: "text", text: "Be" }, { type: "error", message: "overloaded" }]).h)).toMatchObject({ problem: { says: "The model could not answer: overloaded" } });
    expect(await ask(host([{ type: "done" }]).h)).toMatchObject({ problem: { says: "The model gave no answer." } });
    // biome-ignore lint/correctness/useYield: it fails before it has anything to give
    expect(await ask(host(async function* () { throw new HostError(403, { code: "denied_by_rule", message: "Not here." } as never); }).h)).toEqual({ problem: { says: "Not here.", ways: [] } });
    expect(await ask(host([{ type: "text", text: "A" }, { type: "done", stopReason: "max_tokens" }]).h)).toEqual({ done: true, cut: true });
  });
  it("is quiet once it was stopped", async () => {
    const c = new AbortController(), t = told();
    const { h } = host(async function* () { yield { type: "text", text: "A" }; c.abort(); yield { type: "text", text: "B" }; });
    expect(await ask(h, t, c.signal)).toEqual({ done: true });
    expect(t.text.mock.calls).toEqual([["A"]]);
  });
});

describe("a streamed answer from the host", () => {
  const body = (...parts: string[]) => new ReadableStream<Uint8Array>({ start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close(); } });
  it("is read event by event, however it was cut on the way", async () => {
    const got: unknown[] = [];
    for await (const e of readEvents(body('data: {"type":"te', 'xt","text":"a"}\n', '\ndata: {"n":2}\n\ndata: {"n":3}'))) got.push(e);
    expect(got).toEqual([{ type: "text", text: "a" }, { n: 2 }, { n: 3 }]);
  });
  it("turns a refusal into the host's own words", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { code: "denied_by_rule", message: "Not here." } }), { status: 403 }));
    await expect(api.capStreamAs("t", "model", "complete", {}).next()).rejects.toMatchObject({ code: "denied_by_rule", message: "Not here." });
  });
});
