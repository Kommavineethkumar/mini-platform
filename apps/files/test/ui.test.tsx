// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => ({ path: "", entries: [{ path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false }] })),
  recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  read: vi.fn(async () => ({ preview: { kind: "markdown", content: "# Welcome", outline: ["Welcome"], size: 9 } })),
  checkpoints: vi.fn(async () => ({ checkpoints: [] })), search: vi.fn(async () => ({ results: [] })),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error).message) }));
vi.mock("@mini/sdk", () => ({ mini: { view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {}, ui: { setTitle: vi.fn(), toast: vi.fn() } } }));
const host = document.createElement("div");
document.body.append(host);
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as any;
afterEach(() => render(null, host));

async function mount() {
  await act(async () => { render(<App />, host); });
  await apiMocks.list.mock.results.at(-1)?.value;
  await act(async () => { await Promise.resolve(); });
}

describe("Files view", () => {
  it("opens with a populated workspace list and accessible preview controls", async () => {
    await mount();
    expect(apiMocks.list).toHaveBeenCalled();
    expect(host.textContent).toContain("Active workspace");
    expect(host.textContent).toContain("README.md");
    expect(apiMocks.read).toHaveBeenCalledWith("README.md");
    expect(host.textContent).toContain("Welcome");
    expect(host.querySelector('[aria-label="Open checkpoints"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="Filter and search workspace files"]')).toBeTruthy();
  });
  it("selects a file and renders the inline preview", async () => {
    await mount();
    const row = [...host.querySelectorAll(".file-row")].find((el) => el.textContent?.includes("README.md")) as HTMLButtonElement;
    await act(async () => { row.click(); await Promise.resolve(); });
    expect(apiMocks.read).toHaveBeenCalledWith("README.md");
    expect(host.textContent).toContain("Welcome");
  });
  it("renders line numbers for code and a collapsible JSON tree", async () => {
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "code", content: "first\nsecond", size: 12 } } as any);
    await mount();
    expect(host.querySelector(".line-numbers")?.textContent).toBe("1\n2");

    render(null, host);
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "json", tree: { ok: true }, content: "{\"ok\":true}", size: 11 } } as any);
    await mount();
    expect(host.querySelector('[aria-label="JSON preview"]')).toBeTruthy();
    expect(host.textContent).toContain("ok");
    expect(host.textContent).toContain("true");
  });
});
