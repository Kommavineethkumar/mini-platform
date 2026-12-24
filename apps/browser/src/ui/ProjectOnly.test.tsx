// "In Lisbon" or "Everything" over History, Bookmarks, Read later and Downloads: when it is there, what it narrows, what a deletion
// covers while the list is narrow, and that everything is back the moment the project is left.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { parseProjectHere, setProjectHere } from "@mini/kit";

const store = new Map<string, unknown>();
const request = vi.fn(async (_m: string, _p: string, _b?: unknown): Promise<unknown> => ({ entries: [] }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: {}, audience: {}, call: vi.fn(), on: () => () => {}, handle: () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async (k: string) => structuredClone(store.get(k)), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, list: async (p: string) => [...store.keys()].filter((k) => k.startsWith(p)) },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request,
  },
}));
const S = await import("../state");
const T = await import("../projectTrail");
const L = await import("../readLater");
const live = await import("../live");
const { KV } = await import("../core/types");
const { HistoryPage, BookmarksPage } = await import("./Pages");
const { ReadLaterPage } = await import("./ReadLater");
const { DownloadsPopover } = await import("./Downloads");

let root: HTMLElement, stop: () => void;
const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const now = Date.now();
const show = (what: ComponentChild) => act(async () => { render(what, root); await wait(); });
const project = (urls: string[], name = "Lisbon", key = "pj_a", takes?: string) => act(async () => {
  setProjectHere(parseProjectHere({ key, name, color: "#0a84ff", ids: ["t"], takes, pages: urls.map((url, i) => ({ id: `t${i}`, title: url, url })) }));
  await wait();
});
const leave = () => act(async () => { setProjectHere(null); await wait(); });
const buttons = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")];
const button = (label: string) => {
  const b = buttons().find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label);
  if (!b) throw new Error(`no ${label}: ${buttons().map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`);
  return b;
};
const press = (label: string) => act(async () => { const b = button(label); b.focus(); b.click(); await wait(); });
const type = (sel: string, text: string) => act(async () => { const i = document.body.querySelector<HTMLInputElement>(sel); if (!i) throw new Error(sel); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); await wait(); });
const choice = () => document.body.querySelector<HTMLElement>(".project-only");
const checked = () => choice()?.querySelector('[aria-checked="true"]')?.textContent;
const count = () => choice()?.querySelector('[role="status"]')?.textContent;
const titles = () => [...document.body.querySelectorAll(".hist-row .ti, .dl-name")].map((x) => x.textContent);
const text = () => document.body.textContent ?? "";

beforeEach(() => { store.clear(); request.mockClear(); root = document.body.appendChild(document.createElement("div")); stop = T.startProjectTrail(); });
afterEach(async () => {
  await leave(); render(null, root); stop(); document.body.innerHTML = "";
  S.history.value = []; S.hostHistory.value = []; S.bookmarks.value = { folders: [], items: [] }; live.downloads.value = [];
});

const visits = (...names: string[]) => names.map((n, i) => ({ url: `https://${n}.example/`, title: n, visitedAt: now - i * 1000, by: "you" as const })).reverse();
const seedHistory = async (...names: string[]) => { const list = visits(...names); store.set(KV.history, list); S.history.value = list; };
const history = <HistoryPage onOpen={() => {}} />;

