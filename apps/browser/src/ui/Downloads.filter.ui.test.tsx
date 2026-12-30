// @vitest-environment happy-dom
// The Downloads list's pill search ("/" focuses it) and kind chips with counts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { Download } from "../core/downloads";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const kvSet = vi.fn(async (..._a: unknown[]) => {});
const tabsState = signal<{ tabs: { id: string; url: string; private: boolean; agent: boolean }[] }>({ tabs: [] });
const pagesState = signal<Record<string, { wvId?: string; loading: boolean; loadStart?: number; loadCompletion?: number }>>({});
const navigate = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ navigated: true }));
const control = vi.fn(async (..._a: unknown[]) => {});
const pageLeftBy = vi.fn((..._a: unknown[]) => {});

vi.mock("../state", () => ({ settings, tabs: tabsState }));
vi.mock("../pages", () => ({ pages: pagesState, webviewIdOf: (id: string) => pagesState.value[id]?.wvId, control }));
vi.mock("../webview", () => ({ wv: { answerPermission: vi.fn(async () => ({})), navigate } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, copyAndToast: vi.fn() }));
vi.mock("../landing", () => ({ downloadsLandOn: signal(false), openShelf: vi.fn() }));
vi.mock("../lookAgainPageSignIn", () => ({ pageLeftBy }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: kvSet, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const live = await import("../live");
const { DownloadsPopover } = await import("./Downloads");
const { ListFilterField } = await import("./ListFilterField");

const row = (name: string, i: number): Download => ({ id: `r${i}`, name, url: `https://files.example/${name}`, state: "completed", startedAt: 1000 + i, endedAt: 2000 + i });
let root: HTMLElement;
const mount = () => act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
const names = () => [...document.body.querySelectorAll(".dl-name")].map((n) => n.textContent);
const chip = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>(".dl-chip")].find((b) => b.textContent?.startsWith(label));

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); settings.value = { ...DEFAULT_SETTINGS }; });
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; live.downloads.value = []; });

it("a long file name keeps its ending in sight, whole for a screen reader and on hover", async () => {
  const long = "a very long file name that goes on and on for the annual report 2026 final 2.docx";
  live.downloads.value = [row(long, 1), row("short name.pdf", 2)];
  await mount();
  expect(names()).toEqual(expect.arrayContaining([long, "short name.pdf"]));
  const el = document.body.querySelector<HTMLElement>(".dl-name-long");
  expect(el?.title).toBe(long);
  expect(el?.lastElementChild?.textContent).toBe("6 final 2.docx");
  expect(document.body.querySelectorAll(".dl-name-long")).toHaveLength(1);
});

