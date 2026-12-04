import { describe, expect, it, vi } from "vitest";
import { setTabDrag } from "./mini";

vi.mock("./mini", () => ({ mini: { app: { id: "dev.mini.browser" } }, setTabDrag: vi.fn() }));
vi.mock("./pages", () => ({ takePage: vi.fn() }));
vi.mock("./state", () => ({ dispatch: vi.fn(), instanceId: () => "i1", refreshTabs: vi.fn(), tabs: { value: { tabs: [] } } }));
vi.mock("./tabActions", () => ({ activate: vi.fn() }));

import { startTabDrag } from "./tabDrag";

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
