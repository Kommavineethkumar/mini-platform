// @vitest-environment happy-dom
// Folder views (Labs): a list left open in groups by date over midnight.
import { render } from "preact";
import { useMemo } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { useViews, VIEWS_LAB } from "../src/views/useViews";
import { VIEWS_KEY } from "../src/views/keep";

vi.mock("../src/api", () => ({ api: {}, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: { labsViews: true }, context: { workspace: "one" }, on: () => () => {},
  kv: { get: async (key: string) => key === VIEWS_KEY ? { v: 1, all: { look: "list", group: "date" } } : undefined, set: async () => {} },
} }));
afterEach(() => { vi.useRealTimers(); });

it("moves a file from Today to Yesterday when the day ends", async () => {
  expect(VIEWS_LAB).toBe("labsViews");
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 23, 58) });
  const rows = [{ path: "note.txt", kind: "file", size: 1, mtime: new Date(2026, 11, 30, 15).getTime() }], root = document.createElement("div");
  // As the list does: arranged again only when the view says that it changed.
  function List() {
    const views = useViews({ folder: "", workspace: "one", narrow: false, plain: false });
    useMemo(() => views.arrange(rows), [views.state]);
    return <p>{views.arranged().map((g) => g.label).join()}</p>;
  }
  await act(async () => { render(<List />, root); });
  await vi.waitFor(() => expect(root.textContent).toBe("Today"));
  vi.setSystemTime(new Date(2026, 11, 31, 0, 1));
  await act(async () => { render(<List />, root); });
  expect(root.textContent).toBe("Yesterday");
  render(null, root);
});
