// @vitest-environment happy-dom
// Labs: Stain, round one hundred and eighty-five: Undo for a row's Forget in the memory sheet's "Values from web pages the
// agent put into Mini" (ui/StainWritten.tsx, the controller's `forgetStainWritten` and `restoreStainWritten`). A row's Forget
// is kept for an Undo as round ninety-five's "Forget this value" is; a quiet Undo shows beside the status line for 10 seconds,
// longer while it has the keyboard; its press puts the value back once, with the keyboard on the row's Forget. Too late, a
// failure, Forget all, a card number's name, the lab off and another workspace are covered, with the real controller and
// storage. Round one hundred and eighty-eight: Forget all is kept for an Undo the same way, as one record of what it took.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MEMORY_VIA, STAIN_CARRY_KEY, cleanCarried, type CarriedStain } from "../src/core/stain-carry";
import { STAIN_UNDO_KEY, writtenRows } from "../src/core/stain-notes";
import { Controller } from "../src/ui/controller";
import {
  StainWritten,
  WRITTEN_UNDO_ALL_FAILED,
  WRITTEN_UNDO_ALL_LATE,
  WRITTEN_UNDO_FAILED,
  WRITTEN_UNDO_LATE,
  WRITTEN_UNDO_MS,
  writtenBackAllSaid,
  writtenBackSaid,
  writtenUndoAllLabel,
  writtenUndoLabel,
} from "../src/ui/StainWritten";
import { STAIN_FORGOT } from "../src/ui/stainForgotTell";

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

const LIST = [
  entry("desk@harbourferries.example", "Notes", 3 * H),
  entry("ops@harbourferries.example", MEMORY_VIA, 2 * H),
  entry(ADDR, "Notes", 90 * 60_000),
  entry(ADDR, "Editor", 1 * H),
  entry("other@elsewhere.example", "Notes", 1 * H, "other", "elsewhere.example"),
];