describe("History", () => {
  it("offers nothing without a project, or when none of its pages are here", async () => {
    await seedHistory("tram", "news");
    await show(history);
    expect(choice()).toBeNull();
    await project(["https://elsewhere.example/"]);
    expect(choice()).toBeNull();
    expect(titles()).toEqual(["tram", "news"]);
  });
  it("starts on Everything, narrows on a press, says how many, and is Everything again when the project is left", async () => {
    store.set("browser.projectTrail.pj_a", { v: 1, used: 1, rows: [["food.example", now - 1000]] });
    await seedHistory("tram", "food", "news");
    await project(["https://tram.example/"]);
    await show(history);
    expect([checked(), titles(), count()]).toEqual(["Everything", ["tram", "food", "news"], ""]);
    await press("In Lisbon");
    expect([checked(), titles(), count()]).toEqual(["In Lisbon", ["tram", "food"], "2 pages"]);
    await type('input[placeholder="Search history"]', "foo");
    expect(titles()).toEqual(["food"]);
    await leave();
    expect(choice()).toBeNull();
    expect(text()).not.toContain("Lisbon");
    await type('input[placeholder="Search history"]', "");
    expect(titles()).toEqual(["tram", "food", "news"]);
    // The choice is remembered: the next project starts narrow.
    await project(["https://news.example/"], "Work", "pj_b");
    expect([checked(), titles()]).toEqual(["In Work", ["news"]]);
    expect(store.get(KV.projectOnly)).toBe(true);
  });
  it("is moved with the arrow keys, as one stop, and is named", async () => {
    await seedHistory("tram", "news");
    await project(["https://tram.example/"]);
    await show(history);
    const group = choice()?.querySelector('[role="radiogroup"]');
    expect(group?.getAttribute("aria-label")).toBe("Which ones to show");
    expect([...(group?.querySelectorAll("button") ?? [])].map((b) => b.tabIndex)).toEqual([-1, 0]);
    await act(async () => { button("Everything").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); await wait(); });
    expect(checked()).toBe("In Lisbon");
  });
  it("covers the host's own older history too", async () => {
    await seedHistory("news");
    request.mockImplementation(async (m: string) => (m === "GET" ? { entries: ["tram", "wiki"].map((n, i) => ({ id: `h${i}`, url: `https://www.${n}.example/#top`, title: n, visitedAt: now - 9e7 - i, actor: { kind: "person" } })) } : {}));
    await project(["https://tram.example/"]);
    await show(history);
    expect(titles()).toEqual(["news", "tram", "wiki"]);
    await press("In Lisbon");
    expect(titles()).toEqual(["tram"]);
    request.mockImplementation(async () => ({ entries: [] }));
  });
  it("says a search was only in the project, and looks in everything on a press", async () => {
    await seedHistory("tram", "news");
    await project(["https://tram.example/"]);
    await show(history);
    await press("In Lisbon");
    await type('input[placeholder="Search history"]', "news");
    expect(text()).toContain("Only what is in Lisbon was looked through.");
    await press("Look in everything");
    expect([checked(), titles()]).toEqual(["Everything", ["news"]]);
  });
  it("Clear history deletes from all of it, and says so while only the project's show", async () => {
    await seedHistory("tram", "news");
    await project(["https://tram.example/"]);
    await show(history);
    await press("In Lisbon");
    await press("Clear history");
    expect(text()).toContain("Delete from all history, not only Lisbon:");
    await press("Last hour");
    expect(text()).toContain("Delete 2 pages from the last hour, not only what is in Lisbon?");
    await press("Cancel");
    await press("Clear history");
    await act(async () => { buttons().filter((b) => b.textContent === "Everything")[0].click(); await wait(); });
    expect(text()).toContain("Delete all history (2 pages), not only what is in Lisbon?");
    await press("Delete");
    expect(store.get(KV.history)).toEqual([]);
  });
  it("removing the project's last page leaves a list that says so, with a way to everything", async () => {
    await seedHistory("tram", "news");
    await project(["https://tram.example/"]);
    await show(history);
    await press("In Lisbon");
    await press("Remove tram from history");
    expect(titles()).toEqual([]);
    expect(text()).toContain("Nothing from Lisbon here");
    await press("Show everything");
    expect(titles()).toEqual(["news"]);
    expect(choice()).toBeNull();
  });
});

describe("Bookmarks", () => {
  const seed = () => {
    const state = { folders: [{ id: "f", name: "Trips" }], items: ["tram", "food", "news"].map((n, i) => ({ id: n, url: `https://${n}.example/`, title: n, folder: i ? "f" : null, addedAt: i + 1 })) };
    store.set(KV.bookmarks, state); S.bookmarks.value = state;
  };
  it("shows, ticks and removes only the project's", async () => {
    seed();
    await project(["https://tram.example/", "https://food.example/"]);
    await show(<BookmarksPage onOpen={() => {}} onOpenBackground={async () => "x"} />);
    await press("In Lisbon");
    expect([titles(), count()]).toEqual([["tram", "food"], "2 bookmarks"]);
    await press("Select");
    await press("Select all");
    await press("Remove");
    expect(text()).toContain("Removed 2 bookmarks.");
    expect(S.bookmarks.value.items.map((x) => x.id)).toEqual(["news"]);
    expect(text()).toContain("Nothing from Lisbon here");
    await press("Undo");
    expect(titles()).toEqual(["tram", "food"]);
  });
  it("Open all is not offered for a folder that shows only a part", async () => {
    seed();
    await project(["https://food.example/"]);
    await show(<BookmarksPage onOpen={() => {}} onOpenBackground={async () => "x"} />);
    await act(async () => { [...document.body.querySelectorAll<HTMLButtonElement>("nav button.row")].find((b) => b.textContent?.includes("Trips"))?.click(); await wait(); });
    expect(button("Open all 2")).toBeTruthy();
    await press("In Lisbon");
    expect(titles()).toEqual(["food"]);
    expect(buttons().some((b) => b.textContent?.startsWith("Open all"))).toBe(false);
  });
});

