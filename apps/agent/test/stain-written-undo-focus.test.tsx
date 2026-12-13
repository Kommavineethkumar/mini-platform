// @vitest-environment happy-dom
// Labs: Stain, round two hundred: in the memory sheet's "Values from web pages the agent put into Mini" (ui/StainWritten.tsx),
// a forget that leaves no row (Forget all, or the last row's Forget) moves the keyboard to the Undo it offers, not to the
// sheet's Close, so one more Enter cannot close the sheet and lose the Undo. With no Undo offered it goes to Close, as before;
// with rows left it still goes to the next row's Forget, so a run of Forgets works. Real controller and storage.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAIN_CARRY_KEY, cleanCarried, type CarriedStain } from "../src/core/stain-carry";
import { Controller } from "../src/ui/controller";
import { StainWritten, WRITTEN_UNDO_MS, writtenBackSaid, writtenUndoLabel } from "../src/ui/StainWritten";

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const NOW = Date.now();
const H = 60 * 60 * 1000;
const entry = (value: string, via: string, ago: number, workspace = "test", origin = SITE): CarriedStain =>
  ({ value, origin, via, workspace, at: NOW - ago });

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  return {
    data,
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
      const cur = data.get(a.key);
      if (JSON.stringify(cur) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
      if (a.replacement.present) data.set(a.key, structuredClone(a.replacement.value));
      else data.delete(a.key);
      return { swapped: true };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    request: async () => ({}),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); localStorage.clear(); });
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
  const s = stub(settings);
  s.data.set(STAIN_CARRY_KEY, kept);
  const c = new Controller(s as never, init);
  controllers.push(c);
  await c.load();
  const told: unknown[] = [];
  c.stainShellPost = (m) => { told.push(m); };
  return { c, s, data: s.data, told };
}
const tick = () => (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : new Promise<void>((r) => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await tick(); }); };
const show = async (c: Controller) => {
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
};
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
const undoBtn = () => root.querySelector<HTMLButtonElement>("[data-stain-written-undo]");
const named = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label);
const status = () => root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
const press = async (b: HTMLButtonElement | null | undefined) => {
  if (!b) throw new Error("no button");
  b.focus();
  await act(() => b.click());
  await settle();
};
const keptIn = (data: Map<string, unknown>) => cleanCarried(data.get(STAIN_CARRY_KEY), Date.now());

const closeBtn = () => root.querySelector<HTMLButtonElement>(".dh button[aria-label='Close']");

describe("The keyboard goes to Undo once no row is left (Labs: Stain, round two hundred)", () => {
  it("a run of Forgets goes row to row, and the last row's Forget puts the keyboard on its Undo", async () => {
    const { c, data } = await setup({ labsStain: true }, [entry("desk@harbourferries.example", "Notes", 3 * H), entry(ADDR, "Notes", H)]);
    await show(c);
    expect(rows()).toHaveLength(2);
    await press(rows()[0]);
    expect(rows()).toHaveLength(1);
    expect(document.activeElement).toBe(rows()[0]);
    await press(rows()[0]);
    expect(rows()).toHaveLength(0);
    expect(status()).toContain("None is kept now.");
    // The newest row is listed first, so the last one left was the desk address.
    const desk = { value: "desk@harbourferries.example", origin: SITE };
    const undo = undoBtn();
    expect(document.activeElement).toBe(undo);
    expect(undo?.getAttribute("aria-label")).toBe(writtenUndoLabel(desk));

    await press(undoBtn());
    expect(keptIn(data).some((e) => e.value === desk.value)).toBe(true);
    expect(keptIn(data).some((e) => e.value === ADDR)).toBe(false);
    expect(rows()).toHaveLength(1);
    expect(status()).toBe(writtenBackSaid(desk, 1));
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("Forget all puts the keyboard on its Undo, which stays past 10 seconds while it has the keyboard and goes once it leaves", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { c } = await setup({ labsStain: true }, [entry("desk@harbourferries.example", "Notes", 3 * H), entry(ADDR, "Notes", H)]);
    await show(c);
    await press(named("Forget all")[0]);
    await press(root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
    expect(rows()).toHaveLength(0);
    expect(document.activeElement).toBe(undoBtn());
    expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep all 2 values again");
    await act(async () => { await vi.advanceTimersByTimeAsync(WRITTEN_UNDO_MS + 100); });
    expect(document.activeElement).toBe(undoBtn());
    await act(async () => { closeBtn()?.focus(); await tick(); });
    expect(undoBtn()).toBeNull();
  });

  it("a card number's Undo takes the keyboard named by its kind, never its digits", async () => {
    const { c } = await setup({ labsStain: true }, [entry("4242 4242 4242 4242", "Notes", H, "test", "cards.example")]);
    await show(c);
    await press(rows()[0]);
    expect(document.activeElement).toBe(undoBtn());
    expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep a card number from cards.example again");
    expect(root.textContent).not.toContain("4242");
  });

  it("with no Undo offered, the last row's Forget and Forget all move the keyboard to Close, as before", async () => {
    const { c } = await setup({ labsStain: true }, [entry(ADDR, "Notes", H)]);
    const forget = c.forgetStainWritten.bind(c);
    // A forget that kept nothing for an Undo (no id heard).
    vi.spyOn(c, "forgetStainWritten").mockImplementation((row) => forget(row));
    await show(c);
    await press(rows()[0]);
    expect(rows()).toHaveLength(0);
    expect(undoBtn()).toBeNull();
    expect(document.activeElement).toBe(closeBtn());

    await act(() => render(null, root));
    const two = await setup({ labsStain: true }, [entry("desk@harbourferries.example", "Notes", 3 * H), entry(ADDR, "Notes", H)]);
    const forgetTwo = two.c.forgetStainWritten.bind(two.c);
    vi.spyOn(two.c, "forgetStainWritten").mockImplementation((row) => forgetTwo(row));
    await show(two.c);
    await press(named("Forget all")[0]);
    await press(root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
    expect(rows()).toHaveLength(0);
    expect(undoBtn()).toBeNull();
    expect(document.activeElement).toBe(closeBtn());
  });
});
