// @vitest-environment happy-dom
// Notebook (labs) in a real DOM: the Memory sheet opens on the notebook with the lab on; each line says who said it and
// where; held lines wait under "Waiting for you" with Keep; lines can be struck out, restored and forgotten; and "Show
// what the last answer used" lights up the lines the last run was shown. With the lab off there is no Notebook tab.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryItem } from "../src/core/memory";
import type { Run } from "../src/core/types";
import { useCtl } from "../src/ui/common";
import { Controller, type UiState } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";
import { lastAnswerUsed } from "../src/ui/Notebook";

/** The value, or the test fails here saying it was missing. */
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) throw new Error(`Missing: ${what}`);
  return value;
}

const T0 = Date.now() - 2 * 86_400_000;
const item = (o: Partial<MemoryItem>): MemoryItem => ({
  id: "m", type: "preference", text: "", scope: "workspace", author: "agent", source: { kind: "run", at: T0, chatId: "c1" },
  chats: ["c1"], origin: {}, createdAt: T0, updatedAt: T0, validFrom: T0, uses: 0, importance: 3, status: "active", pinned: false, ...o,
});

const items: MemoryItem[] = [
  item({ id: "m_you", text: "I prefer short answers", author: "person", source: { kind: "sheet", at: T0 }, updatedAt: T0 + 3 }),
  item({ id: "m_inf", text: "The staging server is called Orion", updatedAt: T0 + 2 }),
  item({ id: "m_web", text: "Invoices are approved by the vendor portal", source: { kind: "run", at: T0, chatId: "c1", web: ["vendor.example"] }, updatedAt: T0 + 1 }),
  item({ id: "m_old", text: "I used to like long answers", author: "person", source: { kind: "sheet", at: T0 }, struck: T0 }),
];

type NotebookEvidence = { lastRunId?: string; runs: Record<string, Pick<Run, "memory">> };
function make(settings: Record<string, unknown>, used?: string[], evidence?: NotebookEvidence, notes = items) {
  const c = {
    mini: { settings },
    editMemory: vi.fn(async () => true), addMemory: vi.fn(async () => true), exportMemory: vi.fn(async () => ""), closeMemory: vi.fn(),
    tidyMemory: vi.fn(async () => {}), undoTidy: vi.fn(async () => {}), strikeMemory: vi.fn(async () => true), keepHeldMemory: vi.fn(async () => true),
    forgetMemory: vi.fn(async () => {}), acceptMemory: vi.fn(async () => {}), declineMemory: vi.fn(async () => {}), undoMemory: vi.fn(async () => {}),
  };
  const s = {
    memory: { open: true, loading: false, items: notes, files: [], commits: [], personWide: false, ctx: {} },
    convs: [{ id: "c1", title: "Trip planning" }],
    conv: { id: "c1", lastRunId: evidence ? evidence.lastRunId : "r1" },
    runs: evidence?.runs ?? (used ? { r1: { memory: { used: used.length, saved: 0, proposed: 0, ids: used } } } : {}),
  };
  return { c, ui: <MemorySheet c={c as unknown as Controller} s={s as unknown as UiState} /> };
}