describe("Undo for a row's Forget (Labs: Stain)", () => {
  it("names what it brings back, a card or routing number by its kind", () => {
    expect(writtenUndoLabel({ value: ADDR, origin: SITE })).toBe(`Undo: keep ${ADDR} from ${SITE} again`);
    expect(writtenUndoLabel({ value: "4242 4242 4242 4242", origin: "cards.example" })).toBe("Undo: keep a card number from cards.example again");
    expect(writtenBackSaid({ value: ADDR, origin: SITE }, 3)).toBe(`Kept ${ADDR} from ${SITE} again. It is marked when read back. 3 are still kept.`);
    expect(writtenBackSaid({ value: "021000021", origin: "bank.example" }, 1)).toBe("Kept a routing number from bank.example again. It is marked when read back. 1 is still kept.");
  });

  it("a Forget offers Undo, the keyboard still goes to the next row, and Undo puts the value back once with the keyboard on its row", async () => {
    const { c, data, told } = await setup({ labsStain: true }, LIST);
    const heard = vi.fn();
    c.onStainKept(heard);
    await show(c);
    expect(undoBtn()).toBeNull();
    await press(rows()[0]);
    expect(keptIn(data).some((e) => e.value === ADDR)).toBe(false);
    expect(document.activeElement?.getAttribute("aria-label")).toContain("ops@harbourferries.example");
    const undo = undoBtn();
    expect(undo?.textContent?.trim()).toBe("Undo");
    expect(undo?.getAttribute("aria-label")).toBe(`Undo: keep ${ADDR} from ${SITE} again`);
    expect(undo?.className).toBe("btn ghost sm");
    expect(undo?.closest("li")).toBeNull();
    expect(told).toEqual([{ type: STAIN_FORGOT }]);

    await press(undoBtn());
    // Every app it went into, as it was kept.
    const back = writtenRows(keptIn(data), "test").find((r) => r.value === ADDR);
    expect(back?.origin).toBe(SITE);
    expect(back?.places).toEqual(["Editor", "Notes"]);
    expect(rows()).toHaveLength(3);
    expect(document.activeElement).toBe(rows()[0]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(`Forget ${ADDR} from ${SITE}`);
    expect(status()).toBe(`Kept ${ADDR} from ${SITE} again. It is marked when read back. 3 are still kept.`);
    expect(undoBtn()).toBeNull();
    // The window's relays and the Agent's other views read again, so the marks come back.
    expect(told).toEqual([{ type: STAIN_FORGOT }, { type: STAIN_FORGOT }]);
    expect(heard).toHaveBeenCalled();
    // Once only: the record is gone.
    expect(data.get(STAIN_UNDO_KEY) ?? []).toEqual([]);
  });

  it("goes after 10 seconds when it does not have the keyboard", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { c } = await setup({ labsStain: true }, LIST);
    await show(c);
    await press(rows()[0]);
    expect(undoBtn()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(WRITTEN_UNDO_MS - 100); });
    expect(undoBtn()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(undoBtn()).toBeNull();
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("stays past its 10 seconds while it has the keyboard, and goes once the keyboard leaves it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { c } = await setup({ labsStain: true }, LIST);
    await show(c);
    await press(rows()[0]);
    act(() => undoBtn()?.focus());
    await act(async () => { await vi.advanceTimersByTimeAsync(WRITTEN_UNDO_MS + 5_000); });
    expect(undoBtn()).not.toBeNull();
    expect(document.activeElement).toBe(undoBtn());
    await act(() => rows()[0]?.focus());
    await settle();
    expect(undoBtn()).toBeNull();
  });

  it("says so when it can no longer be undone, and moves the keyboard to the first row", async () => {
    const { c, data, told } = await setup({ labsStain: true }, LIST);
    await show(c);
    await press(rows()[0]);
    data.delete(STAIN_UNDO_KEY); // past the Agent's two minutes, or forgotten again elsewhere
    const before = structuredClone(data.get(STAIN_CARRY_KEY));
    await press(undoBtn());
    expect(status()).toBe(WRITTEN_UNDO_LATE);
    expect(undoBtn()).toBeNull();
    expect(document.activeElement).toBe(rows()[0]);
    expect(data.get(STAIN_CARRY_KEY)).toEqual(before);
    expect(told).toHaveLength(1);
  });

  it("a failure keeps Undo with the keyboard on it", async () => {
    const { c, data, told } = await setup({ labsStain: true }, LIST);
    await show(c);
    await press(rows()[0]);
    const restore = vi.spyOn(c, "restoreStainWritten").mockRejectedValueOnce(new Error("busy"));
    await press(undoBtn());
    expect(restore).toHaveBeenCalledTimes(1);
    expect(status()).toBe(WRITTEN_UNDO_FAILED);
    expect(undoBtn()).not.toBeNull();
    expect(document.activeElement).toBe(undoBtn());
    expect(told).toHaveLength(1);
    restore.mockRestore();
    await press(undoBtn());
    expect(keptIn(data).some((e) => e.value === ADDR)).toBe(true);
  });

  it("the last row's Forget offers Undo too, and it brings the row back", async () => {
    const { c, data } = await setup({ labsStain: true }, [entry(ADDR, "Notes", H)]);
    await show(c);
    await press(rows()[0]);
    expect(rows()).toHaveLength(0);
    expect(undoBtn()).not.toBeNull();
    await press(undoBtn());
    expect(rows()).toHaveLength(1);
    expect(document.activeElement).toBe(rows()[0]);
    expect(keptIn(data)).toHaveLength(1);
  });

  it("Forget all replaces a row's Undo with its own (round one hundred and eighty-eight)", async () => {
    const { c, data } = await setup({ labsStain: true }, LIST);
    await show(c);
    await press(rows()[0]);
    expect(undoBtn()).not.toBeNull();
    await press(named("Forget all")[0]);
    await press(root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
    // One record, for Forget all: the row's own is gone, so its value stays forgotten.
    expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep all 2 values again");
    expect(data.get(STAIN_UNDO_KEY)).toHaveLength(1);
    await press(undoBtn());
    expect(keptIn(data).some((e) => e.value === ADDR)).toBe(false);
    expect(rows()).toHaveLength(2);
  });

  it("a card number's Undo is named by its kind, never its digits", async () => {
    const { c } = await setup({ labsStain: true }, [entry("4242 4242 4242 4242", "Notes", H, "test", "cards.example"), entry(ADDR, "Notes", 2 * H)]);
    await show(c);
    await press(rows()[0]);
    expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep a card number from cards.example again");
    await press(undoBtn());
    expect(status()).toBe("Kept a card number from cards.example again. It is marked when read back. 2 are still kept.");
    expect(root.textContent).not.toContain("4242 4242");
  });

  it("restores nothing with the lab off, or in another workspace", async () => {
    const { c, s, data, told } = await setup({ labsStain: true }, LIST);
    let id: string | undefined;
    expect(await c.forgetStainWritten({ value: ADDR, origin: SITE }, (u) => { id = u; })).toBe(1);
    expect(id).toMatch(/^stu_/);
    const undo = id ?? "";
    s.settings.labsStain = false;
    expect(await c.restoreStainWritten(undo)).toBe(0);
    s.settings.labsStain = true;
    s.context.workspace = "other";
    expect(await c.restoreStainWritten(undo)).toBe(0);
    expect(keptIn(data).some((e) => e.value === ADDR)).toBe(false);
    s.context.workspace = "test";
    expect(await c.restoreStainWritten(undo)).toBe(1);
    expect(writtenRows(keptIn(data), "test").find((r) => r.value === ADDR)?.places).toEqual(["Editor", "Notes"]);
    expect(await c.restoreStainWritten(undo)).toBe(0);
    expect(told).toEqual([{ type: STAIN_FORGOT }, { type: STAIN_FORGOT }]);
  });

  it("a forget that took nothing gives no id", async () => {
    const { c } = await setup({ labsStain: true }, LIST);
    const kept = vi.fn();
    expect(await c.forgetStainWritten({ value: "nobody@elsewhere.example", origin: SITE }, kept)).toBe(0);
    expect(kept).not.toHaveBeenCalled();
  });
});

// Round one hundred and eighty-eight: Undo for Forget all, kept as one record of everything it took.
describe("Undo for Forget all (Labs: Stain)", () => {
  const forgetAll = async () => {
    await press(named("Forget all")[0]);
    await press(root.querySelector("[data-stain-written-confirm]")?.querySelectorAll<HTMLButtonElement>("button")[0]);
  };

  it("names how many values it brings back", () => {
    expect(writtenUndoAllLabel(3)).toBe("Undo: keep all 3 values again");
    expect(writtenUndoAllLabel(1)).toBe("Undo: keep 1 value again");
    expect(writtenBackAllSaid(3, 3)).toBe("Kept all 3 values again. They are marked when read back. 3 are still kept.");
    expect(writtenBackAllSaid(1, 1)).toBe("Kept 1 value again. It is marked when read back. 1 is still kept.");
  });

  it("offers Undo after Forget all, and its press puts every value back once with the keyboard on the first row", async () => {
    const { c, data, told } = await setup({ labsStain: true }, LIST);
    const heard = vi.fn();
    c.onStainKept(heard);
    await show(c);
    const before = writtenRows(keptIn(data), "test");
    await forgetAll();
    expect(rows()).toHaveLength(0);
    expect(keptIn(data).filter((e) => e.workspace === "test")).toEqual([]);
    expect(status()).toBe("Forgot every value here. None is kept now.");
    const undo = undoBtn();
    expect(undo?.textContent?.trim()).toBe("Undo");
    expect(undo?.getAttribute("aria-label")).toBe("Undo: keep all 3 values again");
    expect(told).toEqual([{ type: STAIN_FORGOT }]);

    await press(undoBtn());
    // Every value, every app it went into, as it was kept; another workspace's value untouched.
    expect(writtenRows(keptIn(data), "test")).toEqual(before);
    expect(keptIn(data).filter((e) => e.workspace === "other")).toHaveLength(1);
    expect(rows()).toHaveLength(3);
    expect(document.activeElement).toBe(rows()[0]);
    expect(status()).toBe("Kept all 3 values again. They are marked when read back. 3 are still kept.");
    expect(undoBtn()).toBeNull();
    expect(told).toEqual([{ type: STAIN_FORGOT }, { type: STAIN_FORGOT }]);
    expect(heard).toHaveBeenCalled();
    expect(data.get(STAIN_UNDO_KEY) ?? []).toEqual([]);
  });

  it("goes after 10 seconds when it does not have the keyboard", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { c } = await setup({ labsStain: true }, LIST);
    await show(c);
    await forgetAll();
    expect(undoBtn()).not.toBeNull();
    // Round two hundred: Forget all put the keyboard on Undo; the person moves it away.
    act(() => root.querySelector<HTMLElement>(".dh button[aria-label='Close']")?.focus());
    await act(async () => { await vi.advanceTimersByTimeAsync(WRITTEN_UNDO_MS + 100); });
    expect(undoBtn()).toBeNull();
  });

  it("says so when it can no longer be undone", async () => {
    const { c, data } = await setup({ labsStain: true }, LIST);
    await show(c);
    await forgetAll();
    data.delete(STAIN_UNDO_KEY);
    await press(undoBtn());
    expect(status()).toBe(WRITTEN_UNDO_ALL_LATE);
    expect(undoBtn()).toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it("a failure keeps Undo with the keyboard on it", async () => {
    const { c, data } = await setup({ labsStain: true }, LIST);
    await show(c);
    await forgetAll();
    const restore = vi.spyOn(c, "restoreStainWritten").mockRejectedValueOnce(new Error("busy"));
    await press(undoBtn());
    expect(status()).toBe(WRITTEN_UNDO_ALL_FAILED);
    expect(document.activeElement).toBe(undoBtn());
    restore.mockRestore();
    await press(undoBtn());
    expect(keptIn(data).filter((e) => e.workspace === "test")).toHaveLength(3);
  });

  it("a value forgotten again since stays forgotten; the others come back", async () => {
    const { c, data } = await setup({ labsStain: true }, LIST);
    let id: string | undefined;
    expect(await c.forgetStainWritten(undefined, (u) => { id = u; })).toBe(3);
    // A run writes one value into Mini again, and the person forgets it once more.
    data.set(STAIN_CARRY_KEY, [...(data.get(STAIN_CARRY_KEY) as CarriedStain[]), { ...entry(ADDR, "Notes", 0) }]);
    expect(await c.forgetStainWritten({ value: ADDR, origin: SITE })).toBe(1);
    expect(await c.restoreStainWritten(id ?? "")).toBe(2);
    expect(writtenRows(keptIn(data), "test").map((r) => r.value).sort()).toEqual(["desk@harbourferries.example", "ops@harbourferries.example"]);
  });

  it("a card number is never shown, and a later row's Forget replaces it", async () => {
    const { c, data } = await setup({ labsStain: true }, [entry("4242 4242 4242 4242", "Notes", H, "test", "cards.example"), entry(ADDR, "Notes", 2 * H)]);
    await show(c);
    await forgetAll();
    expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep all 2 values again");
    await press(undoBtn());
    expect(root.textContent).not.toContain("4242 4242");
    expect(rows()).toHaveLength(2);
    await press(rows()[0]);
    expect(undoBtn()?.getAttribute("aria-label")).toBe("Undo: keep a card number from cards.example again");
    expect(data.get(STAIN_UNDO_KEY)).toHaveLength(1);
  });

  it("keeps nothing when nothing went, nor without a keeper, and restores nothing with the lab off or in another workspace", async () => {
    const { c, s, data } = await setup({ labsStain: true }, LIST);
    s.context.workspace = "empty";
    const kept = vi.fn();
    expect(await c.forgetStainWritten(undefined, kept)).toBe(0);
    expect(kept).not.toHaveBeenCalled();
    s.context.workspace = "other";
    expect(await c.forgetStainWritten()).toBe(1);
    expect(data.get(STAIN_UNDO_KEY) ?? []).toEqual([]);
    s.context.workspace = "test";
    let id = "";
    expect(await c.forgetStainWritten(undefined, (u) => { id = u; })).toBe(3);
    s.settings.labsStain = false;
    expect(await c.restoreStainWritten(id)).toBe(0);
    s.settings.labsStain = true;
    s.context.workspace = "other";
    expect(await c.restoreStainWritten(id)).toBe(0);
    s.context.workspace = "test";
    expect(await c.restoreStainWritten(id)).toBe(3);
    expect(await c.restoreStainWritten(id)).toBe(0);
  });
});
