// @vitest-environment happy-dom
// Route changes own their row jump. Child panels and the jump timer are inert; the Settings route component is real.
import type { ComponentChildren } from "preact";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { SettingsPage } from "./index";
import { labRowId } from "./labsGroups";

const jump = vi.hoisted(() => ({ start: vi.fn((_id: string) => vi.fn()) }));
vi.mock("./SettingsUi", async (load) => ({ ...(await load<typeof import("./SettingsUi")>()), focusSettingSoon: jump.start }));
vi.mock("./Labs", async (load) => ({ ...(await load<typeof import("./Labs")>()), Labs: () => h("div", { "data-fixture-section": "labs" }) }));
vi.mock("./Appearance", async (load) => ({ ...(await load<typeof import("./Appearance")>()), Appearance: () => h("div", { "data-fixture-section": "appearance" }) }));
vi.mock("./RowChanges", () => ({ RowChanges: ({ children }: { children: (turn: number) => ComponentChildren }) => children(0) }));
vi.mock("../../state/surfaces", async (load) => ({ ...(await load<typeof import("../../state/surfaces")>()), wireSurfaces: () => {} }));
vi.mock("../common/ui", async (load) => ({ ...(await load<typeof import("../common/ui")>()), AppIcon: () => null }));

let root: HTMLElement;
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
const paper = labRowId("paper");
const row = { section: "labs", row: paper, rowAt: 1 };
const fetchCall = vi.fn(async () => { throw new Error("An unexpected host read"); });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchCall);
  vi.spyOn(api, "policy").mockResolvedValue({ warnings: [] } as never);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const draw = async (params: { section: string; row?: string; rowAt?: number }) => {
  await act(async () => { render(h(SettingsPage, { ...props, params } as never), root); });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(root.querySelector("[data-fixture-section]")?.getAttribute("data-fixture-section")).toBe(params.section);
  });
};
const started = () => jump.start.mock.calls.map(([id]) => id);
const ended = (at: number) => jump.start.mock.results[at]?.value;

it("retires a pending row jump when the current Settings route names no row", async () => {
  await draw(row);
  expect(started()).toEqual([paper]);
  expect(ended(0)).not.toHaveBeenCalled();
  await draw({ section: "labs" });
  expect(ended(0)).toHaveBeenCalledTimes(1);
  expect(started()).toEqual([paper]);
  // A new explicit request for the same row still owns a new jump.
  await draw({ ...row, rowAt: 2 });
  expect(started()).toEqual([paper, paper]);
  expect(ended(1)).not.toHaveBeenCalled();
  expect(fetchCall).not.toHaveBeenCalled();
  expect(props.navigate).not.toHaveBeenCalled();
  expect(props.openApp).not.toHaveBeenCalled();
});

it("does not replay an old Labs row when a later route returns to Labs without a row", async () => {
  await draw(row);
  expect(started()).toEqual([paper]);
  await draw({ section: "appearance" });
  expect(ended(0)).toHaveBeenCalledTimes(1);
  await draw({ section: "labs" });
  expect(started()).toEqual([paper]);
  expect(fetchCall).not.toHaveBeenCalled();
  expect(props.navigate).not.toHaveBeenCalled();
  expect(props.openApp).not.toHaveBeenCalled();
});
