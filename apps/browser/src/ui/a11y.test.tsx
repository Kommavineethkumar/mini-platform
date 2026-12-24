// @vitest-environment happy-dom
// What a screen reader is given in Browser: a heading on the start page, History as lists, and the end of a load or a search in words.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: {}, call: async () => ({}), audience: {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }), on: () => () => {},
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));
const S = await import("../state");
const P = await import("./Pages");
const { LoadBar } = await import("./LoadBar");

const root = document.createElement("div");
const later = async (ms: number) => { for (let at = 0; at < ms; at += 50) await act(async () => { await new Promise((done) => setTimeout(done, 50)); }); };
beforeEach(() => { document.body.append(root); document.documentElement.dataset.inShell = "true"; S.history.value = []; S.hostHistory.value = []; });
afterEach(() => { act(() => render(null, root)); root.remove(); delete document.documentElement.dataset.inShell; });

it("heads the start page inside Mini too", async () => {
  await act(async () => { render(<P.StartPage privateTab={false} onOpen={() => {}} />, root); });
  expect(root.querySelector("h1")?.textContent).toBe("New tab");
});

it("lists History by day under a heading, and says how many pages a search found", async () => {
  const at = Date.now();
  S.history.value = [{ url: "https://example.com/a", title: "Apples", visitedAt: at, by: "you" }, { url: "https://example.com/b", title: "Pears", visitedAt: at - 1000, by: "you" }] as typeof S.history.value;
  await act(async () => { render(<P.HistoryPage onOpen={() => {}} />, root); });
  const day = root.querySelector("h2")?.textContent;
  expect(root.querySelectorAll(`ul[aria-label="${day}"] > li`)).toHaveLength(2);
  const box = root.querySelector<HTMLInputElement>('input[placeholder="Search history"]');
  if (!box) throw new Error("no search box");
  await act(async () => { box.value = "appl"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await later(800);
  expect([...root.querySelectorAll('[role="status"]')].map((e) => e.textContent)).toContain("1 matching page");
});

it("says a page has loaded, by its name, and nothing for one that was stopped", async () => {
  const said = () => root.querySelector('[role="status"]')?.textContent;
  const draw = (loading: boolean, completion: number, title: string) => act(async () => { render(<LoadBar loading={loading} completion={completion} title={title} />, root); });
  await draw(true, 0, "example.com");
  await draw(false, 0, "example.com");
  await later(500);
  expect(said()).toBe("");
  await draw(true, 0, "example.com");
  await draw(false, 1, "example.com");
  await draw(false, 1, "Example Domain");
  await later(500);
  expect(said()).toBe("Example Domain loaded");
});
