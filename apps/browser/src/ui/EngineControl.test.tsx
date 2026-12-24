import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineInfo } from "../engines/model";

const workspace = { workspace: "work-one" };
const tab = { id: "a", url: "https://old.example/", private: false, agent: false, control: "person" as "person" | "agent" };
const tabs = signal({ tabs: [tab] });
const source = { url: tab.url, private: tab.private };
const pages = signal({ a: { wvId: "wv-a", engine: "system", loading: false, loadStart: 1, loadCompletion: 1 } });
const saveRule = vi.fn<() => Promise<void>>();
const reopenTab = vi.fn<() => Promise<void>>();
const engine = { id: "system", label: "Built-in", family: "webkit", builtIn: true, installed: true, downloaded: true, available: true };
vi.mock("../mini", () => ({ mini: { context: workspace } }));
vi.mock("../state", () => ({ tabs }));
vi.mock("../pages", () => ({ pages, evalIn: vi.fn(), reopenTab, engineOfTab: () => "system" }));
const siteRules = signal<Record<string, string>>({});
const engineLoad = signal<typeof engine & { download?: Partial<NonNullable<EngineInfo["download"]>> }>(engine);
const offered = signal<Array<typeof engine & Pick<EngineInfo, "features">>>([engine]);
vi.mock("../engines/registry", () => ({
  currentEngine: signal("system"), engines: offered, siteRules, saveRule,
  engineAction: vi.fn(), engineBusy: () => false, engineById: () => engineLoad.value,
}));
vi.mock("../engines/switch", () => ({ pendingSwitches: signal({}), requestEngine: vi.fn(), cancelEngineSwitch: vi.fn(), dismissEngineProgress: vi.fn() }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
const { EngineItems, EngineProgress } = await import("./EngineControl");
const switches = await import("../engines/switch");

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  tabs.value = { tabs: [tab] };
  workspace.workspace = "work-one";
  engineLoad.value = engine;
  offered.value = [engine];
  siteRules.value = {};
  saveRule.mockReset(); reopenTab.mockReset().mockResolvedValue();
  switches.pendingSwitches.value = {};
  vi.mocked(switches.cancelEngineSwitch).mockReset().mockResolvedValue();
  vi.mocked(switches.requestEngine).mockReset().mockResolvedValue();
  vi.mocked(switches.dismissEngineProgress).mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });
