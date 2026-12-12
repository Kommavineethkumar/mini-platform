// @vitest-environment happy-dom
// Pre-mended, round thirteen: Undo kept past leaving the page (pages/common/fixKeep.ts) and the connect planner for
// "No model connected" (STA-16, fixPlanners.ts models.connect). A kept fix lives on this device only, is checked field by
// field when read back, belongs to one context, and goes once its horizon has passed; its Undo is rebuilt only from data of
// exactly the shape its fix keeps.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkKept, dropKept, KEEP_MAX_MS, keepFix, KEPT_KEY, readKept, saveKept, scopeOf, type KeptFix } from "../common/fixKeep";
import { connectError, onThisComputer, planFix, reviveUndo, UNDO_HORIZON_MS, type ConnectFixContext, type ConnectedProvider } from "../common/fixPlanners";

const NOW = 1_800_000_000_000;
const rec = (over: Partial<KeptFix> = {}): KeptFix => ({
  v: 1, id: "models.routing:chat=gpt-4o", source: "models.routing", scope: "|org-1|ws", message: "A task is routed to “gpt-4o”.",
  summary: "Send Chat back to the provider default.", done: "Chat now uses the provider default.",
  diff: ["− Chat: gpt-4o", "+ Chat: Provider default"], until: NOW + UNDO_HORIZON_MS, undoFor: UNDO_HORIZON_MS,
  data: { before: { chat: "gpt-4o" } }, ...over,
});

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe("keeping a fix that ran", () => {
  it("keeps it on this device and reads it back only for the same kind of fix in the same context", () => {
    expect(saveKept(rec(), NOW)).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEPT_KEY)!)).toHaveLength(1);
    expect(readKept("models.routing", "|org-1|ws", NOW + 1000)).toEqual(rec());
    expect(readKept("models.routing", "|org-2|ws", NOW)).toBeUndefined();
    expect(readKept("models.key", "|org-1|ws", NOW)).toBeUndefined();
  });

  it("goes once the horizon has passed, and is cleared from storage when read", () => {
    saveKept(rec(), NOW);
    expect(readKept("models.routing", "|org-1|ws", NOW + UNDO_HORIZON_MS)).toBeUndefined();
    expect(localStorage.getItem(KEPT_KEY)).toBeNull();
  });

  it("replaces an older fix of the same kind in the same context, and drops on Undo", () => {
    saveKept(rec(), NOW);
    saveKept(rec({ id: "models.routing:code=x", data: { before: { code: "x" } } }), NOW);
    saveKept(rec({ source: "mcp.server", id: "mcp.server:files", data: { name: "files" } }), NOW);
    expect(readKept("models.routing", "|org-1|ws", NOW)?.id).toBe("models.routing:code=x");
    dropKept("models.routing", "|org-1|ws", "models.routing:code=x", NOW);
    expect(readKept("models.routing", "|org-1|ws", NOW)).toBeUndefined();
    expect(readKept("mcp.server", "|org-1|ws", NOW)?.id).toBe("mcp.server:files");
  });

  it("checks every record when read back: a horizon stretched past its own length, an unknown fix, bad fields or JSON are dropped", () => {
    expect(checkKept(rec(), NOW)).toBeTruthy();
    expect(checkKept(rec({ until: NOW + UNDO_HORIZON_MS + 1 }), NOW)).toBeUndefined();
    expect(checkKept(rec({ undoFor: KEEP_MAX_MS + 1, until: NOW + 1000 }), NOW)).toBeUndefined();
    expect(checkKept(rec({ source: "app.setting" as never }), NOW)).toBeUndefined();
    expect(checkKept(rec({ diff: ["x".repeat(501)] }), NOW)).toBeUndefined();
    expect(checkKept(rec({ until: Number.NaN }), NOW)).toBeUndefined();
    expect(checkKept({ ...rec(), v: 2 }, NOW)).toBeUndefined();
    localStorage.setItem(KEPT_KEY, "{not json");
    expect(readKept("models.routing", "|org-1|ws", NOW)).toBeUndefined();
    localStorage.setItem(KEPT_KEY, JSON.stringify([{ ...rec(), until: NOW + 99 * UNDO_HORIZON_MS }, rec()]));
    expect(readKept("models.routing", "|org-1|ws", NOW)).toEqual(rec());
    expect(JSON.parse(localStorage.getItem(KEPT_KEY)!)).toHaveLength(1);
  });

  it("names the context by account, organisation and workspace", () => {
    expect(scopeOf({ org: "o", workspace: "w" })).toBe("|o|w");
    expect(scopeOf(null)).toBeUndefined();
    expect(keepFix("models.routing", undefined, { update: vi.fn() })).toBeUndefined();
  });
});

