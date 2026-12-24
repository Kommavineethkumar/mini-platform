import { describe, expect, it } from "vitest";
import type { DetectedAgent, DetectedView, ProviderDiscovery } from "../api/client";
import { connectModelAsk, openConnectModel } from "../state/connectModel";
import { foundRows, modelReady, modelsFor, ollamaEmpty } from "./connectModelLogic";

const agent = (o: Partial<DetectedAgent>): DetectedAgent => ({ id: "claude", name: "Claude Code", binaryPath: "/bin/claude", state: "needsSignIn", reason: null, registration: null, command: "claude", args: [], ...o });
const view = (agents: DetectedAgent[], envProviders: DetectedView["envProviders"] = []): DetectedView => ({ locked: false, agents, envProviders });
const runtimes = (models: string[], reachable = true): ProviderDiscovery => ({ runtimes: [{ kind: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434", reachable, models }, { kind: "lm_studio", label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", reachable: false, models: [] }] });

describe("what the sheet offers", () => {
  it("puts what works in one press first, and leaves out what is not there", () => {
    const rows = foundRows(view([agent({})]), runtimes(["llama3.2"]), []);
    expect(rows.map((r) => [r.name, r.step])).toEqual([["Ollama", "connect"], ["Claude Code", "signIn"]]);
  });

  it("does not offer to connect a runtime with no model, or one that is connected", () => {
    expect(foundRows(undefined, runtimes([]), [])).toMatchObject([{ name: "Ollama", step: "none", note: "No model yet" }]);
    expect(ollamaEmpty(runtimes([]))).toBe(true);
    expect(foundRows(undefined, runtimes(["a"]), [{ kind: "ollama" }])).toMatchObject([{ step: "none", note: "Connected" }]);
  });

  it("offers to use a signed-in tool that is off, and never shows one the person removed", () => {
    const registration = { id: "acp_1", allowTurns: false, status: { models: ["x", "y"] } } as never;
    expect(foundRows(view([agent({ state: "ready", registration }), agent({ id: "codex", state: "removed" })]), undefined, [])).toMatchObject([{ step: "use" }]);
  });

  it("counts a model only when there is one to think with", () => {
    expect(modelReady([], view([agent({})]))).toBe(false);
    expect(modelReady([{ models: [] }], undefined)).toBe(false);
    expect(modelReady([{ models: ["m"] }], undefined)).toBe(true);
  });
});

describe("the models saved with a key", () => {
  it("leads with the usual model under its dated name, and leaves out what cannot chat", () => {
    expect(modelsFor("anthropic", "claude-sonnet-4-5", ["claude-opus-4-1", "claude-sonnet-4-5-20250929"])).toEqual(["claude-sonnet-4-5-20250929", "claude-opus-4-1"]);
    expect(modelsFor("openai", "gpt-5", ["text-embedding-3-small", "gpt-4o-realtime-preview", "gpt-4o", "gpt-5"])).toEqual(["gpt-5", "gpt-4o"]);
  });
  it("falls back to the usual model when the provider could not be asked", () => {
    expect(modelsFor("openai", "gpt-5", [])).toEqual(["gpt-5"]);
  });
});

describe("the ask", () => {
  it("is only for Settings › Agent › Models with a known way", () => {
    connectModelAsk.value = null;
    expect(openConnectModel({ section: "models" })).toBe(false);
    expect(openConnectModel({ section: "vault", connect: "key" })).toBe(false);
    expect(openConnectModel({ section: "models", connect: "rm -rf" })).toBe(false);
    expect(connectModelAsk.value).toBeNull();
    expect(openConnectModel({ section: "models", connect: "key" })).toBe(true);
    expect(connectModelAsk.value).toEqual({ first: "key" });
    connectModelAsk.value = null;
  });
});
