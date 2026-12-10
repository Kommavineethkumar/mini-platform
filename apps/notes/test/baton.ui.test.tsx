// @vitest-environment happy-dom
// Baton (labs): in the app, an edit the Agent makes to the open note is held while the person has the pen, rebased onto
// what they wrote, and taken only on their press; handed to the Agent, its edits go straight in until they type.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PLAN = { id: "n_1", text: "Plan\nmilk\neggs\ntea", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(),
  update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
const sdk = vi.hoisted(() => ({ listeners: new Map<string, Set<(e: unknown) => void>>(), stored: { value: undefined as unknown } }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (event: string, cb: (e: unknown) => void) => {
      let set = sdk.listeners.get(event);
      if (!set) { set = new Set(); sdk.listeners.set(event, set); }
      set.add(cb);
      return () => { set.delete(cb); };
    },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    kv: { get: vi.fn(async () => sdk.stored.value), set: vi.fn(async () => {}), delete: vi.fn(async () => {}) },
  },
}));
import { App } from "../src/App";
import { batonLab } from "../src/batonLab";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const textarea = () => host.querySelector("textarea") as HTMLTextAreaElement;
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const button = (label: string): HTMLButtonElement => must([...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label), `button ${label}`);

/** The Agent writes `text` into the note: the stored note changes and the host says so. */
async function agentWrites(text: string) {
  sdk.stored.value = { ...PLAN, text, editedBy: "agent", updatedAt: 5_000 };
  await act(async () => { for (const cb of sdk.listeners.get("storage.changed") ?? []) cb({ type: "storage.changed", at: 1, appId: "dev.mini.notes", workspace: "local:ws_1", key: "note:n_1" }); });
  await tick();
}
async function type(text: string) {
  const ta = textarea();
  ta.value = text;
  await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
}

/** What the part with this test id says. */
const said = (id: string) => host.querySelector(`[data-testid=${id}]`)?.textContent;