describe("rebuilding Undo from what was kept", () => {
  it("routing: puts back only routes nobody set since; anything but a plain map of names is refused", async () => {
    let routing: Record<string, string> = { agent: "claude" };
    const update = vi.fn(async (change: (c: Record<string, string>) => Record<string, string>) => { routing = change({ ...routing }); });
    const undo = reviveUndo("models.routing", { before: { chat: "gpt-4o", agent: "old" } }, { update })!;
    await undo();
    expect(routing).toEqual({ agent: "claude", chat: "gpt-4o" });
    expect(reviveUndo("models.routing", { before: [] }, { update })).toBeUndefined();
    expect(reviveUndo("models.routing", { before: { chat: 5 } }, { update })).toBeUndefined();
    expect(reviveUndo("models.routing", { before: {} }, { update })).toBeUndefined();
    expect(reviveUndo("models.routing", null, { update })).toBeUndefined();
  });

  it("key: routes back only tasks still on the provider it moved them to", async () => {
    let routing: Record<string, string> = { agent: "gpt-5", chat: "llama" };
    const update = vi.fn(async (change: (c: Record<string, string>) => Record<string, string>) => { routing = change({ ...routing }); });
    await reviveUndo("models.key", { before: { agent: "claude", chat: "claude" }, to: "gpt-5" }, { update })!();
    expect(routing).toEqual({ agent: "claude", chat: "llama" });
    expect(reviveUndo("models.key", { before: { agent: "claude" } }, { update })).toBeUndefined();
  });

  it("mcp: turns that one server on again", async () => {
    const setEnabled = vi.fn(async () => {});
    await reviveUndo("mcp.server", { name: "files" }, { setEnabled })!();
    expect(setEnabled).toHaveBeenCalledWith("files", true);
    expect(reviveUndo("mcp.server", { name: "" }, { setEnabled })).toBeUndefined();
  });

  it("keepFix revives a card that offers only Undo, never a second apply", async () => {
    const update = vi.fn(async () => {});
    const k = keepFix("models.routing", "|org-1|ws", { update })!;
    const fix = k.revive(rec())!;
    expect(fix.done).toBe("Chat now uses the provider default.");
    await expect(fix.apply()).rejects.toThrow("already ran");
    await fix.undo();
    expect(update).toHaveBeenCalledTimes(1);
    expect(k.revive(rec({ scope: "|other|ws" }))).toBeUndefined();
    expect(k.revive(rec({ data: { before: "x" } }))).toBeUndefined();
  });
});

describe("models.connect: no model connected (STA-16)", () => {
  const ollama = { kind: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434", reachable: true, models: ["llama3.3", "qwen3", "phi4", "gemma3"] };
  function ctx(over: Partial<ConnectFixContext> = {}) {
    let list: ConnectedProvider[] = [];
    const c: ConnectFixContext = {
      hasModel: false, runtimes: [ollama], inOrg: false,
      connect: vi.fn(async (kind: string) => { const p = { id: "prov_1", kind, baseUrl: "http://127.0.0.1:11434" }; list = [...list, p]; return p; }),
      list: vi.fn(async () => list),
      remove: vi.fn(async (id: string) => { list = list.filter((p) => p.id !== id); }),
      ...over,
    };
    return { c, get list() { return list; }, set list(v) { list = v; } };
  }

  it("is staged only with nothing that lets the agent think and a runtime on this computer that has models", () => {
    expect(connectError({ hasModel: false, runtimes: [ollama] })?.code).toBe("no_model");
    expect(connectError({ hasModel: true, runtimes: [ollama] })).toBeUndefined();
    expect(connectError({ hasModel: false, runtimes: [{ ...ollama, reachable: false }] })).toBeUndefined();
    expect(connectError({ hasModel: false, runtimes: [{ ...ollama, models: [] }] })).toBeUndefined();
    expect(connectError({ hasModel: false, runtimes: [{ ...ollama, baseUrl: "http://10.0.0.5:11434" }] })).toBeUndefined();
    expect(onThisComputer("http://localhost:1234/v1")).toBe(true);
    expect(onThisComputer("http://[::1]:1234")).toBe(true);
    expect(onThisComputer("https://example.com")).toBe(false);
    const t = ctx({ inOrg: true });
    expect(planFix(connectError(t.c)!, t.c)).toBeUndefined();
  });

  it("names what it will connect, connects only on apply, and Undo removes exactly that provider", async () => {
    const t = ctx();
    const fix = planFix(connectError(t.c)!, t.c)!;
    expect(fix.summary).toBe("Connect Ollama on this computer, with its 4 models, so the agent can think. Nothing leaves this computer, and no key is stored.");
    expect(fix.diff).toEqual(["− Providers: none", "+ Providers: Ollama at 127.0.0.1:11434 (llama3.3, qwen3, phi4 and 1 more)"]);
    expect(t.c.connect).not.toHaveBeenCalled();
    expect(fix.keep?.()).toBeUndefined();
    await fix.apply();
    expect(t.c.connect).toHaveBeenCalledWith("ollama");
    expect(fix.keep?.()).toEqual({ id: "prov_1", kind: "ollama", baseUrl: "http://127.0.0.1:11434" });
    await fix.undo();
    expect(t.c.remove).toHaveBeenCalledWith("prov_1");
    expect(t.list).toEqual([]);
  });

  it("a kept Undo leaves a provider that was changed since, and does nothing when it is already gone", async () => {
    const t = ctx();
    t.list = [{ id: "prov_1", kind: "ollama", baseUrl: "http://127.0.0.1:9999" }];
    const undo = reviveUndo("models.connect", { id: "prov_1", kind: "ollama", baseUrl: "http://127.0.0.1:11434" }, t.c)!;
    await expect(undo()).rejects.toThrow("changed since");
    expect(t.c.remove).not.toHaveBeenCalled();
    t.list = [];
    await expect(undo()).resolves.toBeUndefined();
    expect(t.c.remove).not.toHaveBeenCalled();
    expect(reviveUndo("models.connect", { id: "prov_1" }, t.c)).toBeUndefined();
  });
});
