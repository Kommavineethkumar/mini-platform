// @vitest-environment happy-dom
// "Kept about this": the panel beside another app. The lookup and the save are stand-ins; the rules that build what
// they are given (the subject from view params, the jotted note's input) are the real ones.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { AboutSection, AboutSubject } from "../src/about/match";

const README = "https://github.com/mini/mini/blob/main/README.md";
const row = (id: string, title: string, kind: string, snippet: string, updatedAt = Date.now() - 3_600_000) => ({ id, title, kind, pinned: false, createdAt: 1, updatedAt, snippet });
const PAGE_SECTIONS = [
  { id: "clips", title: "Clips from this page", total: 2, notes: [row("n_1", "Mini README", "clip", "Mini is a small platform."), row("n_2", "Install steps", "bookmark", "")] },
  { id: "cites", title: "Notes that cite it", total: 1, notes: [row("n_3", "Reading list", "note", "first the README, then lunch")] },
  { id: "site", title: "From this site", total: 9, notes: [row("n_4", "Issue 4", "clip", "an issue")] },
] as AboutSection[];

/** Notes' own sections, with no other app answering `kept.items` (test/kept.ui.test.tsx has those). */
const only = (sections: unknown[]) => async (_s: unknown, onKept?: (groups: unknown[], settled: boolean) => void) => { onKept?.([], true); return sections; };
const sources = vi.hoisted(() => ({
  lookupAbout: vi.fn(async (_s: unknown, _onKept?: (groups: unknown[], settled: boolean) => void) => [] as unknown[]),
  createJot: vi.fn(async (_input: Record<string, unknown>, _ws?: string) => ({})),
}));
const sdk = vi.hoisted(() => ({
  listeners: new Map<string, (a: unknown) => void>(), params: {} as unknown,
  ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
}));
vi.mock("../src/about/sources", () => sources);
vi.mock("../src/api", () => ({ api: {}, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { id: "about", slot: "sidebar-panel", get params() { return sdk.params; } },
    on: (name: string, cb: (a: unknown) => void) => { sdk.listeners.set(name, cb); return () => {}; },
    ui: sdk.ui,
  },
}));
import { AboutPanel } from "../src/about/AboutPanel";

const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear();
  sdk.params = { url: README, title: "Mini README" };
  sources.lookupAbout.mockImplementation(only(PAGE_SECTIONS));
  sources.createJot.mockResolvedValue({});
});
afterEach(() => { render(null, host); vi.useRealTimers(); });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<AboutPanel />, host); }); await tick(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("Expected a value"); return v; };
const field = () => must(host.querySelector<HTMLTextAreaElement>(".about-foot textarea"));
/** The listener the panel registered for one of Mini's events. */
const said = (name: string) => must(sdk.listeners.get(name));
const type = async (text: string) => {
  const area = field();
  await act(async () => { area.value = text; area.dispatchEvent(new Event("input", { bubbles: true })); });
};
const text = (sel: string) => [...host.querySelectorAll(sel)].map((el) => el.textContent?.replace(/\s+/g, " ").trim());
const subjectAsked = () => must(sources.lookupAbout.mock.calls.at(-1))[0] as AboutSubject;
const saveButton = () => must(host.querySelector<HTMLButtonElement>('.about-foot button[type="submit"]'));

