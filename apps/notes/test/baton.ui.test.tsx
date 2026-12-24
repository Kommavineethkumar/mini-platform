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
const sdk = vi.hoisted(() => ({
  listeners: new Map<string, Set<(e: unknown) => void>>(), stored: { value: undefined as unknown },
  kept: new Map<string, unknown>(), heldUnreadable: false, heldWriteRefused: false,
}));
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
    // The note itself is `stored.value`; any other key (Baton's kept list, `held:<id>`) lives in `kept`.
    kv: {
      get: vi.fn(async (key: string) => {
        if (sdk.heldUnreadable && key === "held:n_1") throw new Error("Could not read the waiting edits");
        return key.startsWith("note:") ? sdk.stored.value : sdk.kept.get(key);
      }),
      set: vi.fn(async (key: string, value: unknown) => {
        if (sdk.heldWriteRefused && key === "held:n_1") throw new Error("Could not keep the waiting edits");
        if (!key.startsWith("note:")) sdk.kept.set(key, value);
      }),
      delete: vi.fn(async (key: string) => { sdk.kept.delete(key); }),
    },
  },
}));
import { App } from "../src/App";
import { batonLab } from "../src/batonLab";
import { heldFrom, packHeld, unpackHeld } from "../src/baton";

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
    sdk.kept.clear();
    sdk.heldUnreadable = false;
    batonLab.set(true);
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => { render(null, host); batonLab.set(false); sdk.listeners.clear(); sdk.heldUnreadable = false; });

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

  it("lets a person see all lines of a held edit before deciding whether to take it", async () => {
    const extra = ["one", "two", "three", "four", "five", "six", "seven", "eight"];
    await agentWrites(`${PLAN.text}\n${extra.join("\n")}`);
    const review = must(host.querySelector("[data-testid=baton-clean]"));
    expect(review.querySelector("ins")?.textContent).toContain("six");
    expect(review.querySelector("ins")?.textContent).not.toContain("eight");
    apiMocks.update.mockClear();
    const more = button("Show 2 more lines");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await act(() => more.click());
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(review.querySelector("ins")?.textContent).toBe(extra.join("\n"));
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(textarea().value).toBe(PLAN.text);
    await act(() => button("Show fewer lines").click());
    expect(review.querySelector("ins")?.textContent).not.toContain("eight");
  });

  it("keeps the held Agent edit after Later and an obsolete Take", async () => {
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea");
    expect(textarea().value).toBe(PLAN.text);
    const take = button("Take"), later = button("Later");
    apiMocks.update.mockClear();
    await act(() => { later.click(); take.click(); });
    await tick();
    expect(textarea().value).toBe(PLAN.text);
    expect(said("baton-marker")).toBe("1 Agent edit waiting");
    expect(apiMocks.update).not.toHaveBeenCalled();
    await act(() => { (host.querySelector("[data-testid=baton-marker]") as HTMLButtonElement).click(); });
    await act(() => button("Take").click());
    await tick();
    expect(textarea().value).toBe("Plan\nmilk\nfree-range eggs\ntea");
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

  it.each(["unchanged", "off", "off-on"] as const)("keeps a pending handoff within its enabled visit (%s)", async (mode) => {
    const text = `${PLAN.text}\nshopping list`;
    let finish!: (saved: typeof PLAN) => void;
    const held = new Promise<typeof PLAN>((resolve) => { finish = resolve; });
    apiMocks.update.mockImplementationOnce(() => held);
    const ta = textarea();
    const hand = button("Hand to the Agent");
    try {
      await act(() => {
        ta.value = text;
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        hand.click();
      });
      await tick();
      expect(apiMocks.update).toHaveBeenCalledExactlyOnceWith(PLAN.id, { text }, "local:ws_1");
      expect(said("baton-strip")).toMatch(/You have the pen/);
      if (mode !== "unchanged") {
        await act(() => { batonLab.set(false); if (mode === "off-on") batonLab.set(true); });
        await tick();
      }
      if (mode === "off") expect(said("baton-strip")).toBeUndefined();
      await act(async () => {
        finish({ ...PLAN, text, updatedAt: 4_000 });
        await held;
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });
      await tick();
      if (mode === "off") {
        await act(() => batonLab.set(true));
        await tick();
      }
      expect(textarea().value).toBe(text);
      expect(apiMocks.update).toHaveBeenCalledTimes(1);
      if (mode === "unchanged") {
        expect(said("baton-strip")).toMatch(/The Agent has the pen/);
      } else {
        expect(said("baton-strip")).toMatch(/You have the pen/);
        await act(() => button("Hand to the Agent").click());
        await tick();
        expect(said("baton-strip")).toMatch(/The Agent has the pen/);
        expect(apiMocks.update).toHaveBeenCalledTimes(1);
      }
    } finally {
      finish({ ...PLAN, text, updatedAt: 4_000 });
    }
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
    expect(toast).toHaveBeenCalledWith("1 Agent edit was set aside, not put in. It waits with that note on this device, and is in its History.");
    expect(textarea().value).toBe(PLAN.text);
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
    expect(host.querySelector("[data-testid=baton-review]")).toBeNull();
  });
});

