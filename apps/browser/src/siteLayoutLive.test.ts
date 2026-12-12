import { beforeEach, describe, expect, it, vi } from "vitest";
import { computed, signal } from "@preact/signals";

const h = vi.hoisted(() => ({ evals: [] as { tabId: string; script: string }[], answer: (_s: string): unknown => ({ key: "example.com", applied: true }), posted: [] as unknown[] }));
vi.mock("./state", async () => {
  const tabs = signal({ tabs: [{ id: "t1", url: "https://example.com/a", private: false, agent: false }], activeId: "t1" });
  return { tabs, activeTab: computed(() => tabs.value.tabs.find((t) => t.id === tabs.value.activeId) ?? null) };
});
vi.mock("./pages", async () => ({
  pages: signal({ t1: { wvId: "w1", loading: false } }),
  evalIn: async (tabId: string, script: string) => { h.evals.push({ tabId, script }); return h.answer(script); },
}));
vi.mock("./webview", () => ({ wv: { onEvent: () => () => {} } }));
vi.mock("./mini", () => ({ mini: { context: { workspace: "w" } } }));
vi.mock("./shell", () => ({ postShell: (m: unknown) => { h.posted.push(m); } }));

const live = await import("./siteLayoutLive");
const { tabs } = await import("./state");
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
const setSites = (s: Record<string, unknown>) => { live.sites.value = s as never; };

beforeEach(() => {
  live.resetSiteLayoutForTests();
  h.evals.length = 0; h.posted.length = 0;
  h.answer = (s) => ({ key: s.includes('"other.org"') ? "other.org" : "example.com", applied: !s.includes('C=""') });
  tabs.value = { tabs: [{ id: "t1", url: "https://example.com/a", private: false, agent: false }], activeId: "t1" } as never;
});

describe("applying site layouts to pages", () => {
  it("costs no call for a page with nothing to apply", async () => {
    await live.applyToPage("t1");
    expect(h.evals).toEqual([]);
  });
  it("applies on load and takes the sheet off when the edits go", async () => {
    setSites({ "example.com": { "auto:main": { gap: 4 } } });
    live.onPageEvent({ type: "webview.event", id: "w1", event: "loaded" });
    await settle();
    expect(h.evals.at(-1)!.script).toContain("html main{gap:4px!important}");
    setSites({});
    await live.applyToPage("t1");
    expect(h.evals.at(-1)!.script).toContain('C=""');
  });
  it("uses the URL the page's event reports, not a tab record that has not caught up", async () => {
    setSites({ "other.org": { "auto:nav": { hidden: true } } });
    live.onPageEvent({ type: "webview.event", id: "w1", event: "navigated", url: "https://other.org/x", loading: true });
    await settle();
    expect(h.evals.at(-1)!.script).toContain('K="other.org"');
    expect(h.evals.at(-1)!.script).toContain("display:none");
  });
  it("re-applies when a load finishes as `loading: false` and on title changes (SPA)", async () => {
    setSites({ "example.com": { "auto:main": { gap: 4 } } });
    h.evals.length = 0;
    live.onPageEvent({ type: "webview.event", id: "w1", event: "loading", loading: false });
    live.onPageEvent({ type: "webview.event", id: "w1", event: "title", title: "x" });
    live.onPageEvent({ type: "webview.event", id: "w1", event: "progress", progress: 0.5 });
    await settle();
    expect(h.evals.length).toBe(2);
  });
  it("private and agent tabs get nothing", async () => {
    setSites({ "example.com": { "auto:main": { gap: 4 } } });
    tabs.value = { tabs: [{ id: "t1", url: "https://example.com/a", private: true, agent: false }], activeId: "t1" } as never;
    h.evals.length = 0;
    await live.applyToPage("t1");
    expect(h.evals).toEqual([]);
  });
  it("Revert asks the shell (which owns the store)", () => {
    live.revertSite("example.com");
    expect(h.posted).toEqual([{ type: "layoutEdit.siteRevert", site: "example.com" }]);
  });
  it("Change This Site's Layout asks the shell to start the edit mode (flow BRW-23)", () => {
    live.editSite();
    expect(h.posted).toEqual([{ type: "layoutEdit.siteEdit" }]);
  });
});

describe("edit sessions", () => {
  it("leaving puts the saved sheet back only after the runtime is gone", async () => {
    setSites({ "example.com": { "auto:main": { gap: 4 } } });
    live.setRuntimeSource(async () => "globalThis.miniLayoutEdit={createLayoutEditRuntime:function(){return {handle:function(){},destroy:function(){}}}}");
    h.answer = (s) => (s.includes("__miniLayoutEdit_") && s.includes("createLayoutEditRuntime") ? { key: "example.com", ok: true } : s.includes("S.x()") ? true : s.includes("S.d()") ? { key: "example.com", msgs: [] } : { key: "example.com", applied: !s.includes('C=""') });
    live.handleShellPageMessage({ type: "layoutEdit.enter", mode: "ghost", scope: { kind: "all" }, overrides: {} });
    await settle();
    expect(h.posted).toContainEqual({ type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.ready", supported: true } });
    // while editing, applying is the session's business
    const before = h.evals.length;
    await live.applyToPage("t1");
    expect(h.evals.length).toBe(before);
    live.handleShellPageMessage({ type: "layoutEdit.exit" });
    await settle();
    const scripts = h.evals.map((e) => e.script);
    const stopAt = scripts.findIndex((s) => s.includes("S.x()"));
    const reapplyAt = scripts.map((s: string) => s.includes("html main{gap:4px!important}")).lastIndexOf(true);
    expect(stopAt).toBeGreaterThan(-1);
    expect(reapplyAt).toBeGreaterThan(stopAt);
  });
  it("does not start on a private tab", async () => {
    tabs.value = { tabs: [{ id: "t1", url: "https://example.com/a", private: true, agent: false }], activeId: "t1" } as never;
    live.handleShellPageMessage({ type: "layoutEdit.enter", mode: "ghost", scope: { kind: "all" }, overrides: {} });
    await settle();
    expect(h.evals).toEqual([]);
  });
});

it("removes the sheet when a site reverts while the earlier apply is still answering", async () => {
  let acknowledge!: (v: { key: string; applied: boolean }) => void;
  const applying = new Promise<{ key: string; applied: boolean }>(resolve => { acknowledge = resolve; });
  h.answer = script => script.includes('C=""') ? { key: "example.com", applied: false } : applying;
  setSites({ "example.com": { "auto:main": { gap: 4 } } });
  const put = live.applyToPage("t1");
  await vi.waitFor(() => expect(h.evals).toHaveLength(1));
  setSites({});
  const revert = live.applyToPage("t1");
  acknowledge({ key: "example.com", applied: true });
  await Promise.all([put, revert]);
  expect(h.evals.map(e => e.script)).toHaveLength(2);
  expect(h.evals.at(-1)?.script).toContain('C=""');
});
