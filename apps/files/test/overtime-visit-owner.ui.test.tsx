// @vitest-environment happy-dom
// A rendered Files hook, with only fictional menu/guard callbacks. The panel is not opened on the host.
import { isValidElement, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useOverTime } from "../src/overtime/useOverTime";
import type { OverHost } from "../src/overtime/OverSheet";

const sdk = vi.hoisted(() => ({
  workspace: "w-a", settings: { labsOverTime: true } as Record<string, unknown>,
  heard: new Map<string, Set<(value: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return { workspace: sdk.workspace }; },
  get settings() { return sdk.settings; },
  on: (name: string, fn: (value: unknown) => void) => {
    const list = sdk.heard.get(name) ?? new Set(); list.add(fn); sdk.heard.set(name, list);
    return () => { list.delete(fn); };
  },
} }));
vi.mock("../src/start/useStart", () => ({ countFor: () => ({}) }));
vi.mock("../src/overtime/keep", () => ({ OVER_KEY: "labsOverTime" }));

type Needs = Parameters<typeof useOverTime>[0];
let result: ReturnType<typeof useOverTime>;
let root: HTMLElement;
let needs: Needs;
const queued: (() => void)[] = [];
const show = vi.fn();
const emit = (name: string, value?: unknown) => { for (const fn of sdk.heard.get(name) ?? []) fn(value); };
function Probe(props: Needs) { result = useOverTime(props); return null; }
const draw = async () => { await act(async () => { render(<Probe {...needs} />, root); }); };
const context = async (workspace: string, update = true) => {
  await act(async () => {
    sdk.workspace = workspace; emit("context");
    if (update) { needs = { ...needs, workspace }; render(<Probe {...needs} />, root); }
  });
};
const setLab = (on: boolean) => { sdk.settings = { labsOverTime: on }; emit("settings", sdk.settings); };
const open = async () => { await act(async () => { result.open?.(); }); };
const panel = () => {
  expect(isValidElement(result.layer)).toBe(true);
  return (result.layer as VNode<OverHost>).props;
};
beforeEach(async () => {
  sdk.workspace = "w-a"; sdk.settings = { labsOverTime: true }; sdk.heard.clear();
  queued.length = 0; show.mockClear(); root = document.body.appendChild(document.createElement("div"));
  needs = { workspace: "w-a", hasFolder: true, guard: (fn) => { queued.push(fn); }, show };
  await draw();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("retires an old More menu even after a workspace round trip", async () => {
  const from = result.rows[0]!.onSelect;
  await context("w-b"); await context("w-a");
  await act(async () => { from(); });
  expect(result.layer).toBeFalsy();
  await open(); expect(panel().workspace).toBe("w-a");
});
it("retires an old menu when Off and On are delivered together", async () => {
  const from = result.rows[0]!.onSelect;
  await act(async () => { setLab(false); setLab(true); from(); });
  expect(result.layer).toBeFalsy();
  await open(); expect(panel().workspace).toBe("w-a");
});
it("does not follow a deferred guard after a workspace change", async () => {
  await open(); const old = panel();
  await act(async () => { old.open("fictional-a", "file"); });
  expect(queued).toHaveLength(1);
  await context("w-b");
  await act(async () => { queued[0]!(); });
  expect(show).not.toHaveBeenCalled();
});
it("an old guard or close cannot close a newer sheet", async () => {
  await open(); const old = panel();
  await act(async () => { old.open("fictional-a", "file"); });
  await open(); const current = panel();
  await act(async () => { queued[0]!(); old.onClose(); });
  expect(show).not.toHaveBeenCalled();
  expect(panel().onClose).toBeDefined();
  await act(async () => { current.onClose(); });
  expect(result.layer).toBeFalsy();
});
it("retires a menu when its folder is unavailable", async () => {
  const from = result.rows[0]!.onSelect;
  needs = { ...needs, hasFolder: false }; await draw();
  await act(async () => { from(); needs = { ...needs, hasFolder: true }; render(<Probe {...needs} />, root); });
  expect(result.layer).toBeFalsy();
});
it("does not expose an old menu when SDK context is ahead of props", async () => {
  const from = result.rows[0]!.onSelect;
  await context("w-b", false);
  await act(async () => { from(); });
  expect(result.layer).toBeFalsy();
  expect(result.rows).toEqual([]);
});
it("ordinary accepted guard follows the chosen fictional row once; cancelled guard keeps the sheet", async () => {
  await open(); const old = panel();
  await act(async () => { old.open("fictional-a", "file"); });
  expect(show).not.toHaveBeenCalled();
  expect(panel().workspace).toBe("w-a");
  await act(async () => { queued[0]!(); });
  expect(show).toHaveBeenCalledExactlyOnceWith("fictional-a", "file");
  expect(result.layer).toBeFalsy();
});
