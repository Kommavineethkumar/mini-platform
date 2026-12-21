// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";

function need<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${label}`);
  return value;
}

it.each(["next line", "last line", "elsewhere"] as const)("keeps keyboard focus after a delayed Notebook Forget (%s)", async (move) => {
  const root = document.createElement("div");
  document.body.append(root);
  const settings = { labsNotebook: true };
  const init = "# Memory\n\n- likes tea\n";
  const kv = new Map<string, unknown>([["memory.md", move === "last line" ? init : `${init}- likes toast\n`]]);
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
  const held = new Promise<void>((resolve) => { release = resolve; });
  const engine = await c.memory.ready();
  const remove = engine.remove.bind(engine);
  const storage = vi.spyOn(engine, "remove").mockImplementation(async (...args) => { await held; return remove(...args); });
  const forget = vi.spyOn(c, "forgetMemory");
  try {
    await act(async () => { await c.openMemory(); render(<View />, root); });
    const lines = [...root.querySelectorAll<HTMLLIElement>(".nb-line")];
    expect(lines).toHaveLength(move === "last line" ? 1 : 2);
    const old = need(lines[0], "first line");
    const label = old.querySelector(".nb-text")?.textContent;
    const control = need(old.querySelector<HTMLButtonElement>('button[aria-label^="Forget:"]'), "Forget action");
    const selected = need(root.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]'), "Notebook tab");
    const close = need(root.querySelector<HTMLButtonElement>('button[aria-label="Close"]'), "Close action");
    expect(selected.textContent).toBe("Notebook");
    const target = move === "last line" ? selected : move === "elsewhere" ? close : need(lines[1], "next line");

    await act(() => { control.focus(); control.click(); });
    expect(document.activeElement).toBe(control);
    expect(old.isConnected).toBe(true);
    expect(storage).toHaveBeenCalledTimes(1);
    if (move === "elsewhere") await act(() => { close.focus(); });

    await act(async () => { release(); await forget.mock.results[0]?.value; });
    expect(old.isConnected).toBe(false);
    expect(c.state.memory.items.some((item) => item.text === label)).toBe(false);
    expect(selected.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement === target).toBe(true);
  } finally {
    release();
    forget.mockRestore();
    storage.mockRestore();
    render(null, root);
    root.remove();
    c.dispose();
  }
});

it.each([
  ["strike", "keep row focus"], ["strike", "move focus outside Notebook"],
  ["restore", "keep row focus"], ["restore", "move focus outside Notebook"],
] as const)(
  "keeps keyboard focus after a delayed Notebook %s (%s)",
  async (action, move) => {
    const struck = action === "strike";
    const root = document.createElement("div");
    document.body.append(root);
    const settings = { labsNotebook: true };
    const kv = new Map<string, unknown>([["memory.md", "# Memory\n\n- likes tea\n- likes toast\n"]]);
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
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await act(async () => { await c.openMemory(); render(<View />, root); });
    const item = need(c.state.memory.items.find((line) => line.text === "likes tea"), "synthetic note");
    if (!struck) await act(async () => { expect(await c.strikeMemory(item.id, true)).toBe(true); });
    const engine = await c.memory.ready();
    const realStrike = engine.strike.bind(engine);
    const storage = vi.spyOn(engine, "strike").mockImplementation(async (...args) => { await held; return realStrike(...args); });
    const strike = vi.spyOn(c, "strikeMemory");
    try {
      const old = need(root.querySelector<HTMLLIElement>(`section[aria-label="${struck ? "What the agent knows" : "Struck out"}"] .nb-line`), "live Notebook line");
      const wording = need(old.querySelector(".nb-text")?.textContent, "original Notebook wording");
      const control = need(struck ? old.querySelector<HTMLButtonElement>('button[aria-label^="Strike out:"]') : [...old.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.trim() === "Restore"), "strike/restore action");
      const close = need(root.querySelector<HTMLButtonElement>('button[aria-label="Close"]'), "Close action outside Notebook");
      expect(close.closest('section[aria-label="Notebook"]')).toBeNull();

      await act(() => { control.focus(); control.click(); });
      expect(document.activeElement === control).toBe(true);
      expect(old.isConnected).toBe(true);
      expect(storage).toHaveBeenCalledTimes(1);
      expect(strike).toHaveBeenCalledExactlyOnceWith(item.id, struck);
      if (move === "move focus outside Notebook") {
        await act(() => close.focus());
        expect(document.activeElement === close).toBe(true);
      }

      await act(async () => {
        release();
        expect(await strike.mock.results[0]?.value).toBe(true);
      });
      expect(old.isConnected).toBe(false);
      const row = need([...root.querySelectorAll<HTMLLIElement>(`section[aria-label="${struck ? "Struck out" : "What the agent knows"}"] .nb-line`)].find((line) => line.querySelector(".nb-text")?.textContent === wording), "struck Notebook line");
      expect(row.dataset.notebookId).toBe(item.id);
      expect(row.classList.contains("struck")).toBe(struck);
      expect(row.tabIndex).toBe(-1);
      expect(document.activeElement === (move === "keep row focus" ? row : close)).toBe(true);
    } finally {
      release();
      strike.mockRestore();
      storage.mockRestore();
      render(null, root);
      root.remove();
      c.dispose();
    }
  },
);
