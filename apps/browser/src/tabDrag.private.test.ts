import { describe, expect, it, vi } from "vitest";
import { setTabDrag } from "./mini";
import { takePage } from "./pages";
import { dispatch, refreshTabs, tabs } from "./state";
import { activate } from "./tabActions";

vi.mock("./mini", () => ({ mini: { app: { id: "dev.mini.browser" } }, setTabDrag: vi.fn() }));
vi.mock("./pages", () => ({ takePage: vi.fn() }));
vi.mock("./state", () => ({ dispatch: vi.fn(), instanceId: () => "i1", refreshTabs: vi.fn(), tabs: { value: { tabs: [] } } }));
vi.mock("./tabActions", () => ({ activate: vi.fn() }));

import { dropTab, moveTabBeside, startTabDrag } from "./tabDrag";
import type { Tab } from "./core/types";

const drag = (priv: boolean) => {
  vi.mocked(setTabDrag).mockClear();
  const data = new Map<string, string>();
  const event = { dataTransfer: { setData: (k: string, v: string) => data.set(k, v), effectAllowed: "" } } as unknown as DragEvent;
  startTabDrag(event, { id: "t", url: "https://p.example/x", title: "Secret title", private: priv } as never);
  return data;
};

describe("dragging a tab", () => {
  it("puts a normal tab's address in the readable drag data", () => {
    expect(drag(false).get("text/plain")).toBe("https://p.example/x");
  });
  it("keeps a private tab's address out of the data other apps can read", () => {
    const data = drag(true);
    expect([...data.keys()]).toEqual(["application/x-mini-browser-tab"]);
  });
  it("keeps a private tab's address and title out of every drag entry and out of the shell's drag state", () => {
    const data = drag(true);
    const everything = JSON.stringify([...data.entries()]) + JSON.stringify(vi.mocked(setTabDrag).mock.calls);
    expect(everything).not.toContain("p.example");
    expect(everything).not.toContain("Secret title");
    const payload = JSON.parse(data.get("application/x-mini-browser-tab") ?? "{}");
    expect(payload).toMatchObject({ appId: "dev.mini.browser", tabId: "t", sourceInstance: "i1" });
  });
  it("still carries a normal tab's address and title (the shell shows and moves it)", () => {
    const data = drag(false);
    const payload = JSON.parse(data.get("application/x-mini-browser-tab") ?? "{}");
    expect(payload).toMatchObject({ url: "https://p.example/x", title: "Secret title" });
    expect(JSON.stringify(vi.mocked(setTabDrag).mock.calls)).toContain("p.example");
  });
});


describe("dropping a tab on a specific tab", () => {
  const tab = (id: string): Tab => ({ id, url: "https://fixture.example/", title: id, pinned: false, private: false, agent: false, group: null, lastActive: 1 });
  const event = () => ({
    preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: {
      getData: () => JSON.stringify({ tabId: "source", appId: "dev.mini.browser" }),
    },
  }) as unknown as DragEvent;

  it("does not take the dragged tab if the drop target vanished during refresh", async () => {
    vi.clearAllMocks();
    tabs.value.tabs = [tab("source"), tab("target")];
    vi.mocked(refreshTabs).mockImplementationOnce(async () => { tabs.value.tabs = [tab("source")]; });
    await dropTab(event(), "target");
    expect(dispatch).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    expect(takePage).not.toHaveBeenCalled();
  });

  it("leaves selection untouched when a background tab is dropped onto itself", async () => {
    vi.clearAllMocks();
    tabs.value.tabs = [tab("source"), tab("target")];
    await dropTab(event(), "source");
    expect(setTabDrag).toHaveBeenCalledExactlyOnceWith({ active: false });
    expect(dispatch).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    expect(takePage).not.toHaveBeenCalled();
  });

  it("still activates a tab dropped into the pane rather than onto a tab", async () => {
    vi.clearAllMocks();
    tabs.value.tabs = [tab("source"), tab("target")];
    await dropTab(event());
    expect(dispatch).not.toHaveBeenCalled();
    expect(activate).toHaveBeenCalledExactlyOnceWith("source");
    expect(takePage).toHaveBeenCalledExactlyOnceWith("source");
  });

  it("still moves and takes a tab when its specific target is present", async () => {
    vi.clearAllMocks();
    tabs.value.tabs = [tab("source"), tab("target")];
    await dropTab(event(), "target");
    expect(dispatch).toHaveBeenCalledWith({ type: "moveTo", id: "source", groupId: null, order: 0 });
    expect(activate).toHaveBeenCalledWith("source");
    expect(takePage).toHaveBeenCalledWith("source");
  });

  it("moves a tab beside another from the keyboard, in the group it was in, and not when either is gone", async () => {
    vi.clearAllMocks();
    tabs.value.tabs = [tab("a"), tab("b"), tab("c")];
    expect(await moveTabBeside("a", "b", true)).toBe(true);
    expect(dispatch).toHaveBeenLastCalledWith({ type: "moveTo", id: "a", order: 1 });
    expect(await moveTabBeside("c", "b", false)).toBe(true);
    expect(dispatch).toHaveBeenLastCalledWith({ type: "moveTo", id: "c", order: 1 });
    expect(await moveTabBeside("a", "gone", true)).toBe(false);
    expect(await moveTabBeside("gone", "a", true)).toBe(false);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(activate).not.toHaveBeenCalled();
  });
});
