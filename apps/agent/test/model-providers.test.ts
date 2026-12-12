// The model picker grouped by provider: the host's `providers` list survives parsing, unusable providers show
// as disabled options with their reason, and an older host (no providers) keeps the flat list.
import { describe, expect, it } from "vitest";
import { asModels, asProviderGroups } from "../src/platform/common";
import { modelKey } from "../src/core/tools";
import { modelOptions } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";

const ANSWER = {
  models: [
    { id: "sonnet", provider: "acp_naga", default: true },
    { id: "gpt-5", provider: "acp_codex" },
    { id: "opus", provider: "acp_naga" },
  ],
  providers: [
    { id: "acp_naga", name: "Claude Code · naga", available: true },
    { id: "acp_codex", name: "Codex", available: true },
    { id: "ollama", name: "Ollama", available: false, reason: "Ollama isn't running." },
    { id: 7, name: "junk" },
  ],
};

describe("asProviderGroups", () => {
  it("keeps well-formed providers and drops junk", () => {
    expect(asProviderGroups(ANSWER).map((p) => p.id)).toEqual(["acp_naga", "acp_codex", "ollama"]);
    expect(asProviderGroups(ANSWER)[2]).toMatchObject({ available: false, reason: "Ollama isn't running." });
  });

  it("is empty for an older host's bare list", () => {
    expect(asProviderGroups([{ id: "m" }])).toEqual([]);
    expect(asProviderGroups({ models: [] })).toEqual([]);
  });
});

describe("modelOptions", () => {
  it("groups models under their provider's name and adds a disabled option per unusable provider", () => {
    const opts = modelOptions(asModels(ANSWER), asProviderGroups(ANSWER));
    expect(opts.filter((o) => !o.disabled).map((o) => [o.group, o.label])).toEqual([
      ["Claude Code · naga", "sonnet"],
      ["Codex", "gpt-5"],
      ["Claude Code · naga", "opus"],
    ]);
    const dead = opts.filter((o) => o.disabled);
    expect(dead).toEqual([expect.objectContaining({ group: "Ollama", reason: "Ollama isn't running.", disabled: true })]);
    // Grouped chips don't repeat the provider in their subtitle.
    expect(opts[0]!.sub ?? "").not.toContain("acp_naga");
  });

  it("is the flat list when the host lists no providers", () => {
    const opts = modelOptions(asModels(ANSWER), []);
    expect(opts.every((o) => o.group === undefined && !o.disabled)).toBe(true);
    expect(opts[0]!.sub).toContain("acp_naga");
  });
});

describe("controller model providers", () => {
  const fake = (model: object) => ({
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    model,
    cap: async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  });
  const init = { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never;

  it("reads providers from catalog() and picks the default model", async () => {
    const c = new Controller(fake({ catalog: async () => ANSWER, models: async () => ANSWER.models }) as never, init);
    await c.loadModels();
    expect((c.state.modelProviders ?? []).map((p) => p.id)).toEqual(["acp_naga", "acp_codex", "ollama"]);
    expect(c.state.model).toBe(modelKey(asModels(ANSWER)[0]!));
    c.dispose();
  });

  it.each(["success", "error"])("keeps the newer provider catalog when the older request ends with %s", async (outcome) => {
    let resolveOld!: (value: unknown) => void;
    let rejectOld!: (error: Error) => void;
    const old = new Promise((resolve,reject) => { resolveOld=resolve; rejectOld=reject; });
    const latest = { models:[{ id:"fresh",provider:"fixture",default:true }],
      providers:[{ id:"fixture",name:"New provider",available:true }] };
    let calls = 0;
    const c = new Controller(fake({ catalog: () => ++calls === 1 ? old : Promise.resolve(latest) }) as never, init);
    try {
      const first = c.loadModels();
      await c.loadModels();
      if (outcome === "success") resolveOld(ANSWER);
      else rejectOld(new Error("Old catalog request failed"));
      await first;
      expect(c.state.models.map(m=>m.id)).toEqual(["fresh"]);
      expect(c.state.modelProviders?.map(p=>p.id)).toEqual(["fixture"]);
      expect(c.state.model).toBe(modelKey(asModels(latest)[0] as Parameters<typeof modelKey>[0]));
      expect(c.state.modelsError).toBeUndefined();
    } finally { await c.dispose(); }
  });

  it.each(["old-first", "new-first"])("a first send waits for the current catalog (%s)", async (order) => {
    let oldDone!: (value: unknown) => void;
    let newDone!: (value: unknown) => void;
    const old = new Promise(resolve => { oldDone=resolve; });
    const fresh = new Promise(resolve => { newDone=resolve; });
    let calls = 0;
    const c = new Controller(fake({ catalog: () => ++calls === 1 ? old : fresh }) as never, init);
    try {
      const first = c.loadModels();
      let done = false;
      const sending = c.send("Keep this draft while loading").then(() => { done = true; });
      const latest = c.loadModels();
      if (order === "old-first") {
        oldDone(ANSWER);
        await first;
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(done).toBe(false);
        expect(c.state.error).toBeUndefined();
      }
      newDone({ models:[] });
      await latest;
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(done).toBe(true);
      await sending;
      expect(c.state.error).toMatch(/Add a model/);
      expect(c.state.conv).toBeUndefined();
      expect(calls).toBe(2);
    } finally { oldDone(ANSWER); newDone({ models:[] }); await c.dispose(); }
  });

  it("falls back to models() without providers on an older SDK", async () => {
    const c = new Controller(fake({ models: async () => ANSWER.models }) as never, init);
    await c.loadModels();
    expect(c.state.models).toHaveLength(3);
    expect(c.state.modelProviders).toEqual([]);
    c.dispose();
  });
});
