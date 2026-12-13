// @vitest-environment happy-dom
// Labs: Stain, round one hundred and ninety-four (round one hundred and ninety-one's gap, "telling the Agent's own memory sheet
// at once"). A Forget, Forget all, Forget this value or an Undo of one in Mini's own What Stain kept asks the Agent's worker to
// forget or bring back what it put into Mini, but the memory sheet ("Values from web pages the agent put into Mini",
// ui/StainWritten.tsx) open in a view heard of it only once the view came back. Now Mini's window tells the Agent's frames
// `command labs.stain.forgot {}` (ui/shell/src/frame/stainForgotAgent.ts), and the view reads its list again at once, as after a
// run's keep: the forgotten value leaves with the "No longer kept" line, a value brought back comes after the rows shown.
// Nothing with the lab off, once closed, or for any other command; the word is never told on.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAIN_CARRY_KEY, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { forgetCarriedIn, newUndoId, restoreCarriedIn } from "../src/core/stain-notes";
import type { KvStore } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { LIVE_MS, StainWritten } from "../src/ui/StainWritten";
import { STAIN_SHELL_FORGOT_COMMAND, watchStainShellForgot } from "../src/ui/stainShellForgot";

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const DESK = "desk@harbourferries.example";
const NOW = Date.now();
const H = 60 * 60 * 1000;
const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
const entry = (value: string, ago: number, spots: CarriedSpot[], via = "Editor", workspace = "test"): CarriedStain =>
  ({ value, origin: SITE, via, workspace, at: NOW - ago, spots });

type Command = { name: string; args?: unknown };

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const ui = { setTitle() {}, island() {}, toast() {}, openView: () => undefined };
  return {
    data, ui, listeners,
    context: { workspace: "test" }, settings,
    on: (ev: string, fn: (v: unknown) => void) => {
      const set = listeners.get(ev) ?? new Set();
      set.add(fn);
      listeners.set(ev, set);
      return () => { set.delete(fn); };
    },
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
    invoke: async () => ({ status: "ok", output: { notes: [] } }),
    request: vi.fn(async (_method: string, _path: string, _body?: unknown) => ({})),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  localStorage.clear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const TWO = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry(DESK, 3 * H, [FILE_F])];