const rows = () => [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const rowNamed = (name: string) => {
  const row = rows().find(b => b.textContent?.trim() === name);
  if (!row) throw new Error(`Missing row ${name}`);
  return row;
};

describe("the engine popup at rest", () => {
  const alternate = { ...engine, id: "alternate", label: "Fixture engine", builtIn: false, family: "chromium" };
  beforeEach(() => { offered.value = [engine, alternate]; });

  it("shows only the switch rows and More…, with a check on the current engine", async () => {
    await act(() => render(h(EngineItems, { tab, onDone: () => {} }), root));
    expect(rows().map(b => b.textContent?.trim())).toEqual(["Built-in", "Switch to Chromium", "More…"]);
    expect(rowNamed("Built-in").getAttribute("aria-current")).toBe("true");
    expect(rowNamed("Built-in").disabled).toBe(false);
  });

  it("reveals the site rule and new-tab default families behind More…, and moves focus to the first of them", async () => {
    await act(() => render(h(EngineItems, { tab, onDone: () => {} }), root));
    await act(() => rowNamed("More…").click());
    const names = rows().map(b => b.textContent?.trim());
    expect(names).toContain("Always open old.example in Chromium");
    expect(names).toContain("Use Chromium for all new tabs");
    expect(names).not.toContain("More…");
    expect(document.activeElement).toBe(rowNamed("Always open old.example in Built-in"));
    expect(rowNamed("Use Built-in for all new tabs").getAttribute("aria-current")).toBe("true");
  });

  it.each([{profile:"project-example"}, {agent:true}, {private:true}])("does not offer Chromium to a confirmed separate profile (%j)", async profile => {
    offered.value = [engine, {...alternate, features:{ profiles:false }}];
    const reviewed = {...tab, ...profile};
    tabs.value = {tabs:[reviewed]};
    await act(() => render(h(EngineItems, { tab:reviewed, onDone: () => {} }), root));
    const blocked = rowNamed("Chromium, Not for this profile.");
    expect(blocked.disabled).toBe(true);
    expect(rowNamed("Built-in").getAttribute("aria-current")).toBe("true");
    await act(() => { blocked.dispatchEvent(new MouseEvent("click", {bubbles:true})); });
    expect(switches.requestEngine).not.toHaveBeenCalled();
    await act(() => rowNamed("More…").click());
    expect(rowNamed("Use Chromium for new Personal tabs").disabled).toBe(false);
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("starts with the families revealed when the site already has a rule", async () => {
    siteRules.value = { "old.example": "system" };
    await act(() => render(h(EngineItems, { tab, onDone: () => {} }), root));
    const names = rows().map(b => b.textContent?.trim());
    expect(names).not.toContain("More…");
    expect(names).toContain("Stop opening old.example in Built-in");
    expect(names).toContain("Use Chromium for all new tabs");
  });

  it("keeps each revealed row calling the same action", async () => {
    saveRule.mockResolvedValue();
    const done = vi.fn();
    const registry = await import("../engines/registry");
    vi.mocked(registry.engineAction).mockReset().mockResolvedValue(undefined as never);
    await act(() => render(h(EngineItems, { tab, onDone: done }), root));
    await act(() => rowNamed("More…").click());
    await act(() => rowNamed("Always open old.example in Chromium").click());
    expect(saveRule).toHaveBeenCalledExactlyOnceWith("old.example", "alternate");
    await act(() => render(null, root));
    await act(() => render(h(EngineItems, { tab, onDone: done }), root));
    await act(() => rowNamed("More…").click());
    await act(() => rowNamed("Use Chromium for all new tabs").click());
    expect(registry.engineAction).toHaveBeenCalledExactlyOnceWith({ action: "switch", engineId: "alternate", copyCookies: true });
    await act(() => rowNamed("Use Built-in for all new tabs").click());
    expect(registry.engineAction).toHaveBeenCalledTimes(1);
  });
});

it.each(["new page", "new workspace", "agent takes control", "same page"])("reopens only the exact tab reviewed when the rule save completes (%s)", async change => {
  let saved!: () => void;
  saveRule.mockImplementationOnce(() => new Promise(resolve => { saved = resolve; }));
  await act(() => render(h(EngineItems, { tab, onDone: () => {} }), root));
  await act(() => rowNamed("More…").click());
  const button = [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("Always open old.example"))!;
  await act(() => button.click());
  expect(saveRule).toHaveBeenCalledExactlyOnceWith("old.example", "system");
  if (change === "new page") tabs.value = { tabs: [{ ...tab, url: "https://other.example/" }] };
  if (change === "new workspace") workspace.workspace = "work-two";
  if (change === "agent takes control") tabs.value = { tabs: [{ ...tab, agent: true, control: "agent" }] };
  await act(async () => { saved(); });
  if (change === "same page") expect(reopenTab).toHaveBeenCalledExactlyOnceWith("a", { engine: null });
  else expect(reopenTab).not.toHaveBeenCalled();
});

it.each(["page changed", "Agent took control", "same tab"] as const)("only switches the engine for a tab that still matches its menu (%s)", async change => {
  offered.value = [engine, { ...engine, id: "alternate", label: "Fixture engine", builtIn: false, family: "chromium" }];
  await act(() => render(h(EngineItems, { tab, onDone: () => {} }), root));
  const switchButton = [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Switch to Chromium");
  if (!switchButton) throw new Error("Missing engine switch");
  await act(() => {
    if (change === "page changed") tabs.value = { tabs: [{ ...tab, url: "https://replacement.invalid/" }] };
    if (change === "Agent took control") tabs.value = { tabs: [{ ...tab, agent: true, control: "agent" }] };
    switchButton.click();
  });
  if (change === "same tab") expect(switches.requestEngine).toHaveBeenCalledExactlyOnceWith("a", "alternate");
  else expect(switches.requestEngine).not.toHaveBeenCalled();
});

it("does not clear a site rule from a tab the agent is driving", async () => {
  siteRules.value = { "old.example": "system" };
  const held = { ...tab, agent: true, control: "agent" as const };
  tabs.value = { tabs: [held] };
  const done = vi.fn();
  await act(() => render(h(EngineItems, { tab: held, onDone: done }), root));
  const clear = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === "Stop opening old.example in Built-in");
  if (!clear) throw new Error("Missing Stop opening row (was Clear site rule)");
  await act(() => clear.click());
  expect(clear.disabled).toBe(true);
  expect(saveRule).not.toHaveBeenCalled();
  expect(reopenTab).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
});

it.each([
  { label: "Cancel setup", phase: "download", by: "replacement" },
  { label: "Cancel setup", phase: "download", by: "same request switching" },
  { label: "Retry", phase: "error", by: "replacement" },
  { label: "Dismiss engine progress", phase: "download", by: "replacement" },
] as const)("does not apply stale $label after $by", async ({ label, phase, by }) => {
  switches.pendingSwitches.value = { a: { source, token: 1, engineId: "old", phase, ...(phase === "error" ? { error: "download stopped" } : {}) } };
  await act(() => render(h(EngineProgress, { tabId: "a" }), root));
  const button = [...root.querySelectorAll("button")].find(b => b.textContent === label || b.getAttribute("aria-label") === label);
  if (!button) throw new Error(`Missing ${label} button`);
  await act(() => {
    switches.pendingSwitches.value = { a: by === "replacement"
      ? { source, token: 2, engineId: "new", phase: "download" }
      : { source, token: 1, engineId: "old", phase: "switching" } };
    button.click();
  });
  expect(switches.cancelEngineSwitch).not.toHaveBeenCalled();
  expect(switches.requestEngine).not.toHaveBeenCalled();
  expect(switches.dismissEngineProgress).not.toHaveBeenCalled();
});

it("describes the shared effect only on a cancelable engine setup", async () => {
  const first = { source, token: 1, engineId: "system", phase: "download" as const };
  const second = { ...first, token: 2 };
  switches.pendingSwitches.value = { a: first, b: second };
  await act(() => render(h("div", {}, h(EngineProgress, { tabId: "a" }), h(EngineProgress, { tabId: "b", inline: true })), root));

  const rows = [...root.querySelectorAll(".engine-progress")];
  expect(rows).toHaveLength(2);
  const describedBy = rows.map(row => {
    const cancel = row.querySelector<HTMLButtonElement>("button[aria-describedby]");
    expect(cancel?.textContent).toBe("Cancel setup");
    expect(cancel?.disabled).toBe(false);
    const id = cancel?.getAttribute("aria-describedby");
    if (!id) throw new Error("Missing Cancel setup description");
    const description = document.getElementById(id);
    expect(description?.textContent).toBe("Applies to all tabs waiting for this engine.");
    expect(description?.closest(".engine-progress")).toBe(row);
    expect(description?.closest('[role="status"]')).toBeNull();
    return id;
  });
  expect(new Set(describedBy).size).toBe(2);

  await act(() => {
    switches.pendingSwitches.value = {
      a: { ...first, phase: "switching" },
      b: { ...second, phase: "error", error: "Fixture transfer stopped" },
    };
  });
  const switching = rows[0]?.querySelector<HTMLButtonElement>("button");
  expect(switching?.textContent).toBe("Cancel setup");
  expect(switching?.disabled).toBe(true);
  expect(switching?.hasAttribute("aria-describedby")).toBe(false);
  expect(rows[1]?.querySelector("button")?.textContent).toBe("Retry");
  expect(rows[1]?.querySelector("button")?.hasAttribute("aria-describedby")).toBe(false);
  expect(root.textContent).not.toContain("Applies to all tabs waiting for this engine.");
  expect(switches.cancelEngineSwitch).not.toHaveBeenCalled();
  expect(switches.requestEngine).not.toHaveBeenCalled();
});

it("keeps download byte updates and controls outside the engine phase status", async () => {
  const mb = 1024 * 1024;
  engineLoad.value = { ...engine, download: { phase: "Downloading", total: 100 * mb, received: 40 * mb } };
  switches.pendingSwitches.value = { a: { source, token: 1, engineId: "system", phase: "download" } };
  await act(() => render(h(EngineProgress, { tabId: "a" }), root));
  const status = root.querySelector('[role="status"]');
  if (!status) throw new Error("Missing engine status");
  const initial = status.textContent;
  expect(root.textContent).toContain("40 MB / 100 MB · 40%");
  await act(() => { engineLoad.value = { ...engineLoad.value, download: { ...engineLoad.value.download, received: 60 * mb } }; });
  expect(root.textContent).toContain("60 MB / 100 MB · 60%");
  expect(root.querySelector<HTMLProgressElement>('progress[aria-label="Engine download progress"]')?.value).toBe(60 * mb);
  expect(status.textContent).toBe(initial);
  expect(status.textContent).toBe("Built-in · Downloading");
  expect(status.querySelector("button,progress")).toBeNull();

  await act(() => {
    switches.pendingSwitches.value = { a: { source, token: 1, engineId: "system", phase: "error", error: "Fixture transfer stopped" } };
  });
  expect(root.querySelector('[role="status"]')).toBe(status);
  expect(status.textContent).toBe("Fixture transfer stopped");
  expect(status.querySelector("button")).toBeNull();
  expect([...root.querySelectorAll("button")].some(button => button.textContent === "Retry")).toBe(true);
});

it.each(["preparing", "warming", "switching"] as const)("does not expose a stale download meter during %s", async phase => {
  engineLoad.value = { ...engine, download: { phase: "Complete", total: 100, received: 100 } };
  switches.pendingSwitches.value = { a: { source, token: 1, engineId: "system", phase } };
  await act(() => render(h(EngineProgress, { tabId: "a" }), root));
  expect(root.querySelector("progress")).toBeNull();
  expect(root.querySelector('[role="status"]')?.textContent).toBe(`Built-in · ${{ preparing: "Getting ready", warming: "Starting", switching: "Switching this tab" }[phase]}`);
  expect(root.textContent).toContain("Your page will switch when ready");
});

it.each(["preparing", "warming", "switching"] as const)(
  "shows current engine progress and controls during %s despite an old download error", async phase => {
    engineLoad.value = { ...engine, download: { phase: "error", error: "Old engine download interrupted" } };
    switches.pendingSwitches.value = { a: { source, token: 1, engineId: "system", phase } };
    await act(() => render(h(EngineProgress, { tabId: "a" }), root));
    const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent === name);
    expect(root.querySelector('[role="status"]')?.textContent).toBe(`Built-in · ${{ preparing: "Getting ready", warming: "Starting", switching: "Switching this tab" }[phase]}`);
    expect(button("Retry")).toBeUndefined();
    expect(button("Cancel setup")?.disabled).toBe(phase === "switching");
    if (phase !== "switching") {
      await act(() => button("Cancel setup")?.click());
      expect(switches.cancelEngineSwitch).toHaveBeenCalledExactlyOnceWith("a");
    }
    expect(switches.requestEngine).not.toHaveBeenCalled();
  },
);

it("allows a current request to be cancelled", async () => {
  switches.pendingSwitches.value = { a: { source, token: 1, engineId: "old", phase: "download" } };
  await act(() => render(h(EngineProgress, { tabId: "a" }), root));
  const cancel = [...root.querySelectorAll("button")].find(b => b.textContent === "Cancel setup");
  if (!cancel) throw new Error("Missing Cancel setup button");
  await act(() => cancel.click());
  expect(switches.cancelEngineSwitch).toHaveBeenCalledExactlyOnceWith("a");
});


it("retries the same engine while its current request still has an error", async () => {
  switches.pendingSwitches.value = { a: { source, token: 1, engineId: "old", phase: "error", error: "download stopped" } };
  await act(() => render(h(EngineProgress, { tabId: "a" }), root));
  const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry");
  if (!retry) throw new Error("Missing Retry button");
  await act(() => retry.click());
  expect(switches.requestEngine).toHaveBeenCalledExactlyOnceWith("a", "old");
});


it("keeps a dismissed failure available for manual Retry only in Engine options", async () => {
  switches.pendingSwitches.value = { a: { source, token: 1, engineId: "old", phase: "error", error: "Fixture switch failed", dismissed: true } };
  await act(() => render(h("div", {}, h(EngineProgress, { tabId: "a" }), h(EngineProgress, { tabId: "a", inline: true })), root));
  expect(root.querySelector(".engine-progress.banner")).toBeNull();
  const options = root.querySelector(".engine-progress.inline");
  expect(options?.querySelector('[role="status"]')?.textContent).toBe("Fixture switch failed");
  const retry = options?.querySelector("button");
  expect(retry?.textContent).toBe("Retry");
  expect(switches.requestEngine).not.toHaveBeenCalled();
  await act(() => retry?.click());
  expect(switches.requestEngine).toHaveBeenCalledExactlyOnceWith("a", "old");
});

it("does not retry after the engine recovers and the same request starts switching", async () => {
  switches.pendingSwitches.value = { a: { source, token: 1, engineId: "system", phase: "download" } };
  engineLoad.value = { ...engine, download: { error: "Engine download interrupted" } };
  await act(() => render(h(EngineProgress, { tabId: "a" }), root));
  const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry");
  if (!retry) throw new Error("Missing Retry button");
  await act(() => {
    engineLoad.value = engine;
  offered.value = [engine];
  siteRules.value = {};
    switches.pendingSwitches.value = { a: { source, token: 1, engineId: "system", phase: "switching" } };
    retry.click();
  });
  expect(switches.requestEngine).not.toHaveBeenCalled();
});
