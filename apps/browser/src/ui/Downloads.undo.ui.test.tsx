// @vitest-environment happy-dom
// Remove and Clear in the Downloads list can be taken back: the rows return to their places, and the saved list with them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, KV, type Settings } from "../core/types";
import type { Download } from "../core/downloads";

const saved = new Map<string, unknown>();
vi.mock("../state", () => ({ settings: signal<Settings>({ ...DEFAULT_SETTINGS }), tabs: signal({ tabs: [] }) }));
vi.mock("../pages", () => ({ pages: signal({}), webviewIdOf: () => undefined, control: vi.fn() }));
vi.mock("../webview", () => ({ wv: { answerPermission: vi.fn(async () => ({})), navigate: vi.fn() } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, copyAndToast: vi.fn() }));
vi.mock("../landing", () => ({ downloadsLandOn: signal(false), openShelf: vi.fn() }));
vi.mock("../lookAgainPageSignIn", () => ({ pageLeftBy: vi.fn() }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async (k: string) => saved.get(k), set: async (k: string, v: unknown) => { saved.set(k, structuredClone(v)); }, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const live = await import("../live");
const { DownloadsPopover } = await import("./Downloads");
const { copyAndToast } = await import("../tabActions");

const row = (name: string, i: number, state: Download["state"] = "completed"): Download => ({ id: `r${i}`, name, url: `https://files.example/${name}`, state, startedAt: 9000 - i, endedAt: 9500 - i });
const names = () => [...document.body.querySelectorAll(".dl-name")].map((n) => n.textContent);
const savedNames = () => (saved.get(KV.downloads) as Download[]).map((d) => d.name);
const said = () => document.body.querySelector('.dl-undo[role="status"] .dl-undo-t')?.textContent;
const button = (label: string) => {
  const b = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((el) => el.getAttribute("aria-label") === label || el.textContent?.trim() === label);
  if (!b) throw new Error(`no ${label}`);
  return b;
};
const press = (el: HTMLElement) => act(async () => { el.focus(); el.click(); await new Promise((done) => setTimeout(done, 10)); });

let root: HTMLElement;
beforeEach(() => { saved.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, root); document.body.innerHTML = ""; live.downloads.value = []; });
const open = async (rows: Download[]) => {
  live.downloads.value = rows;
  saved.set(KV.downloads, rows);
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
};

it("puts one removed download back in its place", async () => {
  await open([row("a.pdf", 1), row("b.png", 2), row("c.zip", 3)]);
  await press(button("Remove b.png from the list"));
  expect(names()).toEqual(["a.pdf", "c.zip"]);
  expect(said()).toBe("Removed “b.png” from the list.");
  await press(button("Undo"));
  expect(names()).toEqual(["a.pdf", "b.png", "c.zip"]);
  await vi.waitFor(() => expect(savedNames()).toEqual(["a.pdf", "b.png", "c.zip"]));
  expect(said()).toBeUndefined();
  expect(document.activeElement?.textContent).toBe("Downloads");
});

it("puts a cleared list back under what has arrived since, and keeps a running download's newer state", async () => {
  await open([row("run.iso", 1, "started"), row("a.pdf", 2), row("b.png", 3)]);
  await press(button("Clear"));
  expect(names()).toEqual(["run.iso"]);
  expect(said()).toBe("Cleared 2 downloads from the list.");
  await act(() => { live.downloads.value = [row("new.txt", 0), ...live.downloads.value.map((d) => ({ ...d, state: "completed" as const }))]; });
  await press(button("Undo"));
  expect(names()).toEqual(["new.txt", "run.iso", "a.pdf", "b.png"]);
  expect(live.downloads.value[1]?.state).toBe("completed");
});

it("never saves a private tab's download when it is put back", async () => {
  await open([{ ...row("secret.pdf", 1), private: true }, row("a.pdf", 2)]);
  await press(button("Clear"));
  await press(button("Undo"));
  expect(names()).toEqual(["secret.pdf", "a.pdf"]);
  await vi.waitFor(() => expect(savedNames()).toEqual(["a.pdf"]));
});

it("copies from a row's menu where a file came from, and gives the keyboard back to the row", async () => {
  await open([row("a.pdf", 1), { ...row("b.png", 2, "failed"), url: "blob:https://made.example/1", pageUrl: "https://made.example/page" }, { ...row("c.zip", 3), url: "data:text/plain,hi" }]);
  const items = () => [...document.body.querySelectorAll<HTMLElement>(".dl-more button")];
  await press(button("More for a.pdf"));
  expect(items().map((i) => i.textContent)).toEqual(["Copy address it came from"]);
  await press(items()[0] as HTMLElement);
  expect(vi.mocked(copyAndToast).mock.lastCall?.slice(0, 2)).toEqual(["https://files.example/a.pdf", "Address copied"]);
  expect(items()).toEqual([]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More for a.pdf");
  // A file the page made itself has no address of its own: the page it was on is copied.
  await press(button("More for b.png"));
  await press(items()[0] as HTMLElement);
  expect(vi.mocked(copyAndToast).mock.lastCall?.[0]).toBe("https://made.example/page");
  // With nothing to copy there is no menu.
  expect(() => button("More for c.zip")).toThrow();
});