describe("searching and filtering downloads", () => {
  it("stays out of the way for a short list", async () => {
    live.downloads.value = [row("a.pdf", 1), row("b.png", 2)];
    await mount();
    expect(document.body.querySelector(".dl-search")).toBeNull();
  });

  it("filters by kind with counts, searches, and says when nothing matches", async () => {
    live.downloads.value = [row("a.pdf", 1), row("b.png", 2), row("c.png", 3), row("d.zip", 4)];
    await mount();
    expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
    expect(chip("Images")?.textContent).toBe("Images2");
    expect(chip("Media")).toBeUndefined();
    await act(async () => { chip("Images")?.click(); });
    expect(names()).toEqual(["b.png", "c.png"]);
    expect(chip("Images")?.getAttribute("aria-pressed")).toBe("true");
    const search = document.body.querySelector<HTMLInputElement>(".dl-search");
    if (!search) throw new Error("missing search");
    await act(async () => { search.value = "zzz"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(names()).toEqual([]);
    expect(document.body.textContent).toContain("No images match “zzz”");
    const showAll = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Show all downloads");
    await act(async () => { showAll?.click(); });
    expect(names()).toHaveLength(4);
  });

  it.each(["kind", "search"])("retires a download's More menu when the %s filter hides its row", async (how) => {
    live.downloads.value = [row("a.pdf", 1), row("b.png", 2), row("c.png", 3), row("d.zip", 4)];
    await mount();
    const more = () => document.body.querySelector<HTMLButtonElement>('button[aria-label="More for a.pdf"]');
    const shown = () => document.body.querySelector(".dl-more");
    const search = document.body.querySelector<HTMLInputElement>(".dl-search");
    if (!search) throw new Error("missing search");
    await act(() => more()?.click());
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
    expect(shown()?.textContent).toContain("Copy address it came from");
    if (how === "kind") {
      const images = chip("Images");
      if (!images) throw new Error("missing Images filter");
      await act(() => { images.focus(); images.click(); });
    } else {
      await act(() => { search.focus(); search.value = "b.png"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    }
    expect(more()).toBeNull();
    expect(shown()).toBeNull();
    if (how === "kind") {
      const all = chip("All");
      if (!all) throw new Error("missing All filter");
      await act(() => { all.focus(); all.click(); });
      expect(document.activeElement).toBe(all);
    } else {
      await act(() => { search.value = ""; search.dispatchEvent(new Event("input", { bubbles: true })); });
      expect(document.activeElement).toBe(search);
    }
    expect(more()).not.toBeNull();
    expect(shown()).toBeNull();
    expect(more()?.getAttribute("aria-expanded")).not.toBe("true");
    await act(() => more()?.click());
    expect(shown()?.textContent).toContain("Copy address it came from");
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
  });

  it("can return to all matching files without clearing the search", async () => {
    live.downloads.value = [row("trip.pdf", 1), row("trip.eml", 2), row("photo.png", 3), row("bundle.zip", 4)];
    await mount();
    await act(() => chip("Documents")?.click());
    const search = document.body.querySelector<HTMLInputElement>(".dl-search");
    if (!search) throw new Error("missing search");
    await act(() => { search.value = "trip"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(names()).toEqual(["trip.pdf"]);
    expect(chip("Documents")?.getAttribute("aria-pressed")).toBe("true");
    expect(chip("All")?.textContent).toBe("All2");
    await act(() => chip("All")?.click());
    expect(search.value).toBe("trip");
    expect(names()).toEqual(["trip.pdf", "trip.eml"]);
    expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("hides redundant kind chips but offers a kind if it excludes an unclassified file", async () => {
    const documents = ["a.pdf", "b.pdf", "c.pdf", "d.pdf"].map(row);
    live.downloads.value = documents;
    await mount();
    expect(chip("All")).toBeUndefined();
    await act(() => { live.downloads.value = [...documents, row("mail.eml", 10)]; });
    expect(chip("Documents")?.textContent).toBe("Documents4");
    await act(() => chip("Documents")?.click());
    expect(names()).toEqual(documents.map(d => d.name));
  });

  it("a list's search says its count from a line that is there before the first letter", async () => {
    const field = (value: string, count?: string) => act(() => render(<ListFilterField value={value} onInput={() => {}} label="Search Read later" placeholder="Search" count={count} />, root));
    await field("");
    const said = root.querySelector('[aria-live="polite"]');
    expect(said?.textContent).toBe("");
    await field("rust", "2 found");
    expect(root.querySelector('[aria-live="polite"]')).toBe(said);
    expect(said?.textContent).toBe("2 found");
  });

  it.each([2, 4])("keeps / in foreground Downloads over a page filter with %s rows", async (n) => {
    live.downloads.value = Array.from({ length: n }, (_, i) => row(`fixture-${i}.pdf`, i));
    const close = vi.fn();
    const layer = (open: boolean) => render(<>
      <ListFilterField value="" onInput={() => {}} label="Search the page behind Downloads" placeholder="Search the page" />
      {open && <DownloadsPopover x={0} y={0} onClose={close} />}
    </>, root);
    const slash = (from: HTMLElement) => from.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
    await act(() => layer(false));
    const pageSearch = root.querySelector<HTMLInputElement>('input[aria-label="Search the page behind Downloads"]');
    await act(() => { document.body.focus(); slash(document.body); });
    expect(document.activeElement).toBe(pageSearch);
    await act(() => layer(true));
    const panel = document.querySelector('[role="menu"][aria-label="Downloads"]');
    const clear = [...(panel?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(b => b.textContent === "Clear");
    if (!clear) throw new Error("missing focused Downloads action");
    clear.focus();
    await act(() => { slash(clear); });
    expect(close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(n < 4 ? clear : panel?.querySelector(".dl-search"));
    await act(() => layer(false));
    await act(() => { document.body.focus(); slash(document.body); });
    expect(document.activeElement).toBe(pageSearch);
  });

  it("leaves slash with an inline modal, including when its search owns the shortcut", async () => {
    const layer = (search: boolean) => render(<>
      <ListFilterField value="" onInput={() => {}} label="Behind" placeholder="Search" />
      <div aria-modal="true" role="dialog">
        <button type="button">Modal action</button>
        {search && <ListFilterField value="" onInput={() => {}} label="Inside" placeholder="Search" />}
      </div>
    </>, root);
    // First no foreground search: the hidden shortcut must not steal focus regardless of effect registration order.
    await act(() => layer(false));
    const button = root.querySelector("button");
    if (!button) throw new Error("missing modal action");
    button.focus();
    const blocked = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    await act(() => { button.dispatchEvent(blocked); });
    expect(blocked.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(button);
    await act(() => layer(true));
    const inside = root.querySelector('input[aria-label="Inside"]');
    button.focus();
    await act(() => { button.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(inside);
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])("does not consume slash during composition (%o)", async (ime) => {
    await act(() => render(<ListFilterField value="" onInput={() => {}} label="Search" placeholder="Search" />, root));
    const e = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true, ...ime });
    if ("keyCode" in ime) Object.defineProperty(e, "keyCode", { value: ime.keyCode });
    await act(() => { document.body.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(false);
    expect(document.activeElement).not.toBe(root.querySelector("input"));
  });

  it("focuses the search on the / key", async () => {
    live.downloads.value = [row("a.pdf", 1), row("b.png", 2), row("c.png", 3), row("d.zip", 4)];
    await mount();
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true })); });
    expect(document.activeElement).toBe(document.body.querySelector(".dl-search"));
  });
});

describe("days and sizes in the Downloads list", () => {
  it("heads each day once the list spans more than one, and shows a finished file's size", async () => {
    const now = Date.now();
    live.downloads.value = [
      { ...row("a.pdf", 1), startedAt: now - 1000, endedAt: now, totalBytes: 2_400_000 },
      { ...row("b.png", 2), startedAt: now - 86_400_000 * 3, endedAt: now - 86_400_000 * 3 },
    ];
    await mount();
    const heads = [...document.body.querySelectorAll(".dl-day")].map((n) => n.textContent);
    expect(heads).toHaveLength(2);
    expect(heads[0]).toBe("Today");
    expect(document.body.querySelector(".dl-sub")?.textContent).toContain("2.4 MB");
    const rows = [...document.body.querySelectorAll(".dl-row")];
    expect(rows[0]?.querySelector(".mini-badge")?.textContent).toBe("New");
    expect(rows[1]?.querySelector(".mini-badge")).toBeNull();
  });

  it("leaves headings out when everything is from one day", async () => {
    live.downloads.value = [row("a.pdf", 1), row("b.png", 2)].map((d) => ({ ...d, startedAt: Date.now(), endedAt: Date.now() }));
    await mount();
    expect(document.body.querySelector(".dl-day")).toBeNull();
  });
});