describe("Read later", () => {
  it("narrows what waits and what was read, and says when nothing is left", async () => {
    store.set(KV.readLater, { v: 1, items: ["tram", "news", "food"].map((n, i) => ({ id: n, url: `https://${n}.example/`, title: n, addedAt: now - i })) });
    await act(async () => { await L.loadReadLater(); });
    await project(["https://food.example/#menu"]);
    await show(<ReadLaterPage onOpen={() => {}} onOpenTeam={() => {}} />);
    expect(titles()).toEqual(["tram", "news", "food"]);
    await press("In Lisbon");
    expect([titles(), count()]).toEqual([["food"], "1 page"]);
    await press("Remove food");
    expect(text()).toContain("Nothing from Lisbon here");
    await press("Undo");
    expect(titles()).toEqual(["food"]);
    await leave();
    expect(titles()).toEqual(["tram", "news", "food"]);
  });
});

describe("Downloads", () => {
  const row = (n: string, o: object = {}) => ({ id: n, name: `${n}.pdf`, url: `https://files.example/${n}.pdf`, state: "completed" as const, startedAt: now, endedAt: now, ...o });
  it("shows the files got in the project, never a private tab's, and Clear takes only those that show", async () => {
    store.set("browser.projectTrail.pj_a", { v: 1, used: 1, rows: [["files.example/map.pdf", now, 1]] });
    live.downloads.value = [row("map"), row("bill"), row("tax"), row("menu", { pageUrl: "https://food.example/" }), row("hidden", { pageUrl: "https://food.example/", private: true })];
    store.set(KV.downloads, live.downloads.value.filter((d) => !d.private));
    await project(["https://food.example/"]);
    await show(<DownloadsPopover x={0} y={0} onClose={() => {}} />);
    expect(button("Clear")).toBeTruthy();
    await press("In Lisbon");
    expect([titles(), count()]).toEqual([["map.pdf", "menu.pdf"], "2 downloads"]);
    await type(".dl-search", "map");
    await press("Clear these: 1 from Lisbon");
    expect(text()).toContain("Removed “map.pdf” from the list.");
    expect(live.downloads.value.map((d) => d.id)).toEqual(["bill", "tax", "menu", "hidden"]);
    expect(text()).toContain("Only what is in Lisbon was looked through.");
    await press("Undo");
    expect(titles()).toEqual(["map.pdf"]);
    await leave();
    expect(button("Clear")).toBeTruthy();
  });
  it("offers to move the project's files that show, and the row then says where it is", async () => {
    const sent: { ids?: string[] }[] = [];
    vi.stubGlobal("parent", { postMessage: (m: { type: string }) => { if (m.type === "project.downloads") sent.push(m as never); } });
    const mine = { mine: true, path: "/home/v/Downloads/x.pdf", pageUrl: "https://food.example/" };
    live.downloads.value = [row("map", mine), row("menu", mine), row("agents", { ...mine, mine: undefined }), row("there", { ...mine, filed: "pj_a" }), row("tax", { ...mine, pageUrl: undefined })];
    store.set(KV.downloads, live.downloads.value);
    const offers = () => buttons().map((b) => b.textContent?.trim()).filter((t) => t?.startsWith("Move"));
    await project(["https://food.example/"], "Lisbon", "pj_a", "ask");
    await show(<DownloadsPopover x={0} y={0} onClose={() => {}} />);
    expect(offers()).toEqual([]); // Everything shows: which project a file is for is not plain.
    await press("In Lisbon");
    expect(offers()).toEqual(["Move 2 files to Lisbon"]);
    expect(text()).toContain("In Lisbon");
    await type(".dl-search", "map");
    expect(offers()).toEqual(["Move 1 file to Lisbon"]);
    await type(".dl-search", "");
    await press("More for menu.pdf");
    expect(offers()).toEqual(["Move 2 files to Lisbon", "Move to Lisbon"]);
    await press("Move 2 files to Lisbon");
    expect(sent.map((m) => m.ids)).toEqual([["map", "menu"]]);
    expect(button("Moving…").disabled).toBe(true);
    await act(async () => { live.moveDownloads(["map", "menu"].map((id) => ({ id, path: `/w/Lisbon/${id}.pdf`, name: `${id}.pdf`, filed: "pj_a" }))); await wait(); });
    expect(offers()).toEqual([]);
    expect([...document.body.querySelectorAll(".dl-row")].find((r) => r.getAttribute("aria-label") === "map.pdf")?.textContent).toContain("· In Lisbon");
    // A project that can take none offers nothing.
    live.downloads.value = [row("map", mine)];
    await project(["https://food.example/"]);
    expect(offers()).toEqual([]);
    vi.unstubAllGlobals();
  });
});
