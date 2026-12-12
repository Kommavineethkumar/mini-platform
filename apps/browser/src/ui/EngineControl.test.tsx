import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const workspace = { workspace: "work-one" };
const tab = { id: "a", url: "https://old.example/", private: false, agent: false, control: "person" as const };
const tabs = signal({ tabs: [tab] });
const pages = signal({ a: { wvId: "wv-a", loading: false, loadStart: 1, loadCompletion: 1 } });
const saveRule = vi.fn<() => Promise<void>>();
const reopenTab = vi.fn<() => Promise<void>>();
const engine = { id: "system", label: "Built-in", family: "webkit", builtIn: true, installed: true, downloaded: true, available: true };
vi.mock("../mini", () => ({ mini: { context: workspace } }));
vi.mock("../state", () => ({ tabs }));
vi.mock("../pages", () => ({ pages, evalIn: vi.fn(), reopenTab, engineOfTab: () => "system" }));
vi.mock("../engines/registry", () => ({
  currentEngine: signal("system"), engines: signal([engine]), siteRules: signal({}), saveRule,
  engineAction: vi.fn(), engineBusy: () => false, engineById: () => engine,
}));
vi.mock("../engines/switch", () => ({ pendingSwitches: signal({}), requestEngine: vi.fn(), cancelEngineSwitch: vi.fn(), dismissEngineProgress: vi.fn() }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
const { EngineItems } = await import("./EngineControl");

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  tabs.value = { tabs: [tab] };
  workspace.workspace = "work-one";
  saveRule.mockReset(); reopenTab.mockReset().mockResolvedValue();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it.each(["new page", "new workspace", "same page"])("reopens only the exact tab reviewed when the rule save completes (%s)", async change => {
  let saved!: () => void;
  saveRule.mockImplementationOnce(() => new Promise(resolve => { saved = resolve; }));
  await act(() => render(h(EngineItems, { tab, onDone: () => {} }), root));
  const button = [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Always open old.example"))!;
  await act(() => button.click());
  expect(saveRule).toHaveBeenCalledExactlyOnceWith("old.example", "system");
  if (change === "new page") tabs.value = { tabs: [{ ...tab, url: "https://other.example/" }] };
  if (change === "new workspace") workspace.workspace = "work-two";
  await act(async () => { saved(); });
  if (change === "same page") expect(reopenTab).toHaveBeenCalledExactlyOnceWith("a", { engine: null });
  else expect(reopenTab).not.toHaveBeenCalled();
});
