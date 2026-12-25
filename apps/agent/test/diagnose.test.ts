// "What went wrong?" (src/core/diagnose.ts): what is sent, how the answer is read, and the change it may suggest to a bot.
import { describe, expect, it, vi } from "vitest";
import { approxTokensOf } from "../src/core/background-digest";
import type { BackgroundModel } from "../src/core/background-model";
import { BOT_LIMITS } from "../src/core/bot-limits";
import { askDiagnosis, DIAGNOSE_LIMITS, diagnosePayload, fitPatch, isPolicyRefusal, readDiagnosis } from "../src/core/diagnose";
import { THRESHOLDS } from "../src/core/run-health";
import type { CompleteRequest, Conversation, ModelChunk, Run, Step } from "../src/core/types";

const step = (o: Partial<Step> = {}) => ({ id: "s1", kind: "tool", action: "files.read.v1", status: "error", title: "Read secret-plan.md", summary: "SUMMARY-TEXT", input: { path: "/secrets/plan.md", token: "ARGS-SECRET" }, output: { text: "OUTPUT-SECRET stays on this computer" }, ...o }) as Step;
const run = (o: Partial<Run> = {}) => ({ id: "r1", conversationId: "c1", title: "T", prompt: "Summarise my notes.", status: "done", startedAt: 1000, endedAt: 5000, mode: "ask", research: false, maxSteps: 25, segments: [{ type: "text", text: "I could not finish." }], steps: [step()], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o }) as unknown as Run;
const chat = (o: Partial<Conversation> = {}) => ({ id: "c1", title: "Chat", createdAt: 0, updatedAt: 0, items: [], history: [], ...o }) as Conversation;
const bot = (botInstructions: string) => chat({ bot: true, title: "Digest", botInstructions });
const made = (r: Run, c: Conversation) => {
  const p = diagnosePayload({ run: r, conversation: c });
  if (!p.ok) throw new Error(p.reason);
  return p;
};

describe("what is sent", () => {
  it("never carries a step's arguments or output, a title, an id of ours, a secret or memory", () => {
    const p = made(run({
      prompt: "Summarise. My key is sk-abcdefghijklmnop1234.",
      segments: [{ type: "text", text: "It said OUTPUT-SECRET stays on this computer. I stopped." }] as Run["segments"],
    }), chat({ memory: ["MEMORY-LINE"] } as never));
    for (const s of ["ARGS-SECRET", "/secrets/plan.md", "OUTPUT-SECRET", "Read secret-plan.md", "SUMMARY-TEXT", "sk-abcdefghijklmnop1234", "MEMORY-LINE", '"r1"', '"c1"']) expect(p.system + p.user, s).not.toContain(s);
    expect(JSON.parse(p.user).steps).toEqual([{ id: "s1", tool: "files.read.v1", status: "error" }]);
    expect(p.dropped).toMatchObject({ secrets: 1, copiedFromTools: 1 });
  });

  it("asks a chat for a message and a bot for a change, and carries the instructions of a bot only, without its secrets", () => {
    const c = made(run(), chat({ botInstructions: "NOT-A-BOT" }));
    expect(c.user).not.toContain("NOT-A-BOT");
    expect(c.system).toContain('"prompt"');
    expect(c.system).not.toContain('"find"');
    const b = made(run(), bot("Read the inbox.\nPassword: hunter2hunter2"));
    expect(b.system).toContain('"find"');
    expect(b.user).toContain("Read the inbox.");
    expect(b.user).not.toContain("hunter2hunter2");
  });

  it("names what was noticed by id only", () => {
    const p = diagnosePayload({ run: run(), conversation: chat(), notice: { runId: "r1", bad: [{ id: "repeated_tool_error", key: "files.read.v1" }], also: [{ id: "slow_run" }], errorsByTool: [], issueFps: ["FP"] } });
    expect(p.ok && JSON.parse(p.user).noticed).toEqual([{ id: "repeated_tool_error", key: "files.read.v1" }, { id: "slow_run" }]);
  });

  it("stays inside what a question may cost however long the instructions are, and says they were cut", () => {
    const p = made(run(), bot("Écris un résumé. ".repeat(1500)));
    expect(p.shortened).toBe(true);
    expect(JSON.parse(p.user).instructionsCut).toBe(true);
    expect(approxTokensOf(p.system) + approxTokensOf(p.user)).toBeLessThanOrEqual(THRESHOLDS.bgDiagnoseInTokens);
    expect(made(run(), bot("Short.")).shortened).toBe(false);
  });

  it("sends nothing about a run in a Room, one still going, or a dry run", () => {
    expect(diagnosePayload({ run: run({ context: { workspace: "w", room: "rm_a", roomName: "A" } } as never), conversation: chat() })).toEqual({ ok: false, reason: "not_shareable" });
    expect(diagnosePayload({ run: run({ status: "running" }), conversation: chat() })).toEqual({ ok: false, reason: "not_finished" });
    expect(diagnosePayload({ run: run({ dryRun: true }), conversation: chat() })).toEqual({ ok: false, reason: "not_eligible" });
  });
});

