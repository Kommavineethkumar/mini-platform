// @vitest-environment happy-dom
// The project's pages on the new tab page: an open one is shown, a closed one opens in this tab. When the page shows them, and in which tabs never: StartPage.lists.test.tsx.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { parseProjectHere, setProjectHere, useProjectHere } from "@mini/kit";

type T = { id: string; url: string; private?: boolean };
const tabs = signal<{ activeId: string; tabs: T[] }>({ activeId: "new", tabs: [] });
const activate = vi.fn(async (_id: string) => {}), navigate = vi.fn(async (_id: string, _url: string) => {}), toastError = vi.fn();
vi.mock("../state", () => ({ tabs }));
const closeTab = vi.fn(async (_id: string) => true);
const openPages = vi.fn(async (_ask: { pages: { id: string }[]; front?: string }, _o: object): Promise<{ tabs: Record<string, string>; opened: number }> => ({ tabs: {}, opened: 0 }));
vi.mock("../tabActions", () => ({ activate: (id: string) => activate(id), closeTab: (id: string) => closeTab(id) }));
vi.mock("../projectReopen", () => ({ openPages: (a: never, o: never) => openPages(a, o) }));
vi.mock("../pages", () => ({ navigate: (id: string, url: string) => navigate(id, url) }));
vi.mock("../mini", () => ({ mini: { context: { workspace: "w1" }, ui: { toastError: (m: string) => toastError(m) } } }));
vi.mock("./common", () => ({ SiteBadge: () => null }));
const { StartProject, StartProjectAll, START_PROJECT_MAX } = await import("./StartProject");

let root: HTMLElement;
function Both() { const project = useProjectHere(); return project && <><StartProjectAll project={project} /><StartProject project={project} /></>; }
const mount = () => act(() => render(<Both />, root));
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.start-project-row")];
const press = (i: number) => act(async () => { rows()[i].click(); await vi.dynamicImportSettled(); });
const page = (n: number) => ({ id: `t${n}`, title: `Page ${n}`, url: `https://s${n}.example/p` });
const inProject = (n: number) => setProjectHere(parseProjectHere({ name: "Lisbon", color: "#0a84ff", ids: [], pages: Array.from({ length: n }, (_, i) => page(i + 1)) }));

beforeEach(() => { vi.clearAllMocks(); navigate.mockImplementation(async () => {}); root = document.body.appendChild(document.createElement("div")); tabs.value = { activeId: "new", tabs: [] }; });
afterEach(() => { act(() => render(null, root)); root.remove(); setProjectHere(null); });

it("shows an open page and opens a closed one here", async () => {
  inProject(3);
  tabs.value = { activeId: "new", tabs: [{ id: "t1", url: page(1).url }, { id: "p", url: page(2).url, private: true }, { id: "again", url: page(3).url }] };
  mount();
  await press(0);
  expect(activate).toHaveBeenLastCalledWith("t1");
  await press(1); // open only in a private tab: that tab is not named or shown
  expect(navigate).toHaveBeenCalledExactlyOnceWith("new", page(2).url);
  await press(2); // closed and opened again since: the tab there is now
  expect(activate).toHaveBeenLastCalledWith("again");
});
it("shows at most eight", () => {
  mount();
  act(() => inProject(12));
  expect(rows()).toHaveLength(START_PROJECT_MAX);
});
it("says so when a page does not open", async () => {
  navigate.mockImplementation(async () => { throw new Error("no"); });
  inProject(1);
  mount();
  await press(0);
  expect(toastError).toHaveBeenCalledWith("Couldn't open that page. Try again.");
});

it("brings a closed page back as it was, in the empty tab's stead", async () => {
  openPages.mockResolvedValueOnce({ tabs: { t2: "t2" }, opened: 1 });
  inProject(2);
  mount();
  await press(1);
  expect(openPages).toHaveBeenCalledExactlyOnceWith({ workspace: "w1", pages: [page(2)], front: "t2" }, { keptOnly: true, left: 0 });
  expect(navigate).not.toHaveBeenCalled();
  expect(closeTab).toHaveBeenCalledExactlyOnceWith("new");
});
it("opens all the closed ones in one press, and offers that only for two or more", async () => {
  inProject(12);
  tabs.value = { activeId: "new", tabs: [{ id: "t1", url: page(1).url }] };
  mount();
  const all = () => root.querySelector<HTMLButtonElement>(".start-link");
  expect(all()?.getAttribute("aria-label")).toBe("Open all 11 closed pages of Lisbon");
  await act(async () => { all()?.click(); await vi.dynamicImportSettled(); });
  expect(openPages.mock.calls[0]?.[0].pages.map((p) => p.id)).toEqual(Array.from({ length: 11 }, (_, i) => `t${i + 2}`));
  expect(openPages.mock.calls[0]?.[0].front).toBeUndefined();
  expect(closeTab).not.toHaveBeenCalled();
  act(() => { tabs.value = { activeId: "new", tabs: Array.from({ length: 11 }, (_, i) => ({ id: `t${i + 1}`, url: page(i + 1).url })) }; });
  expect(all()).toBeNull();
});