async function setup(settings: Record<string, unknown>, kept: CarriedStain[] = TWO) {
  const s = stub(settings);
  s.data.set(STAIN_CARRY_KEY, kept);
  const c = new Controller(s as never, init);
  controllers.push(c);
  await c.load();
  const stop = c.watchStainShellForgot();
  const reads = vi.spyOn(c, "stainWrittenList");
  const store = (c as unknown as { platform: { store: KvStore } }).platform.store;
  /** Mini's window says a Forget or its Undo went through in What Stain kept. */
  const told = (cmd: Command = { name: STAIN_SHELL_FORGOT_COMMAND, args: {} }) => {
    for (const fn of [...(s.listeners.get("command") ?? [])]) fn(cmd);
  };
  return { c, s, reads, store, told, stop };
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
const waitLive = async () => { await act(() => new Promise<void>((r) => setTimeout(r, LIVE_MS + 50))); await settle(); };
const show = async (c: Controller) => {
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
};
const values = () => [...root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());
const forgets = () => [...root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
const status = () => root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";

describe("watchStainShellForgot", () => {
  it("hears only its own command, once each, with its args unread, and stops", () => {
    let fn: ((cmd: Command) => void) | undefined;
    const m = { on: (_ev: "command", f: (cmd: Command) => void) => { fn = f; return () => { fn = undefined; }; } };
    const heard = vi.fn();
    const stop = watchStainShellForgot(m, heard);
    fn?.({ name: "labs.stain.moved", args: {} });
    fn?.({ name: "labs.stain", args: { on: true } });
    expect(heard).not.toHaveBeenCalled();
    fn?.({ name: STAIN_SHELL_FORGOT_COMMAND, args: {} });
    fn?.({ name: STAIN_SHELL_FORGOT_COMMAND, args: { value: ADDR, workspace: "other" } });
    fn?.({ name: STAIN_SHELL_FORGOT_COMMAND });
    expect(heard).toHaveBeenCalledTimes(3);
    expect(STAIN_SHELL_FORGOT_COMMAND).toBe("labs.stain.forgot");
    stop();
    expect(fn).toBeUndefined();
  });

  it("a listener that throws is not passed on", () => {
    let fn: ((cmd: Command) => void) | undefined;
    watchStainShellForgot({ on: (_ev, f) => { fn = f; return () => undefined; } }, () => { throw new Error("closed"); });
    expect(() => fn?.({ name: STAIN_SHELL_FORGOT_COMMAND })).not.toThrow();
  });
});

describe("the memory sheet hears a Forget in What Stain kept at once (Labs: Stain)", () => {
  it("a value forgotten there leaves the open sheet with its line, the keyboard going to the next row's Forget", async () => {
    const { c, reads, store, told, s } = await setup({ labsStain: true });
    await show(c);
    expect(values()).toEqual([ADDR, DESK]);
    expect(reads).toHaveBeenCalledTimes(1);
    forgets()[0]?.focus();
    // What Stain kept asked the worker, as the person, with `undo: true` (the same forget it runs).
    const out = await forgetCarriedIn(store, "test", Date.now(), ADDR, SITE, newUndoId);
    expect(out.forgot).toBe(1);
    told();
    await settle();
    expect(reads).toHaveBeenCalledTimes(1);
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(values()).toEqual([DESK]);
    expect(status()).toBe(`No longer kept: ${ADDR} from ${SITE}. 1 is still kept.`);
    expect(document.activeElement).toBe(forgets()[0]);
    expect(forgets()[0]?.getAttribute("aria-label") ?? forgets()[0]?.textContent).toContain(DESK);
    // Never told on to the Agent's other views: no word over the host, nothing posted to the window.
    expect(s.request.mock.calls.filter(([, path]) => path === "/api/v1/app-events")).toEqual([]);
  });

  it("an Undo there brings the value back after the rows shown, the keyboard where it was", async () => {
    const { c, store, told } = await setup({ labsStain: true });
    await show(c);
    const out = await forgetCarriedIn(store, "test", Date.now(), ADDR, SITE, newUndoId);
    told();
    await waitLive();
    expect(values()).toEqual([DESK]);
    const desk = forgets()[0];
    desk?.focus();
    expect(out.undo).toBeTruthy();
    expect(await restoreCarriedIn(store, "test", Date.now(), out.undo ?? "")).toBe(1);
    told();
    await waitLive();
    expect(values()).toEqual([DESK, ADDR]);
    expect(document.activeElement).toBe(desk);
    // Its notes and files came back with it.
    expect(root.querySelectorAll("ul.mem-list > li")[1]?.textContent).toContain("Ferry refund");
  });

  it("Forget all there takes every row, the heading and the line staying", async () => {
    const { c, s, told } = await setup({ labsStain: true });
    await show(c);
    s.data.set(STAIN_CARRY_KEY, []);
    told();
    await waitLive();
    expect(values()).toEqual([]);
    expect(status()).toBe("No longer kept: 2 values. None is kept now.");
  });

  it("a burst of words reads once", async () => {
    const { c, reads, told } = await setup({ labsStain: true });
    await show(c);
    told();
    told();
    told();
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(values()).toEqual([ADDR, DESK]);
    expect(status()).toBe("");
  });

  it("reads nothing with the lab off, for another command, once closed, or once stopped", async () => {
    const off = await setup({});
    await show(off.c);
    off.told();
    await waitLive();
    expect(off.reads).not.toHaveBeenCalled();
    await act(() => render(null, root));

    const on = await setup({ labsStain: true });
    await show(on.c);
    on.s.data.set(STAIN_CARRY_KEY, [entry(DESK, 3 * H, [FILE_F])]);
    on.told({ name: "labs.stain.moved", args: {} });
    on.told({ name: "labs.stain", args: { on: true } });
    await waitLive();
    expect(on.reads).toHaveBeenCalledTimes(1);
    expect(values()).toEqual([ADDR, DESK]);
    // The lab switched off after the sheet showed: nothing read.
    on.s.settings.labsStain = false;
    on.told();
    await waitLive();
    expect(on.reads).toHaveBeenCalledTimes(1);
    on.s.settings.labsStain = true;
    on.stop();
    on.told();
    await waitLive();
    expect(on.reads).toHaveBeenCalledTimes(1);
    const again = on.c.watchStainShellForgot();
    on.c.dispose();
    on.told();
    await waitLive();
    expect(on.reads).toHaveBeenCalledTimes(1);
    again();
  });

  it("with no sheet open, a word reads nothing", async () => {
    const { reads, told } = await setup({ labsStain: true });
    told();
    await waitLive();
    expect(reads).not.toHaveBeenCalled();
  });
});
