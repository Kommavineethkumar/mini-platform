// @vitest-environment happy-dom
// The project's pages on the new tab page: an open one is shown, a closed one opens in this tab, and a private tab shows none.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { parseProjectHere, setProjectHere } from "@mini/kit";

type T = { id: string; url: string; private?: boolean };
const tabs = signal<{ activeId: string; tabs: T[] }>({ activeId: "new", tabs: [] });
const activate = vi.fn(async (_id: string) => {}), navigate = vi.fn(async (_id: string, _url: string) => {}), toastError = vi.fn();
vi.mock("../state", () => ({ tabs }));
vi.mock("../tabActions", () => ({ activate: (id: string) => activate(id) }));
vi.mock("../pages", () => ({ navigate: (id: string, url: string) => navigate(id, url) }));
vi.mock("../mini", () => ({ mini: { ui: { toastError: (m: string) => toastError(m) } } }));
vi.mock("./common", () => ({ SiteBadge: () => null }));
const { StartProject, START_PROJECT_MAX } = await import("./StartProject");

let root: HTMLElement;
const mount = (privateTab = false) => act(() => render(<StartProject privateTab={privateTab} />, root));
const chips = () => [...root.querySelectorAll<HTMLButtonElement>("button.start-closed-chip")];
const press = (i: number) => act(async () => { chips()[i].click(); });
const page = (n: number) => ({ id: `t${n}`, title: `Page ${n}`, url: `https://s${n}.example/p` });
const inProject = (n: number) => setProjectHere(parseProjectHere({ name: "Lisbon", color: "#0a84ff", ids: [], pages: Array.from({ length: n }, (_, i) => page(i + 1)) }));

beforeEach(() => { vi.clearAllMocks(); navigate.mockImplementation(async () => {}); root = document.body.appendChild(document.createElement("div")); tabs.value = { activeId: "new", tabs: [] }; });
afterEach(() => { act(() => render(null, root)); root.remove(); setProjectHere(null); });

it("shows an open page and opens a closed one here", async () => {
  inProject(3);
  tabs.value = { activeId: "new", tabs: [{ id: "t1", url: page(1).url }, { id: "p", url: page(2).url, private: true }, { id: "again", url: page(3).url }] };
  mount();
  expect(root.textContent).toContain("In Lisbon");
  await press(0);
  expect(activate).toHaveBeenLastCalledWith("t1");
  await press(1); // open only in a private tab: that tab is not named or shown
  expect(navigate).toHaveBeenCalledExactlyOnceWith("new", page(2).url);
  await press(2); // closed and opened again since: the tab there is now
  expect(activate).toHaveBeenLastCalledWith("again");
});
it("draws nothing without a project or in a private tab, and at most eight", () => {
  mount();
  expect(root.innerHTML).toBe("");
  act(() => inProject(12));
  expect(chips()).toHaveLength(START_PROJECT_MAX);
  mount(true);
  expect(root.innerHTML).toBe("");
});
it("says so when a page does not open", async () => {
  navigate.mockImplementation(async () => { throw new Error("no"); });
  inProject(1);
  mount();
  await press(0);
  expect(toastError).toHaveBeenCalledWith("Couldn't open that page. Try again.");
});
