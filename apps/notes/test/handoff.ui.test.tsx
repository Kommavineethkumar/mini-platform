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
/** The hand-off button, whose words follow how many open items there are. */
const handOff = () => button("Hand off item") ?? button("Hand off items");
/** A row of the note toolbar's More menu, opened first (portalled: looked up in `document`). */
const moreRow = async (name: string) => {
  await act(async () => { must(host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]'), "More").click(); });
  return [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')].find((b) => b.querySelector(".t")?.firstChild?.textContent === name);
};
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

describe("Notes handoff", () => {
  it("opens the Agent with the live draft and opens the board", async () => {
    await act(async () => { render(<App />, host); });
    await tick();
    expect(host.textContent).toContain("1 open item");
    expect(button("Hand off item")).toBeTruthy();
    const textarea = must(host.querySelector("textarea"));
    await act(async () => { textarea.value = "Meeting\n- [ ] Follow up\n* [ ] Send notes"; textarea.dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(() => { expect(host.textContent).toContain("2 open items"); });
    expect(button("Hand off items")).toBeTruthy();
    await act(async () => { must(handOff()).click(); });
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: expect.stringContaining("- Follow up\n- Send notes"), send: false, source: "notes" } });
    expect(mocks.toast).toHaveBeenCalledWith("Sent action items to the Agent. Review the prompt, then send it.");
    const board = must(await moreRow("Open Team board"), "Open Team board");
    await act(async () => { board.click(); });
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main" });
  });
  it("waits for composed checklist text before opening the unsent Agent prompt", async () => {
    await act(() => { render(<App />, host); });
    await tick();
    const field = must(host.querySelector("textarea"));
    await act(() => {
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      field.value = "Meeting\n- [ ] unfinished";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { must(handOff()).click(); });
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
    await act(() => {
      field.value = "Meeting\n- [ ] 完成した項目";
      field.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    expect(mocks.openView).not.toHaveBeenCalled();
    await act(() => { must(handOff()).click(); });
    expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel",
      params: { prompt: expect.stringContaining("- 完成した項目"), send: false, source: "notes" } });
  });

  it("does not hand off an old checklist when its last item was just completed", async () => {
    await act(async () => { render(<App />, host); });
    await tick();
    const old = must(handOff());
    const field = must(host.querySelector("textarea"));
    await act(() => {
      field.value = "Meeting\n- [x] Follow up";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      old.click();
    });
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(handOff()).toBeUndefined());

    await act(() => {
      field.value = "Meeting\n- [x] Follow up\n- [ ] Review the new plan";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(handOff()).toBeTruthy());
    await act(() => must(handOff()).click());
    expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel",
      params: { prompt: expect.stringContaining("- Review the new plan"), send: false, source: "notes" } });
    expect(mocks.openView.mock.calls[0]?.[0]?.params?.prompt).not.toContain("- Follow up");
  });

  it("offers the board in More for a signed-in person even without unchecked items, and shows no hand-off bar", async () => {
    mocks.context.account = "account";
    mocks.list.mockResolvedValue([{ id: "n_1", text: "Meeting\n- [x] Done", title: "Meeting", pinned: false, createdAt: 1, updatedAt: 1 }]);
    await act(async () => { render(<App />, host); });
    await tick();
    // no open items: no hand-off bar, and the board is in More
    expect(host.querySelector(".collaboration")).toBeNull();
    expect(handOff()).toBeUndefined();
    expect(await moreRow("Open Team board")).toBeTruthy();
    mocks.context.account = undefined;
    mocks.list.mockReset();
  });
});
