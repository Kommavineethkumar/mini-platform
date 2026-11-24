import { describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { app: { id: "dev.mini.browser" } }, setTabDrag: vi.fn() }));
vi.mock("./pages", () => ({ takePage: vi.fn() }));
vi.mock("./state", () => ({ dispatch: vi.fn(), instanceId: () => "i1", refreshTabs: vi.fn(), tabs: { value: { tabs: [] } } }));
vi.mock("./tabActions", () => ({ activate: vi.fn() }));

import { startTabDrag } from "./tabDrag";

const drag = (priv: boolean) => {
  const data = new Map<string, string>();
  const event = { dataTransfer: { setData: (k: string, v: string) => data.set(k, v), effectAllowed: "" } } as unknown as DragEvent;
  startTabDrag(event, { id: "t", url: "https://p.example/x", title: "T", private: priv } as never);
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
});
