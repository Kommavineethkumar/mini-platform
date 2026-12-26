// Find pages by what they said (Labs) on screen: History's search, what Site information says, and Mini's copy of a page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { PageWordsState, WordHit } from "../pageWords";

vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: {}, audience: {}, call: vi.fn(), on: () => () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({ entries: [] })),
  },
}));
const hit = (n: number, p: Partial<WordHit> = {}): WordHit => ({
  k: String(n), url: `https://news.example/${n}`, title: `Story ${n}`, seen: new Date(2026, 10, 3, 9, 41).getTime(), text: "The heron stands in the river <b>at dawn</b>.", marks: [[4, 9], [24, 29]], quote: "q", at: 0, here: 2, near: 2, ...p,
});
const F = vi.hoisted(() => ({ find: vi.fn(), forget: vi.fn(async () => {}), space: vi.fn(), page: vi.fn(), never: vi.fn(async () => {}), again: vi.fn(async () => {}), one: vi.fn(async () => {}), copy: vi.fn(async () => true) }));
const round = signal(0);
vi.mock("../pageWords", () => ({
  findWords: F.find, forgetWords: F.forget, spaceUsed: F.space, warmUp: () => {}, letGo: () => {}, wordsRound: round, showCopy: F.copy,
  wordsOfPage: F.page, neverKeepWords: F.never, keepWordsAgain: F.again, forgetThisPage: F.one,
}));
const S = await import("../state");
const L = await import("../pageWordsLab");
const P = await import("./Pages");
await import("./PageWords");
const { PageWordsSection } = await import("./PageWordsSection");
const { PageWordsCopy } = await import("./PageWordsCopy");

let root: HTMLElement;
const open = vi.fn(), openWords = vi.fn();
const settle = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const show = async (viewer?: { private: boolean; agent: boolean }) => { await act(async () => { render(<P.HistoryPage onOpen={open} onOpenWords={openWords} viewer={viewer} />, root); }); await settle(); await settle(); };
const input = () => { const i = root.querySelector<HTMLInputElement>(".hist-search input"); if (!i) throw new Error("no search"); return i; };
const search = async (text: string) => { await act(async () => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(120); await settle(); };
const button = (name: string, where: ParentNode = document) => { const b = [...where.querySelectorAll("button")].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`no ${name}`); return b; };
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await settle(); };
const key = (el: Element, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const said = () => [...root.querySelectorAll<HTMLElement>(".pw-row .lnk")];

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  S.settings.value = { ...S.settings.value, labsPageWords: true };
  S.history.value = Array.from({ length: 20 }, (_, i) => ({ url: `https://site${i}.example/`, title: `Page ${i}`, visitedAt: Date.now() - i * 1000, by: "you" as const }));
  F.find.mockReset().mockResolvedValue({ hits: [hit(1), hit(2)], more: false });
  F.space.mockResolvedValue({ pages: 128, bytes: 1_200_000 });
  for (const f of [F.forget, F.copy, open, openWords]) f.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); S.history.value = []; S.settings.value = { ...S.settings.value, labsPageWords: false }; L.keptCopy.value = null; });