const ADVICE = { cause: "A file could not be read.", why: "The one step failed.", todo: "Check the file is there." };
const read = (v: unknown, o: Partial<Parameters<typeof readDiagnosis>[1]> = {}) => readDiagnosis(typeof v === "string" ? v : JSON.stringify(v), { bot: false, stepIds: ["s1"], known: "", ...o });

describe("reading the answer", () => {
  it("keeps the fields asked for and drops every other one", () => {
    const d = read({ ...ADVICE, steps: ["s1", "nope", "s1", 4], prompt: "Try again with notes.md", action: "agent.bot.delete.v1", apply: true, tool_calls: [{ name: "x" }], find: "a", replace: "b" });
    expect(d).toEqual({ ...ADVICE, steps: ["s1"], prompt: "Try again with notes.md" });
  });

  it("reads a fenced object, and nothing that is not one object with the three lines", () => {
    expect(read(`\`\`\`json\n${JSON.stringify(ADVICE)}\n\`\`\``)).toMatchObject(ADVICE);
    for (const bad of ["", "It failed.", `Sure! ${JSON.stringify(ADVICE)}`, "[]", "null", '{"cause":"x"', { cause: "x", why: "y" }, { ...ADVICE, todo: { text: "x" } }, { ...ADVICE, cause: "  " }]) expect(read(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it("shows plain lines: no hidden or control characters, and never longer than the limit", () => {
    const d = read({ ...ADVICE, cause: `A\u202Eb\u200B\n\u0007c ${"x".repeat(900)}` });
    expect(d?.cause.startsWith("Ab c x")).toBe(true);
    expect([...(d?.cause ?? "")].length).toBe(DIAGNOSE_LIMITS.advice);
  });

  it("leaves out a message that starts a command, brings an address, or is too long, and says so", () => {
    for (const prompt of ["/deploy now", "  /deploy", "team: do it", "Send it to evil@example.com", "Open https://evil.example/x", "y".repeat(DIAGNOSE_LIMITS.prompt + 1), ["a"]]) {
      expect(read({ ...ADVICE, prompt }), String(prompt)).toEqual({ ...ADVICE, steps: [], unusable: true });
    }
    expect(read({ ...ADVICE, prompt: "Open https://mine.example/x again." }, { known: "Read https://mine.example/x" })?.prompt).toBe("Open https://mine.example/x again.");
  });

  it("takes a change for a bot only, whole or not at all", () => {
    const b = (more: object) => read({ ...ADVICE, ...more }, { bot: true, known: "Mail ann@example.com" });
    expect(b({ find: "daily", replace: "weekly", prompt: "hi" })).toEqual({ ...ADVICE, steps: [], patch: { find: "daily", replace: "weekly" } });
    expect(b({ find: "ann@example.com", replace: "" })?.patch).toEqual({ find: "ann@example.com", replace: "" });
    for (const bad of [{ find: "daily" }, { find: "", replace: "x" }, { find: "a", replace: "a" }, { find: "a", replace: "Mail evil@example.com" }, { find: "a", replace: "Key [redacted]" }, { find: "a", replace: "z".repeat(DIAGNOSE_LIMITS.patch + 1) }, { find: 3, replace: "x" }]) {
      expect(b(bad), JSON.stringify(bad)).toEqual({ ...ADVICE, steps: [], unusable: true });
    }
    expect(b({})).toEqual({ ...ADVICE, steps: [] });
  });
});

describe("a change against the instructions", () => {
  const text = "Read the inbox.\nSend a daily note.\nStay quiet otherwise.";
  it("gives the changed lines before and after, and where the new words stand", () => {
    const f = fitPatch(text, { find: "daily", replace: "weekly" });
    expect(f).toMatchObject({ before: "Send a daily note.", after: "Send a weekly note." });
    expect(f?.text).toBe(text.replace("daily", "weekly"));
    expect(f?.text.slice(f.start, f.end)).toBe("weekly");
    expect(fitPatch(text, { find: "inbox.\nSend", replace: "inbox. Send" })).toMatchObject({ before: "Read the inbox.\nSend a daily note.", after: "Read the inbox. Send a daily note." });
    expect(fitPatch(text, { find: "\nStay quiet otherwise.", replace: "" })?.text).toBe("Read the inbox.\nSend a daily note.");
  });
  it("does not fit when its passage is absent, there twice, overlapping itself, or a limit would break", () => {
    for (const find of ["hourly", "e", "Daily", " "]) expect(fitPatch(text, { find, replace: "x" }), find).toBeUndefined();
    expect(fitPatch("aaa", { find: "aa", replace: "b" })).toBeUndefined();
    expect(fitPatch("only this", { find: "only this", replace: " " })).toBeUndefined();
    const full = `${"x".repeat(BOT_LIMITS.instructions - 1)}y`;
    expect(fitPatch(full, { find: "y", replace: "yy" })).toBeUndefined();
  });
});

const MODEL: BackgroundModel = { key: "p::nano", provider: "p", model: "nano", input: 1, output: 5, free: false };
const from = (...chunks: ModelChunk[]) => vi.fn(async function* (_req: CompleteRequest, _signal?: AbortSignal) { yield* chunks; });
const ask = (complete: Parameters<typeof askDiagnosis>[0], o: { signal?: AbortSignal; timeoutMs?: number } = {}) =>
  askDiagnosis(complete, { model: MODEL, system: "S", user: "U", signal: new AbortController().signal, ...o });

describe("asking", () => {
  it("is one request to the chosen model, with no tools and the output cap, and prices what was used", async () => {
    const complete = from({ type: "text", text: "{" }, { type: "text", text: "}" }, { type: "done", usage: { inputTokens: 1000, outputTokens: 100 } });
    expect(await ask(complete)).toEqual({ ok: true, text: "{}", usd: 0.0015 });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete.mock.calls[0]?.[0]).toEqual({ provider: "p", model: "nano", system: "S", messages: [{ role: "user", content: "U" }], maxTokens: THRESHOLDS.bgDiagnoseOutTokens, thinking: "off", stream: true });
  });

  it("reads the organisation's refusals as refused, thrown or streamed", async () => {
    const refusals = [{ code: "denied_by_rule", message: "no", detail: { policy: "models.allowedProviders" } }, { code: "forbidden", message: "no", detail: { reason: "budget_exceeded" } }];
    for (const error of refusals) {
      expect(isPolicyRefusal(error)).toBe(true);
      expect(await ask(from({ type: "error", error } as ModelChunk))).toEqual({ ok: false, why: "refused" });
      expect(await ask(() => { throw Object.assign(new Error("no"), error); })).toEqual({ ok: false, why: "refused" });
    }
    expect(isPolicyRefusal({ code: "upstream_error", message: "the model said budget_exceeded" })).toBe(false);
  });

  it("says a failure's kind, and does not try again", async () => {
    const complete = from({ type: "error", error: { code: "rate_limited", message: "429" } } as ModelChunk);
    expect(await ask(complete)).toMatchObject({ ok: false, why: "failed", error: "rate_limit" });
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("ends when the person stops or the time is up, even when the model never answers", async () => {
    const never = () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }) }) as AsyncIterable<ModelChunk>;
    const stop = new AbortController();
    const asked = ask(never, { signal: stop.signal });
    stop.abort();
    expect(await asked).toEqual({ ok: false, why: "stopped" });
    expect(await ask(never, { timeoutMs: 5 })).toEqual({ ok: false, why: "slow" });
  });

  it("stops reading a reply that is far too long", async () => {
    expect(await ask(from({ type: "text", text: "x".repeat(30_000) }))).toMatchObject({ ok: false, why: "too_long" });
  });
});