describe("Baton in Notes", () => {
  beforeEach(async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    apiMocks.update.mockClear();
    sdk.stored.value = undefined;
    batonLab.set(true);
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { render(null, host); batonLab.set(false); sdk.listeners.clear(); });

  it("holds an Agent edit instead of putting it under the cursor, puts the person's text back, and takes it on a press", async () => {
    expect(said("baton-strip")).toMatch(/You have the pen/);
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea");
    expect(textarea().value).toBe(PLAN.text);
    // The note is the person's again; the Agent's version is in History (the worker keeps it).
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", { text: PLAN.text }, "local:ws_1");
    expect(said("baton-marker")).toBe("1 Agent edit waiting");
    const review = host.querySelector("[data-testid=baton-review]");
    expect(review?.textContent).toMatch(/1 edit fits what you wrote/);
    expect(host.querySelector("[data-testid=baton-clean] ins")?.textContent).toBe("free-range eggs");
    await act(async () => { button("Take").click(); });
    await tick();
    expect(textarea().value).toBe("Plan\nmilk\nfree-range eggs\ntea");
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
    expect(host.querySelector("[data-testid=baton-review]")).toBeNull();
  });

  it("folds the review away while the person types, then shows a clash with both versions once they stop", async () => {
    await type("Plan\nmilk\nsix eggs\ntea");
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea");
    expect(said("baton-marker")).toBe("1 Agent edit waiting");
    expect(host.querySelector("[data-testid=baton-review]")).toBeNull();
    expect(textarea().value).toBe("Plan\nmilk\nsix eggs\ntea");
    await act(async () => { await new Promise((r) => setTimeout(r, 1_600)); });
    await tick();
    const clash = host.querySelector("[data-testid=baton-clash]");
    expect(clash?.textContent).toMatch(/Yours/);
    expect(clash?.textContent).toMatch(/six eggs/);
    expect(clash?.querySelector("ins")?.textContent).toBe("free-range eggs");
    await act(async () => { button("Keep mine").click(); });
    await tick();
    expect(textarea().value).toBe("Plan\nmilk\nsix eggs\ntea");
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
  });

  it("opens the review from the marker, takes what fits, can undo the take, and takes all that fit at once", async () => {
    await type("Plan\nmilk\neggs\ntea\n");
    await agentWrites("Plan for Saturday\nmilk\neggs\ntea\njam");
    // Pressing the marker shows the list at once, even mid-sentence.
    await act(async () => { (host.querySelector("[data-testid=baton-marker]") as HTMLButtonElement).click(); });
    await tick();
    // The title line fits; "jam" lands where the person started a new line, so it clashes.
    expect(host.querySelectorAll("[data-testid=baton-clean]").length).toBe(1);
    expect(host.querySelectorAll("[data-testid=baton-clash]").length).toBe(1);
    await act(async () => { button("Take").click(); });
    await tick();
    expect(textarea().value).toBe("Plan for Saturday\nmilk\neggs\ntea\n");
    await act(async () => { button("Undo").click(); });
    await tick();
    expect(textarea().value).toBe("Plan\nmilk\neggs\ntea\n");
    expect(host.querySelectorAll("[data-testid=baton-clean]").length).toBe(1);
    // Two more edits that fit: "Take all" takes every one that fits, and leaves the clash.
    await agentWrites("Plan\nwhole milk\neggs\nmint tea\njam");
    const all = [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Take all"));
    expect(all?.textContent).toBe("Take all 3");
    await act(async () => { must(all, "Take all").click(); });
    await tick();
    // The new write was made on the note as the person left it, so its "jam" takes the empty last line.
    expect(textarea().value).toBe("Plan for Saturday\nwhole milk\neggs\nmint tea\njam");
    // The first write's "jam" is not added a second time: it meets the lines just taken, so it waits as a clash.
    expect(host.querySelectorAll("[data-testid=baton-clean]").length).toBe(0);
    expect(host.querySelectorAll("[data-testid=baton-clash]").length).toBe(1);
    await act(async () => { button("Keep mine").click(); });
    await tick();
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
  });

  it("a repeated write holds nothing new and still gives the note back to the person", async () => {
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea");
    apiMocks.update.mockClear();
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea");
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", { text: PLAN.text }, "local:ws_1");
    expect(host.querySelector("[data-testid=baton-marker]")?.textContent).toBe("1 Agent edit waiting");
  });

  it("drops every waiting edit at once; they stay in History", async () => {
    await agentWrites("Plan for Saturday\nmilk\neggs\nmint tea");
    expect(host.querySelectorAll("[data-testid=baton-clean]").length).toBe(2);
    await act(async () => { button("Drop all").click(); });
    await tick();
    expect(textarea().value).toBe(PLAN.text);
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
    expect(host.querySelector("[data-testid=baton-review]")).toBeNull();
  });

  it.each(["Take all 2", "Drop all"])("requires a fresh bulk review when another Agent edit arrives before %s", async (action) => {
    await agentWrites("Plan for Saturday\nmilk\neggs\nmint tea");
    const old = button(action);
    sdk.stored.value = { ...PLAN, text: "Plan for Saturday\nmilk\nfree-range eggs\nmint tea", editedBy: "agent", updatedAt: 6_000 };
    await act(async () => {
      for (const cb of sdk.listeners.get("storage.changed") ?? []) cb({ type: "storage.changed", at: 1, appId: "dev.mini.notes", workspace: "local:ws_1", key: "note:n_1" });
      await Promise.resolve();
      expect(said("baton-marker")).toBe("2 Agent edits waiting");
      old.click();
    });
    await tick();
    expect(textarea().value).toBe(PLAN.text);
    expect(said("baton-marker")).toBe("3 Agent edits waiting");
    const fresh = button(action === "Drop all" ? "Drop all" : "Take all 3");
    await act(async () => fresh.click());
    await tick();
    expect(said("baton-marker")).toBeUndefined();
    expect(textarea().value).toBe(action === "Drop all" ? PLAN.text : "Plan for Saturday\nmilk\nfree-range eggs\nmint tea");
  });

  it("handed to the Agent, its edits go straight in; typing takes the pen back", async () => {
    await act(async () => { button("Hand to the Agent").click(); });
    await tick();
    expect(host.querySelector("[data-testid=baton-strip]")?.textContent).toMatch(/The Agent has the pen/);
    apiMocks.update.mockClear();
    await agentWrites("Plan\nmilk\neggs\ntea\njam");
    expect(textarea().value).toBe("Plan\nmilk\neggs\ntea\njam");
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
    await type("Plan\nmilk\neggs\ntea\njam!");
    expect(host.querySelector("[data-testid=baton-strip]")?.textContent).toMatch(/You have the pen/);
  });

  it("leaves the pane's own saves and anyone else's writes alone", async () => {
    sdk.stored.value = { ...PLAN, text: "Plan\nfrom another pane" };
    await act(async () => { for (const cb of sdk.listeners.get("storage.changed") ?? []) cb({ type: "storage.changed", at: 1, appId: "dev.mini.notes", workspace: "local:ws_1", key: "note:n_1" }); });
    await tick();
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
    sdk.stored.value = { ...PLAN, editedBy: "agent" };
    await act(async () => { for (const cb of sdk.listeners.get("storage.changed") ?? []) cb({ type: "storage.changed", at: 1, appId: "dev.mini.notes", workspace: "local:ws_1", key: "note:n_2" }); });
    await tick();
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
  });

  it("with the lab off, shows nothing and does not listen", async () => {
    await act(async () => { batonLab.set(false); });
    await tick();
    expect(host.querySelector("[data-testid=baton-strip]")).toBeNull();
    expect(sdk.listeners.get("storage.changed")?.size ?? 0).toBe(0);
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea");
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
  });

  it("turned off with an edit waiting: says it was set aside, puts nothing in, and leaves the person's text", async () => {
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea");
    expect(host.querySelector("[data-testid=baton-marker]")?.textContent).toBe("1 Agent edit waiting");
    const toast = (await import("@mini/sdk")).mini.ui.toast as ReturnType<typeof vi.fn>;
    toast.mockClear();
    await act(async () => { batonLab.set(false); });
    await tick();
    expect(toast).toHaveBeenCalledWith("1 Agent edit was set aside, not put in. It is in that note's History.");
    expect(textarea().value).toBe(PLAN.text);
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
    expect(host.querySelector("[data-testid=baton-review]")).toBeNull();
  });
});

describe("Baton's switch arriving as Notes starts", () => {
  afterEach(() => { render(null, host); batonLab.set(false); sdk.listeners.clear(); });

  it("is not missed when it lands between the first render and the first effect (lab on, then open or reload)", async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    sdk.stored.value = undefined;
    // No act(): the effects have not run yet when the shell's `baton.state` (sent right after `init`) is heard.
    render(<App />, host);
    batonLab.set(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    await tick();
    expect(host.querySelector("[data-testid=baton-strip]")?.textContent).toMatch(/You have the pen/);
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea");
    expect(host.querySelector("[data-testid=baton-marker]")?.textContent).toBe("1 Agent edit waiting");
  });
});