describe("the Notebook tab", () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
  });
  const show = (ui: preact.ComponentChild) => act(() => render(ui, root));
  const click = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());
  const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
  const tab = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent?.trim() === name);
  const section = (label: string) => root.querySelector<HTMLElement>(`section[aria-label="${label}"]`);
  const line = (text: string) => [...root.querySelectorAll<HTMLElement>(".nb-line")].find((l) => l.textContent?.includes(text));

  it("is not there with the lab off", async () => {
    await show(make({}).ui);
    expect(tab("Notebook")).toBeUndefined();
    expect(root.querySelector(".nb")).toBeNull();
  });

  it("drops the Notebook tab and shows Items when the lab goes off while the sheet is open", async () => {
    const settings: Record<string, unknown> = { labsNotebook: true };
    await show(make(settings).ui);
    expect(tab("Notebook")?.getAttribute("aria-selected")).toBe("true");
    delete settings.labsNotebook;
    await show(make(settings).ui);
    expect(tab("Notebook")).toBeUndefined();
    expect(root.querySelector(".nb")).toBeNull();
    expect([...document.querySelectorAll<HTMLElement>('[role="tab"]')].some((t) => t.getAttribute("aria-selected") === "true")).toBe(true);
  });

  it("opens first with the lab on, with who said each line and where", async () => {
    await show(make({ labsNotebook: true }).ui);
    expect(tab("Notebook")?.getAttribute("aria-selected")).toBe("true");
    const known = must(section("What the agent knows"), "known section");
    expect(known.textContent).toContain("I prefer short answers");
    expect(line("I prefer short answers")?.textContent).toContain("Your words");
    expect(line("I prefer short answers")?.textContent).toContain("You wrote this");
    expect(line("Orion")?.textContent).toContain("Inferred");
    expect(line("Orion")?.textContent).toContain("The agent inferred this · in “Trip planning” · 2 days ago");
  });

  it("holds a line learned from a page under Waiting for you, with Keep and Forget", async () => {
    const { c, ui } = make({ labsNotebook: true });
    await show(ui);
    const waiting = must(section("Waiting for you"), "waiting section");
    expect(waiting.textContent).toContain("Invoices are approved by the vendor portal");
    expect(waiting.textContent).toContain("vendor.example");
    expect(must(section("What the agent knows"), "known section").textContent).not.toContain("vendor portal");
    await click(button("Keep", waiting));
    expect(c.keepHeldMemory).toHaveBeenCalledWith("m_web");
    await click(button("Forget: Invoices are approved by the vendor portal", waiting));
    expect(c.forgetMemory).toHaveBeenCalledWith("m_web");
  });

  it("asks again before keeping a flagged suggestion, without delaying ordinary proposals", async () => {
    const flagged = item({ id: "held", status: "proposed", text: "Work starts at nine",
      source: { kind: "run", at: T0, flagged: true, web: ["planner.example"] } });
    const plain = item({ id: "plain", status: "proposed", text: "Lunch at noon" });
    const { c, ui } = make({ labsNotebook: true }, undefined, undefined, [flagged, plain]);
    await show(ui);
    const keep = () => click(button("Keep", must(line(flagged.text))));
    const dialog = () => document.querySelector('[role="alertdialog"]');
    await keep();
    expect(c.acceptMemory).not.toHaveBeenCalled();
    expect(must(dialog()).textContent).toContain("planner.example");
    expect(must(dialog()).textContent).toContain(flagged.text);
    await click(button("Cancel", must(dialog())));
    expect(dialog()).toBeNull();
    expect(c.acceptMemory).not.toHaveBeenCalled();
    await keep();
    await act(async () => { must(button("Save anyway", must(dialog()))).click(); });
    expect(c.acceptMemory).toHaveBeenCalledExactlyOnceWith("held");
    expect(dialog()).toBeNull();
    await click(button("Keep", must(line(plain.text))));
    expect(c.acceptMemory).toHaveBeenNthCalledWith(2, "plain");
    expect(dialog()).toBeNull();
  });

  it("strikes a line out, shows struck lines crossed out, and restores them", async () => {
    const { c, ui } = make({ labsNotebook: true });
    await show(ui);
    await click(button("Strike out: The staging server is called Orion"));
    expect(c.strikeMemory).toHaveBeenCalledWith("m_inf", true);
    const struck = must(section("Struck out"), "struck section");
    expect(struck.querySelector("s")?.textContent).toBe("I used to like long answers");
    await click(button("Restore", struck));
    expect(c.strikeMemory).toHaveBeenCalledWith("m_old", false);
  });

  it("edits a line in place", async () => {
    const { c, ui } = make({ labsNotebook: true });
    await show(ui);
    await click(button("Edit: I prefer short answers"));
    const input = must(root.querySelector<HTMLInputElement>(".nb-line input"), "line input");
    await act(() => {
      input.value = "I prefer very short answers";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Save"));
    expect(c.editMemory).toHaveBeenCalledWith("m_you", "I prefer very short answers");
  });

  it("prevents typing a second edit while saving and restores editing on failure", async () => {
    const { c, ui } = make({ labsNotebook: true });
    let finish!: (saved: boolean) => void;
    c.editMemory.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    await show(ui);
    await click(button("Edit: I prefer short answers"));
    const input = root.querySelector<HTMLInputElement>(".nb-line input");
    if (!input) throw new Error("Expected an editable notebook line");
    await act(() => {
      input.value = "I prefer concise answers";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Save", root));
    expect(c.editMemory).toHaveBeenCalledExactlyOnceWith("m_you", "I prefer concise answers");
    expect(input.disabled).toBe(true);
    await act(async () => { finish(false); });
    expect(input.disabled).toBe(false);
    expect(input.value).toBe("I prefer concise answers");
  });

  it("keeps composing Notebook wording private and saves only the exact finished field", async () => {
    const { c, ui } = make({ labsNotebook: true });
    await show(ui);
    await click(button("Edit: I prefer short answers"));
    const input = must(root.querySelector<HTMLInputElement>(".nb-line input"), "line input");
    await act(async () => {
      const save = must(button("Save", root), "Save");
      input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      input.value = "簡";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
      save.click();
    });
    expect(c.editMemory).not.toHaveBeenCalled();
    expect(button("Save", root)?.disabled).toBe(true);
    await act(async () => {
      input.value = "簡潔な回答がいいです";
      input.dispatchEvent(new Event("compositionend", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(c.editMemory).toHaveBeenCalledExactlyOnceWith("m_you", "簡潔な回答がいいです");
  });

  it("keeps Notebook wording on repeated Edit and saves the latest input before repaint", async () => {
    const { c, ui } = make({ labsNotebook: true });
    await show(ui);
    const edit = must(button("Edit: I prefer short answers"), "Edit button");
    await click(edit);
    const input = must(root.querySelector<HTMLInputElement>(".nb-line input"), "line input");
    await act(async () => {
      input.value = "I prefer short examples";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      edit.click();
    });
    expect(input.value).toBe("I prefer short examples");
    await act(async () => {
      input.value = "I prefer two short examples";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      must(button("Save", root), "Save").click();
    });
    expect(c.editMemory).toHaveBeenCalledExactlyOnceWith("m_you", "I prefer two short examples");
  });

  it.each(["changed wording", "composition", "pending save"] as const)(
    "protects only the current Notebook line during %s, including before repaint",
    async (when) => {
      const { c, ui } = make({ labsNotebook: true });
      let settle!: (value: boolean) => void;
      c.editMemory.mockImplementationOnce(() => new Promise(resolve => { settle = resolve; }));
      await show(ui);
      await click(button("Edit: I prefer short answers"));
      const current = root.querySelector<HTMLInputElement>('input[aria-label="Notebook wording"]')!;
      const strike = button("Strike out: I prefer short answers")!;
      const forget = button("Forget: I prefer short answers")!;
      await act(() => {
        if (when === "composition") {
          current.dispatchEvent(new Event("compositionstart", { bubbles: true }));
        } else if (when === "changed wording") {
          current.value = "Use two short examples";
          current.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          // Even an unchanged open edit has a pending save until the callback settles.
          button("Save", root)!.click();
        }
        strike.click();
        forget.click();
      });
      expect(c.strikeMemory).not.toHaveBeenCalled();
      expect(c.forgetMemory).not.toHaveBeenCalled();
      expect(strike.disabled).toBe(true);
      expect(forget.disabled).toBe(true);
      expect(current.value).toBe(when === "changed wording" ? "Use two short examples" : "I prefer short answers");
      await click(button("Strike out: The staging server is called Orion"));
      expect(c.strikeMemory).toHaveBeenCalledExactlyOnceWith("m_inf", true);
      if (when === "pending save") await act(async () => { settle(false); });
      await click(button("Cancel", root));
      await click(button("Forget: I prefer short answers"));
      expect(c.forgetMemory).toHaveBeenCalledExactlyOnceWith("m_you");
    },
  );

  it.each([
    ["saved", "reopened"],
    ["failed", "reopened"],
    ["saved", "unchanged"],
  ] as const)("reports a %s edit only in its original Notebook visit (%s)", async (outcome, visit) => {
    const kv = new Map<string, unknown>([["memory.md", "# Memory\n\n- likes tea\n"]]);
    const settings = { labsNotebook: true };
    const mini = {
      context: { workspace: "w" }, settings, on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      cap: async () => ({}), ui: { setTitle() {}, island() {}, openView() {} },
    };
    const c = new Controller(mini as never, { settings, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context, theme: "light" } as never);
    function View() {
      const s = useCtl(c);
      return s.memory.open ? <MemorySheet c={c} s={s} /> : null;
    }

    let release: () => void = () => {};
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const engine = await c.memory.ready();
    const actualEdit = engine.edit.bind(engine);
    const storage = vi.spyOn(engine, "edit").mockImplementation(async (...args) => {
      await hold;
      if (outcome === "failed") throw new Error("Previous edit failed in storage");
      return actualEdit(...args);
    });
    const edit = vi.spyOn(c, "editMemory");
    const editor = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Notebook wording"]'));
    const write = async (value: string) => {
      await act(() => { const field = editor(); field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    try {
      await show(<View />);
      await act(async () => { await c.openMemory(); });
      await click(must(button("Edit: likes tea", root), "edit likes tea"));
      await write("likes coffee");
      await click(must(button("Save", root)));
      expect(storage).toHaveBeenCalledTimes(1);
      expect(button("Saving…", root)?.disabled).toBe(true);

      if (visit === "reopened") {
        await click(must(button("Close", root)));
        expect(root.querySelector(".nb")).toBeNull();
        await act(async () => { await c.openMemory(); });
        await click(must(button("Edit: likes tea", root), "edit likes tea"));
        await write("likes cocoa");
      }

      await act(async () => { release(); expect(await edit.mock.results[0]?.value).toBe(outcome === "saved"); });
      expect(c.state.memory.error).toBeUndefined();
      if (visit === "reopened") {
        expect(editor().value).toBe("likes cocoa");
        expect(button("Undo", root)).toBeUndefined();
      } else {
        expect(root.querySelector('input[aria-label="Notebook wording"]')).toBeNull();
        expect(button("Undo", root)).toBeDefined();
      }
      expect(storage).toHaveBeenCalledTimes(1);
      const saved = await c.memory.sheet(c.memoryContext());
      expect(saved.items.map((line) => line.text)).toEqual([outcome === "saved" ? "likes coffee" : "likes tea"]);
    } finally {
      release();
      storage.mockRestore();
      edit.mockRestore();
      c.dispose();
    }
  });

  it("lights up the lines the last answer used", async () => {
    await show(make({ labsNotebook: true }, ["m_inf"]).ui);
    const toggle = must(button("Show what the last answer used"), "used toggle");
    expect(toggle.disabled).toBe(false);
    expect(root.querySelector(".nb-line.used")).toBeNull();
    await click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect([...root.querySelectorAll(".nb-line.used")].map((l) => l.textContent)).toEqual([expect.stringContaining("Orion")]);
    expect(root.textContent).toContain("1 of these lines were used.");
  });

  describe("latest Notebook evidence", () => {
    const older = { memory: { used: 1, saved: 0, proposed: 0, ids: ["m_inf"] } };
    const status = () => root.querySelector(".nb-count")?.textContent;
    const toggle = () => must(button("Show what the last answer used"), "used toggle");
    const noActions = ({ mini: _mini, ...actions }: ReturnType<typeof make>["c"]) => {
      for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
    };

    it.each(["missing record", "aggregate without Notebook IDs"] as const)(
      "keeps missing latest-run memory details honest (%s)",
      async kind => {
        const runs: NotebookEvidence["runs"] = { older };
        if (kind === "aggregate without Notebook IDs") runs.latest = { memory: { used: 2, saved: 0, proposed: 0 } };
        const { c, ui } = make({ labsNotebook: true }, undefined, { lastRunId: "latest", runs });
        await show(ui);
        expect(toggle().disabled).toBe(true);
        expect(status()).toBe("Memory details for the latest run aren’t available.");
        expect(root.querySelector(".nb-line.used")).toBeNull();
        expect(root.textContent).not.toContain("No answer in this chat has used memory");
        noActions(c);
      },
    );

    it("distinguishes a chat without a latest run rather than substituting a loaded run", async () => {
      const { c, ui } = make({ labsNotebook: true }, undefined, { runs: { older } });
      await show(ui);
      expect(toggle().disabled).toBe(true);
      expect(status()).toBe("No latest run to check.");
      expect(root.querySelector(".nb-line.used")).toBeNull();
      expect(lastAnswerUsed(undefined, { older })).toBeUndefined();
      noActions(c);
    });

    it("describes an explicitly empty latest list without highlighting the older note", async () => {
      const { c, ui } = make({ labsNotebook: true }, undefined, {
        lastRunId: "latest", runs: { older, latest: { memory: { used: 0, saved: 0, proposed: 0, ids: [] } } },
      });
      await show(ui);
      expect(toggle().disabled).toBe(false);
      expect(status()).toBe("No Notebook lines were listed for the latest run.");
      await click(toggle());
      expect(status()).toBe("No Notebook lines were listed for the latest run.");
      expect(root.querySelector(".nb-line.used")).toBeNull();
      noActions(c);
    });
  });

  it("marks a struck line on the Items tab too", async () => {
    await show(make({ labsNotebook: true }).ui);
    await click([...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent?.startsWith("Items")));
    expect(root.textContent).toContain("Struck out: not used");
  });

  it.each(["keyboard choice", "let the note open"] as const)("keeps a delayed note detail from replacing a newer Memory tab (%s)", async (choice) => {
    const settings = { labsNotebook: true };
    const memoryItem = item({ id: "fixture_note", text: "A fictional detail", author: "person", source: { kind: "sheet", at: T0 } });
    const onCommand = new Set<(command: { name: string; args: unknown }) => void>();
    const writes = vi.fn(async () => {});
    const read = vi.fn(async () => undefined);
    const mini = {
      settings,
      context: { workspace: "fixture-workspace" },
      on: (name: string, fn: (command: { name: string; args: unknown }) => void) => {
        if (name === "command") onCommand.add(fn);
        return () => { onCommand.delete(fn); };
      },
      kv: { get: read, set: writes, delete: writes },
      cap: async () => ({}),
      ui: { setTitle() {}, island() {}, openView() {} },
    };
    const c = new Controller(mini as never, { settings, token: "fixture", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context, theme: "light" } as never);
    const View = () => {
      const s = useCtl(c);
      return s.memory.open ? <MemorySheet c={c} s={s} /> : null;
    };
    type Reply = Awaited<ReturnType<Controller["memory"]["sheet"]>>;
    const reply: Reply = { items: [memoryItem], others: [], files: [], commits: [] };
    const engine = await c.memory.ready();
    let finish: (answer: Reply) => void = () => {};
    const pending = new Promise<Reply>((resolve) => { finish = resolve; });
    const sheet = vi.spyOn(engine, "sheet").mockResolvedValue(reply).mockReturnValueOnce(pending);
    const open = vi.spyOn(c, "openMemory");
    const off = c.watchHandoffs();
    const handoff = () => {
      for (const handler of onCommand) handler({ name: "view.params", args: { params: { memory: memoryItem.id } } });
    };
    try {
      await show(<View />);
      await act(() => handoff());
      expect(open).toHaveBeenCalledExactlyOnceWith(memoryItem.id);
      await vi.waitFor(() => expect(sheet).toHaveBeenCalledTimes(1));
      expect(tab("Notebook")?.getAttribute("aria-selected")).toBe("true");
      expect(c.state.memory.loading).toBe(true);

      if (choice === "keyboard choice") {
        const notebook = must(tab("Notebook"), "open Notebook tab");
        await act(() => {
          notebook.focus();
          notebook.dispatchEvent(new KeyboardEvent("keydown", { key: "End", cancelable: true, bubbles: true }));
        });
        await vi.waitFor(() => expect(document.activeElement).toBe(tab("Episodes")));
        expect(tab("Episodes")?.getAttribute("aria-selected")).toBe("true");
      }

      await act(async () => { finish(reply); await open.mock.results[0]?.value; });
      expect(c.state.memory.items.map((row) => row.text)).toEqual(["A fictional detail"]);
      if (choice === "keyboard choice") {
        expect(tab("Episodes")?.getAttribute("aria-selected")).toBe("true");
        expect(root.textContent).toContain("No finished tasks");
        expect(document.activeElement).toBe(tab("Episodes"));
        expect(root.querySelector('input[placeholder="I prefer short answers"]')).toBeNull();

        // A genuinely new request for the same saved row remains honored.
        await act(async () => { handoff(); await open.mock.results[1]?.value; });
      }
      expect(tab("Items · 1")?.getAttribute("aria-selected")).toBe("true");
      expect(root.querySelector(".mem-item.focus")?.textContent).toContain(memoryItem.text);
      expect(writes).not.toHaveBeenCalled();
    } finally {
      finish(reply);
      off();
      c.dispose();
      sheet.mockRestore();
      open.mockRestore();
    }
  });
});