describe("History", () => {
  it("shows the visits first, then the pages that said it, with the words marked and page text as text", async () => {
    await show(); await search("page");
    expect(root.querySelectorAll(".hist-row:not(.pw-row)")).toHaveLength(8);
    expect(root.querySelector("section.pw")?.getAttribute("aria-label")).toBe("Pages that said this");
    expect(said().map((l) => l.querySelector(".ti")?.textContent)).toEqual(["Story 1", "Story 2"]);
    expect([...(said()[0]?.querySelectorAll("mark") ?? [])].map((m) => m.textContent)).toEqual(["heron", "river"]);
    expect(said()[0]?.querySelector("b")).toBeNull();
    expect(said()[0]?.textContent).toContain("<b>at dawn</b>");
    await press(said()[1] as HTMLElement);
    expect(openWords).toHaveBeenCalledWith(expect.objectContaining({ k: "2" }), "page");
  });
  it("a phrase that no title holds: the pages alone, no word of an empty list, and Enter opens the first", async () => {
    await show(); await search("heron river");
    expect(root.textContent).not.toContain("No matching pages");
    expect(root.querySelectorAll(".hist-row")).toHaveLength(2);
    await key(input(), "Enter");
    expect(openWords).toHaveBeenCalledWith(expect.objectContaining({ k: "1" }), "heron river");
    await key(input(), "ArrowDown");
    expect(document.activeElement).toBe(said()[0]);
    await key(said()[0] as HTMLElement, "ArrowDown");
    expect(document.activeElement).toBe(said()[1]);
  });
  it("says so when neither holds it, and when the words can't be read", async () => {
    F.find.mockResolvedValue({ hits: [], more: false });
    await show(); await search("zebra");
    expect(root.textContent).toContain("No matching pages");
    F.find.mockRejectedValue(new Error("x")); await search("zebras");
    expect(root.querySelector("[role=alert]")?.textContent).toContain("couldn’t look through the pages");
  });
  it("says that it is looking when the first answer takes a while", async () => {
    let answer = (_: unknown) => {};
    F.find.mockReturnValue(new Promise((r) => { answer = r; }));
    await show(); await search("zebra");
    expect(root.textContent).not.toMatch(/No matching pages|Looking inside/);
    await settle(600);
    expect(root.querySelector(".pw-note")?.textContent).toBe("Looking inside the pages you read…");
    await act(async () => { answer({ hits: [hit(1)], more: false }); }); await settle();
    expect(root.querySelector(".pw-note")).toBeNull();
    expect(said()).toHaveLength(1);
  });
  it("brings in more on a press, and the keyboard goes on at the first of them", async () => {
    F.find.mockImplementation(async (_q: string, most: number) => ({ hits: Array.from({ length: Math.min(most, 12) }, (_, i) => hit(i)), more: most < 12 }));
    await show(); await search("heron");
    expect(said()).toHaveLength(5);
    button("Show more pages").focus();
    await press(button("Show more pages")); await settle(20);
    expect(said()).toHaveLength(12);
    expect(document.activeElement).toBe(said()[5]);
  });
  it("a row's menu shows Mini's copy or forgets the page", async () => {
    await show(); await search("heron");
    const more = () => { const b = root.querySelector<HTMLButtonElement>('.pw-row button[aria-label="More for Story 1"]'); if (!b) throw new Error("no menu"); return b; };
    await press(more());
    const row = (name: string) => { const b = [...document.querySelectorAll<HTMLElement>("[role=menuitem], .mi, button")].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(name); return b; };
    await press(row("Show Mini’s copy"));
    expect(F.copy).toHaveBeenCalledWith(expect.objectContaining({ k: "1" }), "heron");
    await press(more()); await press(row("Forget this page’s words"));
    expect(F.forget).toHaveBeenCalledWith({ pages: [expect.objectContaining({ url: "https://news.example/1" })] });
  });
  it("says how much is kept, and forgets it all after asking", async () => {
    await show();
    expect(root.querySelector(".pw-kept")?.textContent).toContain("inside 128 pages you read. They take 1.");
    await press(button("Forget all…"));
    expect(F.forget).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Cancel");
    await press(button("Forget"));
    expect(F.forget).toHaveBeenCalledWith();
    expect(root.querySelector(".pw-kept")?.textContent).toContain("Mini forgot the words");
  });
  it.each([["a private tab", { private: true, agent: false }], ["an Agent's tab", { private: false, agent: true }]])("shows nothing of it in %s", async (_n, viewer) => {
    await show(viewer); await search("page");
    expect(root.querySelector(".pw, .pw-kept")).toBeNull();
    expect(F.find).not.toHaveBeenCalled();
    expect(root.querySelectorAll(".hist-row")).toHaveLength(20);
  });
  it("is History as it was with the switch off", async () => {
    S.settings.value = { ...S.settings.value, labsPageWords: false };
    await show(); await search("page");
    expect(input().placeholder).toBe("Search history");
    expect(root.querySelector(".pw, .pw-kept")).toBeNull();
    expect(root.querySelectorAll(".hist-row")).toHaveLength(20);
  });
});

describe("Site information", () => {
  const tab = { id: "t1", url: "https://news.example/1", private: false, agent: false };
  const draw = async (s: PageWordsState, t = tab) => { F.page.mockResolvedValue(s); await act(async () => { render(null, root); render(<PageWordsSection tab={t} />, root); }); await settle(); };
  const names = () => [...root.querySelectorAll("button")].map((b) => b.textContent);
  it("says what is kept, with the two ways to say no", async () => {
    await draw({ state: "kept", seen: Date.now() });
    expect(root.textContent).toContain("Mini keeps this page’s words on this device");
    expect(names()).toEqual(["Forget this page", "Never keep words from this site"]);
    await press(button("Forget this page")); expect(F.one).toHaveBeenCalledWith(tab);
    await press(button("Never keep words from this site")); expect(F.never).toHaveBeenCalledWith(tab);
  });
  it("says why nothing is kept, and offers the way back where the person can take it", async () => {
    await draw({ state: "left", why: "box", site: "news.example" });
    expect(root.textContent).toContain("asks for a password");
    expect(names()).toEqual([]);
    for (const why of ["mine", "signed-in"] as const) {
      await draw({ state: "left", why, site: "news.example" });
      expect(names()).toEqual(["Keep words from this site"]);
    }
    await press(button("Keep words from this site")); expect(F.again).toHaveBeenCalledWith(tab);
    await draw({ state: "soon" }); expect(names()).toEqual(["Never keep words from this site"]);
  });
  it("says it when a change did not go through, and is not there on a private or an Agent's tab, or with the switch off", async () => {
    F.one.mockRejectedValueOnce(new Error("x"));
    await draw({ state: "kept", seen: 1 }); await press(button("Forget this page"));
    expect(root.querySelector("[role=alert]")?.textContent).toContain("Try again");
    for (const t of [{ ...tab, private: true }, { ...tab, agent: true }]) { await draw({ state: "kept", seen: 1 }, t); expect(root.textContent).toBe(""); }
    S.settings.value = { ...S.settings.value, labsPageWords: false };
    await draw({ state: "kept", seen: 1 }); expect(root.textContent).toBe("");
  });
});

describe("Mini's copy", () => {
  it("says it is a copy, from which day and why, marks the words and draws page text as text", async () => {
    L.keptCopy.value = { url: "https://news.example/1", title: "Birds", seen: new Date(2026, 10, 3, 9).getTime(), text: "First.\n\nThe heron <img src=x> stands here.\n\nLast.", query: "heron", why: "missing" };
    await act(async () => { render(<PageWordsCopy />, root); }); await settle();
    const d = document.querySelector("[role=dialog]");
    expect(d?.textContent).toContain("Those words are not on the page now. This is Mini’s copy of what news.example said on");
    expect(d?.textContent).toMatch(/2026/);
    expect(d?.querySelector("p.here mark")?.textContent).toBe("heron");
    expect(d?.querySelector("img")).toBeNull();
    await press(button("Done"));
    expect(L.keptCopy.value).toBeNull();
  });
});
