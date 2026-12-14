// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  context: { workspace: "local:ws_1", account: undefined as string | undefined, org: undefined as string | undefined, project: undefined as string | undefined },
  openView: vi.fn(), toast: vi.fn(),
  list: vi.fn(async () => [{ id: "n_1", text: "Meeting\n- [ ] Follow up", title: "Meeting", pinned: false, createdAt: 1, updatedAt: 1 }]),
}));
vi.mock("../src/api", () => ({ api: { list: mocks.list }, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: mocks.context, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
  on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
  ui: { setTitle: vi.fn(), toast: mocks.toast, openView: mocks.openView },
} }));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); vi.clearAllMocks(); });
const tick = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

describe("Notes handoff", () => {
  it("opens the Agent with the live draft and opens the board", async () => {
    await act(async () => { render(<App />, host); });
    await tick();
    expect(host.textContent).toContain("1 open item");
    const textarea = host.querySelector("textarea")!;
    await act(async () => { textarea.value = "Meeting\n- [ ] Follow up\n* [ ] Send notes"; textarea.dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(() => { expect(host.textContent).toContain("2 open items"); });
    await act(async () => { button("Hand off items")!.click(); });
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: expect.stringContaining("- Follow up\n- Send notes"), send: false, source: "notes" } });
    expect(mocks.toast).toHaveBeenCalledWith("Sent action items to the Agent. Review the prompt, then send it.");
    await act(async () => { button("Open board")!.click(); });
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main" });
  });
  it("waits for composed checklist text before opening the unsent Agent prompt", async () => {
    await act(() => { render(<App />, host); });
    await tick();
    const field = host.querySelector("textarea")!;
    await act(() => {
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      field.value = "Meeting\n- [ ] unfinished";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { button("Hand off items")!.click(); });
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
    await act(() => {
      field.value = "Meeting\n- [ ] 完成した項目";
      field.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    expect(mocks.openView).not.toHaveBeenCalled();
    await act(() => { button("Hand off items")!.click(); });
    expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel",
      params: { prompt: expect.stringContaining("- 完成した項目"), send: false, source: "notes" } });
  });

  it("shows the board for an organisation even without unchecked items", async () => {
    mocks.context.account = "account";
    mocks.list.mockResolvedValue([{ id: "n_1", text: "Meeting\n- [x] Done", title: "Meeting", pinned: false, createdAt: 1, updatedAt: 1 }]);
    await act(async () => { render(<App />, host); });
    await tick();
    expect(button("Open board")).toBeTruthy();
    expect(button("Hand off items")).toBeUndefined();
    mocks.context.account = undefined;
    mocks.list.mockReset();
  });
});