describe("Baton: words, a reload and History", () => {
  beforeEach(async () => {
    apiMocks.list.mockResolvedValue([PLAN]);
    apiMocks.update.mockClear();
    apiMocks.revisions.mockResolvedValue([]);
    sdk.stored.value = undefined;
    sdk.kept.clear();
    sdk.heldUnreadable = false;
    sdk.heldWriteRefused = false;
    batonLab.set(true);
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(() => {
    render(null, host); batonLab.set(false); sdk.listeners.clear();
    sdk.heldUnreadable = false; sdk.heldWriteRefused = false;
  });

  it("lays the Agent's word into a line the person changed when they changed different words, and takes it on a press", async () => {
    await type("Plan\nmilk and honey\neggs\ntea");
    await agentWrites("Plan\nwhole milk\neggs\ntea");
    await act(async () => { (host.querySelector("[data-testid=baton-marker]") as HTMLButtonElement).click(); });
    await tick();
    expect(host.querySelector("[data-testid=baton-clash]")).toBeNull();
    const item = must(host.querySelector("[data-testid=baton-clean]"), "the edit");
    expect(item.textContent).toMatch(/Yours/);
    expect(item.querySelector("ins")?.textContent).toBe("whole milk and honey");
    expect(item.textContent).toMatch(/changed different words here, so both are kept/);
    // Nothing is in the note before the press.
    expect(textarea().value).toBe("Plan\nmilk and honey\neggs\ntea");
    await act(async () => { button("Take").click(); });
    await tick();
    expect(textarea().value).toBe("Plan\nwhole milk and honey\neggs\ntea");
  });

  it("still shows a clash with both versions when both changed the same word", async () => {
    await type("Plan\nmilk\nsix eggs\ntea");
    await agentWrites("Plan\nmilk\nbrown eggs\ntea");
    await act(async () => { (host.querySelector("[data-testid=baton-marker]") as HTMLButtonElement).click(); });
    await tick();
    expect(host.querySelector("[data-testid=baton-clean]")).toBeNull();
    expect(host.querySelector("[data-testid=baton-clash] ins")?.textContent).toBe("brown eggs");
  });

  it("keeps the held list beside the note on this device, and removes it once it is taken or dropped", async () => {
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea\njam");
    const kept = unpackHeld(sdk.kept.get("held:n_1"));
    expect(kept?.held.map((h) => h.lines)).toEqual([["free-range eggs"], ["jam"]]);
    expect(kept?.agentLast).toBe("Plan\nmilk\nfree-range eggs\ntea\njam");
    await act(async () => { button("Take").click(); });
    await tick();
    expect(unpackHeld(sdk.kept.get("held:n_1"))?.held.map((h) => h.lines)).toEqual([["jam"]]);
    await act(async () => { button("Drop").click(); });
    await tick();
    expect(sdk.kept.has("held:n_1")).toBe(false);
    expect(textarea().value).toBe("Plan\nmilk\nfree-range eggs\ntea");
  });

  it("brings the held edits back after the pane reloads, and they can still be taken", async () => {
    await agentWrites("Plan\nmilk\nfree-range eggs\ntea");
    expect(sdk.kept.has("held:n_1")).toBe(true);
    // The pane goes away and comes back (a reload): the note was put back to the person's text, unstamped.
    render(null, host);
    sdk.listeners.clear();
    sdk.stored.value = { ...PLAN, updatedAt: 6_000 };
    await act(async () => { render(<App />, host); });
    await tick();
    expect(textarea().value).toBe(PLAN.text);
    expect(said("baton-marker")).toBe("1 Agent edit waiting");
    expect(host.querySelector("[data-testid=baton-clean] ins")?.textContent).toBe("free-range eggs");
    await act(async () => { button("Take").click(); });
    await tick();
    expect(textarea().value).toBe("Plan\nmilk\nfree-range eggs\ntea");
    expect(sdk.kept.has("held:n_1")).toBe(false);
  });

  it("does not replace waiting edits when their list cannot be read, and recovers both on focus", async () => {
    render(null, host);
    sdk.listeners.clear();
    const prior = packHeld(heldFrom(PLAN.text, "Plan\noat milk\neggs\ntea", () => "old1"), null);
    sdk.kept.set("held:n_1", prior);
    sdk.heldUnreadable = true;
    const kv = (await import("@mini/sdk")).mini.kv;
    const set = kv.set as ReturnType<typeof vi.fn>;
    const remove = kv.delete as ReturnType<typeof vi.fn>;
    set.mockClear(); remove.mockClear();
    await act(async () => { render(<App />, host); });
    await tick();
    await agentWrites("Plan\nmilk\neggs\ntea\njam");
    expect(said("baton-marker")).toBe("1 Agent edit waiting");
    expect(textarea().value).toBe(PLAN.text);
    expect(sdk.kept.get("held:n_1")).toBe(prior);
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    sdk.heldUnreadable = false;
    sdk.stored.value = { ...PLAN, updatedAt: 6_000 };
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await tick();
    expect(said("baton-marker")).toBe("2 Agent edits waiting");
    expect(unpackHeld(sdk.kept.get("held:n_1"))?.held.map((h) => h.lines)).toEqual([["oat milk"], ["jam"]]);
    expect(set).toHaveBeenCalledTimes(1);
    expect(textarea().value).toBe(PLAN.text);
    await act(() => { button("Take all 2").click(); });
    await tick();
    expect(textarea().value).toBe("Plan\noat milk\neggs\ntea\njam");
    expect(sdk.kept.has("held:n_1")).toBe(false);
  });

  it("does not say all edits were kept when the recovered list is refused on write", async () => {
    render(null, host);
    sdk.listeners.clear();
    const prior = packHeld(heldFrom(PLAN.text, "Plan\noat milk\neggs\ntea", () => "old1"), null);
    sdk.kept.set("held:n_1", prior);
    sdk.heldUnreadable = true;
    await act(async () => { render(<App />, host); });
    await tick();
    await agentWrites("Plan\nmilk\neggs\ntea\njam");
    sdk.heldUnreadable = false;
    sdk.heldWriteRefused = true;
    sdk.stored.value = { ...PLAN, updatedAt: 6_000 };
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await tick();
    expect(said("baton-marker")).toBe("2 Agent edits waiting");
    expect(sdk.kept.get("held:n_1")).toBe(prior);
    expect(textarea().value).toBe(PLAN.text);
    const toast = (await import("@mini/sdk")).mini.ui.toast as ReturnType<typeof vi.fn>;
    toast.mockClear();
    await act(() => { batonLab.set(false); });
    await tick();
    expect(toast).toHaveBeenCalledWith("The Agent's edits were not put in. Notes could not confirm that all waiting edits were kept. The Agent's text is still in History.");
    expect(toast.mock.calls.every(([line]) => !String(line).includes("wait with that note"))).toBe(true);
    expect(textarea().value).toBe(PLAN.text);
  });

  it("reads back nothing that is not a held list, and with the lab off reads nothing at all", async () => {
    render(null, host);
    sdk.listeners.clear();
    sdk.kept.set("held:n_1", { v: 1, texts: ["x"], edits: [{ id: "bad id!", b: 0, start: 0, end: 0, lines: [] }], at: 1 });
    await act(async () => { render(<App />, host); });
    await tick();
    expect(host.querySelector("[data-testid=baton-marker]")).toBeNull();
    render(null, host);
    sdk.listeners.clear();
    batonLab.set(false);
    sdk.kept.set("held:n_1", packHeld(heldFrom(PLAN.text, "Plan\nmilk\nfree-range eggs\ntea", () => "k1"), null));
    const get = (await import("@mini/sdk")).mini.kv.get as ReturnType<typeof vi.fn>;
    get.mockClear();
    await act(async () => { render(<App />, host); });
    await tick();
    expect(get).not.toHaveBeenCalledWith("held:n_1", expect.anything());
    expect(host.querySelector("[data-testid=baton-strip]")).toBeNull();
  });

  it("names the Agent's held text in the note's History as \"held, from the Agent\"", async () => {
    const agent = "Plan\nmilk\nfree-range eggs\ntea";
    await agentWrites(agent);
    apiMocks.revisions.mockResolvedValue([
      { id: "r_agent", text: agent, at: 5_000, savedAt: 5_100, title: "Plan", words: 5 },
      { id: "r_old", text: "Plan\nmilk", at: 1_000, savedAt: 2_000, title: "Plan", words: 2 },
    ]);
    await act(async () => { button("History").click(); });
    await tick();
    const slider = must(host.querySelector('.mk-rewind [role="slider"]') as HTMLElement | null, "slider");
    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    await tick();
    expect(host.querySelector(".mk-rewind-sum")?.textContent).toMatch(/held, from the Agent$/);
    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    await tick();
    expect(host.querySelector(".mk-rewind-sum")?.textContent).not.toMatch(/held, from the Agent/);
    // Once it is dropped (from the note as it is now) it is no longer held, and History stops saying so.
    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    await tick();
    await act(async () => { button("Drop").click(); });
    await tick();
    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    await tick();
    expect(host.querySelector(".mk-rewind-sum")?.textContent).toMatch(/^5 words/);
    expect(host.querySelector(".mk-rewind-sum")?.textContent).not.toMatch(/held, from the Agent/);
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