describe("the panel for a web page", () => {
  it("names the page and its site, and lists each section that holds something with its count", async () => {
    await mount();
    expect(text(".about-head h2")).toEqual(["Kept about this"]);
    expect(text(".about-card .t")).toEqual(["Mini README"]);
    expect(text(".about-card .d")).toEqual(["github.com"]);
    expect(text(".about-sec h3")).toEqual(["Clips from this page 2", "Notes that cite it 1", "From this site 9"]);
    // Each section is a region named by its label.
    for (const sec of host.querySelectorAll(".about-sec")) expect(host.querySelector(`#${sec.getAttribute("aria-labelledby")}`)).toBeTruthy();
    expect(text(".about-more")).toEqual(["and 8 more"]);
    expect(subjectAsked()).toMatchObject({ kind: "page", url: README, title: "Mini README" });
    expect(sdk.ui.setTitle).toHaveBeenLastCalledWith("Kept about this", "Mini README");
    expect(host.querySelector(".mini-empty")).toBeNull();
  });

  it("draws the list's own rows: title, kind marker, one muted line", async () => {
    await mount();
    const rows = [...host.querySelectorAll("button.item")];
    expect(rows).toHaveLength(4);
    expect(rows[0]?.querySelector(".title")?.textContent).toBe("Mini README");
    expect(rows[0]?.querySelector(".kind")?.getAttribute("aria-label")).toBe("Clip");
    expect(rows[0]?.querySelector(".sub")?.textContent).toBe("Mini is a small platform.");
    expect(rows[0]?.querySelector(".when")?.textContent).toBe("1 h ago");
    expect(rows[1]?.querySelector(".kind")?.getAttribute("aria-label")).toBe("Bookmark");
    expect(rows[1]?.querySelector(".sub")?.textContent).toBe("No additional text");
    // A plain note has no marker.
    expect(rows[2]?.querySelector(".kind")).toBeNull();
  });

  it("opens a note in the main Notes view when its row is pressed", async () => {
    await mount();
    await click(host.querySelectorAll("button.item")[2]);
    expect(sdk.ui.openView).toHaveBeenCalledWith({ view: "main", params: { noteId: "n_3" } });
  });

  it("moves between rows with the arrow keys, Home and End, across sections", async () => {
    await mount();
    const rows = [...host.querySelectorAll<HTMLElement>("button.item")];
    const press = (key: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    rows[1]?.focus();
    await press("ArrowDown");
    expect(document.activeElement).toBe(rows[2]);
    await press("ArrowUp"); await press("ArrowUp"); await press("ArrowUp");
    expect(document.activeElement).toBe(rows[0]);
    await press("End");
    expect(document.activeElement).toBe(rows[3]);
    await press("ArrowDown");
    expect(document.activeElement).toBe(rows[3]);
    await press("Home");
    expect(document.activeElement).toBe(rows[0]);
  });

  it("says what would show here when nothing is kept yet, and still offers the field", async () => {
    sources.lookupAbout.mockImplementation(only([]));
    await mount();
    expect(text(".mini-empty .et")).toEqual(["No items were returned for this page"]);
    expect(text(".mini-empty .es")).toEqual(["Clips you save from this page, notes that cite it and other things kept from this site show here."]);
    expect(host.querySelector(".about-sec")).toBeNull();
    expect(host.querySelector(".about-foot textarea")).toBeTruthy();
  });

  it("says what went wrong in the host's words and tries again on a press", async () => {
    sources.lookupAbout.mockRejectedValueOnce(new Error("Notes could not be read: storage did not list its keys."));
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Notes could not be read: storage did not list its keys.");
    expect(host.querySelector(".mini-empty")).toBeNull();
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Try again"));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelectorAll("button.item")).toHaveLength(4);
  });
});

describe("jotting a note", () => {
  it("has a labelled field and a Save that waits for words", async () => {
    await mount();
    const area = field();
    expect(host.querySelector(`label[for="${area.id}"]`)?.textContent).toBe("Jot a note about this");
    expect(saveButton().textContent).toBe("Save");
    expect(saveButton().disabled).toBe(true);
    await type("   ");
    expect(saveButton().disabled).toBe(true);
    await type("Check the install steps");
    expect(saveButton().disabled).toBe(false);
  });

  it("saves a plain note that carries the page, says so, clears the field and lists again", async () => {
    await mount();
    await type("  Check the install steps ");
    sources.lookupAbout.mockClear();
    await click(saveButton());
    expect(sources.createJot).toHaveBeenCalledTimes(1);
    expect(sources.createJot).toHaveBeenCalledWith({ text: "Check the install steps", kind: "note", url: README, sourceTitle: "Mini README" }, "local:ws_1");
    expect(host.querySelector('.about-foot [role="status"]')?.textContent).toBe("Saved with a link back to this page.");
    expect(host.querySelector<HTMLTextAreaElement>(".about-foot textarea")?.value).toBe("");
    expect(sources.lookupAbout).toHaveBeenCalledTimes(1);
    // The next words clear what was said.
    await type("Another");
    expect(host.querySelector('.about-foot [role="status"]')?.textContent).toBe("");
  });

  it("saves with Ctrl+Enter or ⌘+Enter from the field, and not with Enter alone", async () => {
    await mount();
    await type("From the keyboard");
    const area = field();
    await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(sources.createJot).not.toHaveBeenCalled();
    await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); });
    await tick();
    expect(sources.createJot).toHaveBeenCalledTimes(1);
  });

  it.each(["shortcut", "button"] as const)("waits for committed jot text before saving by %s", async via => {
    await mount();
    const area = field();
    const chord = (over: KeyboardEventInit = {}) => new KeyboardEvent("keydown", {
      key:"Enter", ctrlKey:true, bubbles:true, cancelable:true, ...over,
    });
    await act(() => { area.dispatchEvent(new Event("compositionstart", {bubbles:true})); });
    await type("とちゅう");
    await act(() => {
      if (via === "shortcut") area.dispatchEvent(chord({isComposing:true}));
      else saveButton().click();
    });
    expect(sources.createJot).not.toHaveBeenCalled();
    await act(() => {
      area.form?.dispatchEvent(new Event("submit", {bubbles:true, cancelable:true}));
      area.dispatchEvent(chord());
    });
    expect(sources.createJot).not.toHaveBeenCalled();
    await act(() => {
      area.value = "途中ではない";
      area.dispatchEvent(new Event("compositionend", {bubbles:true}));
      area.dispatchEvent(chord({repeat:true}));
    });
    expect(field().value).toBe("途中ではない");
    expect(sources.createJot).not.toHaveBeenCalled();
    await click(saveButton());
    expect(sources.createJot).toHaveBeenCalledExactlyOnceWith(
      {text:"途中ではない", kind:"note", url:README, sourceTitle:"Mini README"}, "local:ws_1");
  });

  it("keeps the words and says why when the save fails", async () => {
    sources.createJot.mockRejectedValueOnce(new Error("Workspace changed; return to the original workspace to save."));
    await mount();
    await type("Do not lose me");
    await click(saveButton());
    expect(host.querySelector('.about-foot [role="alert"]')?.textContent).toBe("Workspace changed; return to the original workspace to save.");
    expect(host.querySelector<HTMLTextAreaElement>(".about-foot textarea")?.value).toBe("Do not lose me");
    expect(host.querySelector('.about-foot [role="status"]')?.textContent).toBe("");
  });

  it.each([false, true])("keeps new jot text after a pending save resolves (changed page: %s)", async moved => {
    let release!: () => void;
    const held = new Promise<object>(resolve => { release = () => resolve({}); });
    sources.createJot.mockImplementationOnce(() => held);
    try {
      await mount();
      await type("Earlier note");
      await click(saveButton());
      expect(sources.createJot).toHaveBeenCalledExactlyOnceWith(
        {text:"Earlier note", kind:"note", url:README, sourceTitle:"Mini README"}, "local:ws_1");
      if (moved) {
        await act(() => said("command")({name:"view.params", args:{url:"https://fixture.invalid/next", title:"Next page"}}));
        await tick();
      }
      await type("New words to keep");
      const reads = sources.lookupAbout.mock.calls.length;
      await act(async () => { release(); await held; });
      await tick();
      expect(field().value).toBe("New words to keep");
      expect(sources.createJot).toHaveBeenCalledTimes(1);
      expect(host.querySelector('.about-foot [role="status"]')?.textContent).toBe(
        moved ? "" : "Earlier note saved. Your newer text is still here.");
      expect(sources.lookupAbout.mock.calls.length).toBe(reads + (moved ? 0 : 1));
    } finally { release(); }
  });

  it("does not use a stale Save button in the same turn the subject changes", async () => {
    await mount();
    await type("Words I am still reviewing");
    const stale = saveButton();
    await act(() => {
      said("command")({name:"view.params", args:{url:"https://fixture.invalid/next", title:"Next page"}});
      stale.click();
    });
    expect(sources.createJot).not.toHaveBeenCalled();
    expect(field().value).toBe("Words I am still reviewing");
  });

  it("coalesces the jot shortcut and form submit before repaint", async () => {
    let fail!: (error: Error) => void;
    const pending = new Promise<never>((_, reject) => { fail = reject; });
    void pending.catch(() => {});
    sources.createJot.mockReturnValueOnce(pending);
    try {
      await mount();
      await type("Keep one copy of this jot");
      const input = field();
      await act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", ctrlKey:true, bubbles:true, cancelable:true}));
        must(input.form).dispatchEvent(new Event("submit", {bubbles:true, cancelable:true}));
      });
      expect(sources.createJot).toHaveBeenCalledExactlyOnceWith(
        {text:"Keep one copy of this jot", kind:"note", url:README, sourceTitle:"Mini README"}, "local:ws_1");
    } finally {
      await act(async () => { fail(new Error("Fixture jot save refused")); await pending.catch(() => {}); });
    }
    expect(field().value).toBe("Keep one copy of this jot");
    expect(sources.createJot).toHaveBeenCalledTimes(1);
    await click(saveButton());
    expect(sources.createJot).toHaveBeenCalledTimes(2);
    expect(field().value).toBe("");
  });

  it("does not save twice while a save is under way", async () => {
    let done!: () => void;
    sources.createJot.mockImplementationOnce(() => new Promise((r) => { done = () => r({}); }));
    await mount();
    await type("Once");
    await click(saveButton());
    await click(saveButton());
    host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(sources.createJot).toHaveBeenCalledTimes(1);
    await act(async () => { done(); });
    await tick();
  });
});

describe("what the panel is about", () => {
  it("is an Agent chat only when Mini's shell stamped who opened it", async () => {
    sdk.params = { kinFrom: { id: "c_ring", appId: "dev.mini.agent" }, title: "Ring buffers" };
    sources.lookupAbout.mockImplementation(only([{ id: "made", title: "Notes this chat made", total: 1, notes: [row("n_9", "Ring buffer summary", "note", "Head and tail")] }]));
    await mount();
    expect(text(".about-card .t")).toEqual(["Ring buffers"]);
    expect(text(".about-card .d")).toEqual(["Agent chat"]);
    expect(text(".about-sec h3")).toEqual(["Notes this chat made 1"]);
    expect(subjectAsked()).toEqual({ kind: "chat", chatId: "c_ring", appId: "dev.mini.agent", title: "Ring buffers" });
    await type("Ask about wraparound");
    await click(saveButton());
    expect(sources.createJot).toHaveBeenCalledWith({ text: "Ask about wraparound\n\n> — Source: Ring buffers · via Agent", kind: "note", aboutChat: { id: "c_ring", appId: "dev.mini.agent" } }, "local:ws_1");
    expect(host.querySelector('.about-foot [role="status"]')?.textContent).toBe("Saved with a link back to this chat.");
  });

  it.each([
    ["a bare chat id", { chatId: "c_ring", title: "Ring buffers" }], ["an unstamped kinFrom", { kinFrom: "c_ring" }], ["an address that is not on the web", { url: "javascript:alert(1)", title: "x" }],
    ["a file address", { url: "file:///etc/passwd" }], ["nothing", undefined], ["a list", [README]],
  ])("is nothing for %s: no lookup, no field, and a way forward", async (_why, params) => {
    sdk.params = params;
    await mount();
    expect(sources.lookupAbout).not.toHaveBeenCalled();
    expect(text(".mini-empty .et")).toEqual(["Nothing to look up"]);
    expect(host.querySelector(".about-foot")).toBeNull();
    expect(host.querySelector(".about-card")).toBeNull();
  });

  it("with nothing in front of it, takes a pasted web address to look up, and only a web address", async () => {
    sdk.params = undefined;
    sources.lookupAbout.mockImplementation(only([]));
    await mount();
    const input = must(host.querySelector<HTMLInputElement>(".about-paste input"));
    const submit = must(host.querySelector<HTMLButtonElement>('.about-paste button[type="submit"]'));
    expect(submit.disabled).toBe(true);
    const put = async (v: string) => { await act(async () => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); };
    await put("file:///etc/passwd");
    await click(submit);
    expect(host.textContent).toContain("That is not a web address. Paste a link that starts with https or http.");
    expect(sources.lookupAbout).not.toHaveBeenCalled();
    await put(`  ${README}  `);
    await click(must(host.querySelector<HTMLButtonElement>('.about-paste button[type="submit"]')));
    expect(subjectAsked()).toMatchObject({ kind: "page", url: README });
    expect(host.querySelector(".about-paste")).toBeNull();
    expect(host.querySelector(".about-card")).toBeTruthy();
  });

  it("is a document by its name, with its path and page", async () => {
    sdk.params = { path: "/home/ada/papers/ring.pdf", page: 3 };
    sources.lookupAbout.mockImplementation(only([]));
    await mount();
    expect(text(".about-card .t")).toEqual(["ring.pdf"]);
    expect(text(".about-card .d")).toEqual(["/home/ada/papers/ring.pdf, page 3"]);
    expect(text(".mini-empty .et")).toEqual(["No items were returned for this document"]);
  });

  it("draws markup in a title as text, cut to size", async () => {
    sdk.params = { url: README, title: `<img src=x onerror=alert(1)>${"t".repeat(400)}`, html: "<b>x</b>" };
    await mount();
    expect(host.querySelector(".about-card img")).toBeNull();
    expect(host.querySelector(".about-card .t")?.textContent).toHaveLength(200);
  });

  it("follows the app beside it to another page, dropping the last page's rows at once", async () => {
    await mount();
    expect(host.querySelectorAll("button.item")).toHaveLength(4);
    let answer!: (s: unknown[]) => void;
    sources.lookupAbout.mockImplementationOnce((_s, onKept) => new Promise((r) => { answer = (v) => { onKept?.([], true); r(v); }; }));
    await act(async () => { said("command")({ name: "view.params", args: { url: "https://example.com/post", title: "A post" } }); });
    await tick();
    expect(text(".about-card .t")).toEqual(["A post"]);
    expect(host.querySelectorAll("button.item")).toHaveLength(0);
    expect(host.querySelector(".mini-empty")).toBeNull();
    await act(async () => { answer([]); });
    await tick();
    expect(text(".mini-empty .et")).toEqual(["No items were returned for this page"]);
    // Params that name nothing leave the panel on what it shows.
    await act(async () => { said("command")({ name: "view.params", args: { url: "nope" } }); });
    expect(text(".about-card .t")).toEqual(["A post"]);
  });

  it("drops an answer that comes back after a newer one was asked for", async () => {
    let slow!: (s: unknown[]) => void;
    sources.lookupAbout.mockImplementationOnce(() => new Promise((r) => { slow = r; }));
    await mount();
    sources.lookupAbout.mockImplementationOnce(only([]));
    await act(async () => { said("command")({ name: "view.params", args: { url: "https://example.com/post", title: "A post" } }); });
    await tick();
    await act(async () => { slow(PAGE_SECTIONS); });
    await tick();
    expect(host.querySelectorAll("button.item")).toHaveLength(0);
    expect(text(".mini-empty .et")).toEqual(["No items were returned for this page"]);
  });

  it("asks again when the panel comes back into view, keeping the rows up meanwhile", async () => {
    await mount();
    sources.lookupAbout.mockClear();
    let answer!: (s: unknown[]) => void;
    sources.lookupAbout.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    await act(async () => { said("visibility")(true); });
    expect(sources.lookupAbout).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll("button.item")).toHaveLength(4);
    await act(async () => { answer(PAGE_SECTIONS.slice(0, 1)); });
    await tick();
    expect(host.querySelectorAll("button.item")).toHaveLength(2);
  });

  it("shows the layout at once and a placeholder only when the lookup is slow", async () => {
    vi.useFakeTimers();
    sources.lookupAbout.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => { render(<AboutPanel />, host); });
    expect(text(".about-card .t")).toEqual(["Mini README"]);
    expect(host.querySelector(".about-foot textarea")).toBeTruthy();
    expect(host.querySelector(".about-wait")).toBeNull();
    expect(host.querySelector(".mini-empty")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(250); });
    expect(host.querySelector(".about-wait")).toBeTruthy();
  });

  it("says it is still asking other apps when Notes itself has nothing, instead of staying blank", async () => {
    vi.useFakeTimers();
    let settle: () => void = () => {};
    sources.lookupAbout.mockImplementationOnce((async (_s: unknown, onKept: (g: unknown[], settled: boolean) => void) => { onKept([], false); settle = () => onKept([], true); return []; }) as never);
    await act(async () => { render(<AboutPanel />, host); });
    await act(async () => { vi.advanceTimersByTime(250); });
    expect(host.querySelector(".about-wait")?.getAttribute("aria-label")).toBe("Asking other apps");
    expect(host.querySelector(".mini-empty")).toBeNull();
    await act(async () => { settle(); });
    expect(host.querySelector(".about-wait")).toBeNull();
    expect(host.querySelector(".mini-empty")).toBeTruthy();
  });
});
