// @vitest-environment happy-dom
// The start page is never empty: an address field that opens what was typed, starter tiles and an import on a fresh
// install, a shield card in a private tab. And the bookmark file reader those imports go through.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { MiniApiError } from "@mini/sdk";

// The keys a tooltip names, as this platform calls them.

const store = new Map<string, unknown>();
const startCall = vi.hoisted(() => vi.fn());
const context: { workspace?: string; account?: string; org?: string; project?: string } = {};
const frameContextListeners = new Set<() => void>();
const announceFrameContext = () => { for (const receive of frameContextListeners) receive(); };
let useAtomicBookmarks = false;
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context,
    actions: { list: async () => [{ id: "dashboard.widgets.read.v1" }] },
    call: (...a: unknown[]) => startCall(...a), audience: {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    on: (event: string, receive: () => void) => {
      if (event === "context") frameContextListeners.add(receive);
      return () => { frameContextListeners.delete(receive); };
    },
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async (capability?: string, op?: string, args?: { key: string; expected: { value?: unknown }; replacement: { value?: unknown } }) => {
      if (useAtomicBookmarks && capability === "storage.kv" && op === "compareExchange" && args?.key === "browser.bookmarks") {
        if (JSON.stringify(store.get(args.key)) !== JSON.stringify(args.expected.value)) return { swapped: false };
        store.set(args.key, structuredClone(args.replacement.value));
        return { swapped: true };
      }
      return {};
    }), request: vi.fn(async () => ({})),
  },
}));

const S = await import("../state");
const P = await import("./Pages");
const { mini } = await import("../mini");
const { startSites, START_SITES_KEY } = await import("../startSites");
const { resetStartWidgets } = await import("../startWidgets");
const { parseBookmarkHtml, mergeBookmarkImport, safeBookmarkUrl, IMPORT_MAX } = await import("../core/bookmarkImport");
const { addBookmark, emptyBookmarks, findBookmark } = await import("../core/bookmarks");
/** `v`, or a failed test when it is missing. */
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

// ---------------------------------------------------------------- fixtures: real exports, trimmed

const CHROME = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="1700000100" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://github.com/" ADD_DATE="1700000001" ICON="data:image/png;base64,AAAA">GitHub</A>
        <DT><H3 ADD_DATE="1700000002">Work</H3>
        <DL><p>
            <DT><A HREF="https://linear.app/team" ADD_DATE="1700000003">Linear &amp; Co</A>
            <DT><H3>Deep</H3>
            <DL><p>
                <DT><A HREF="https://example.com/deep?a=1&amp;b=2">Deep link</A>
            </DL><p>
        </DL><p>
        <DT><A HREF="javascript:alert(document.cookie)">Bookmarklet</A>
    </DL><p>
    <DT><H3>Other bookmarks</H3>
    <DL><p>
        <DT><H3>Recipes</H3>
        <DL><p>
            <DT><A HREF="https://cooking.example/bread">Bread</A>
        </DL><p>
        <DT><A HREF="https://www.github.com">GitHub again</A>
    </DL><p>
</DL><p>
`;

// Safari: lower-case-ish attributes, ids on folders, Reading List, no closing </DT>, unquoted attrs here and there.
const SAFARI = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<HTML>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<Title>Bookmarks</Title>
<H1>Bookmarks</H1>
<DT><H3 FOLDED>Favorites</H3>
<DL><p>
<DT><A HREF='https://en.wikipedia.org/wiki/Main_Page'>Wikipedia</A>
<DT><A HREF=https://news.ycombinator.com/>Hacker News</A>
</DL><p>
<DT><H3 id="com.apple.ReadingList">Reading List</H3>
<DL><p>
<DT><A HREF="https://blog.example/post">A long <b>post</b> &#8212; part&nbsp;1</A>
<DD>Saved for later
<DT><A HREF="data:text/html,<script>alert(1)</script>">Data</A>
<DT><A HREF="file:///etc/passwd">Local</A>
<DT><A HREF=" JaVaScRiPt:void(0)">Sneaky</A>
<DT><A HREF="java&#x09;script:alert(1)">Tabbed</A>
<DT><A HREF="https://untitled.example/"></A>
</DL><p>
</HTML>`;

describe("safeBookmarkUrl", () => {
  it("keeps http(s) and rejects every other scheme, including disguised ones", () => {
    expect(safeBookmarkUrl("https://a.example/x")).toBe("https://a.example/x");
    expect(safeBookmarkUrl("  http://a.example  ")).toBe("http://a.example/");
    for (const bad of ["javascript:alert(1)", " JAVASCRIPT:1", "java\tscript:alert(1)", "java&#x09;script:1", "data:text/html,x", "file:///etc/passwd", "place:sort=8", "chrome://settings", "about:blank", "ftp://x.example/", "https://", "https://a b.example/", ""]) {
      expect(safeBookmarkUrl(bad), bad).toBeNull();
    }
  });
});

describe("parseBookmarkHtml", () => {
  it("reads a Chrome export: toolbar contents unfiled, the first real folder kept for nested ones, entities decoded", () => {
    const r = parseBookmarkHtml(CHROME);
    expect(r.recognized).toBe(true);
    expect(r.found).toBe(6);
    expect(r.items.map((x) => [x.title, x.url, x.folder])).toEqual([
      ["GitHub", "https://github.com/", null],
      ["Linear & Co", "https://linear.app/team", "Work"],
      ["Deep link", "https://example.com/deep?a=1&b=2", "Work"],
      ["Bread", "https://cooking.example/bread", "Recipes"],
    ]);
    expect(r.folders).toEqual(["Work", "Recipes"]);
    expect(r.items[0].addedAt).toBe(1700000001 * 1000);
    expect(r.skipped).toEqual({ unsafe: 1, duplicate: 1, overCap: 0 });
  });

  it("reads a Safari export: Favorites unfiled, Reading List kept, quirky attributes, unsafe links dropped", () => {
    const r = parseBookmarkHtml(SAFARI);
    expect(r.items.map((x) => [x.title, x.url, x.folder])).toEqual([
      ["Wikipedia", "https://en.wikipedia.org/wiki/Main_Page", null],
      ["Hacker News", "https://news.ycombinator.com/", null],
      ["A long post — part 1", "https://blog.example/post", "Reading List"],
      ["untitled.example", "https://untitled.example/", "Reading List"],
    ]);
    expect(r.skipped.unsafe).toBe(4);
    expect(r.items.some((x) => /script|data:|file:/i.test(x.url))).toBe(false);
  });

  it("skips URLs already stored, ignoring www, scheme and trailing slash", () => {
    const r = parseBookmarkHtml(CHROME, { existing: ["http://www.linear.app/team/", "https://cooking.example/bread"] });
    expect(r.items.map((x) => x.title)).toEqual(["GitHub", "Deep link"]);
    expect(r.folders).toEqual(["Work"]);
    expect(r.skipped.duplicate).toBe(3);
  });

  it("caps the import, 1000 by default", () => {
    const many = (n: number) => `<DL><p>${Array.from({ length: n }, (_, i) => `<DT><A HREF="https://s${i}.example/">S${i}</A>`).join("\n")}</DL>`;
    const r = parseBookmarkHtml(many(1005));
    expect(IMPORT_MAX).toBe(1000);
    expect(r.items.length).toBe(1000);
    expect(r.skipped.overCap).toBe(5);
    expect(parseBookmarkHtml(many(10), { max: 3 }).items.length).toBe(3);
  });

  it("does not recognise a file with no links, and survives unclosed tags", () => {
    expect(parseBookmarkHtml("<html><body>hello</body></html>").recognized).toBe(false);
    const r = parseBookmarkHtml(`<DL><DT><H3>Loose<DL><DT><A HREF="https://a.example/">A<DT><A HREF="https://b.example/">B</DL>`);
    expect(r.items.map((x) => [x.title, x.folder])).toEqual([["A", "Loose"], ["B", "Loose"]]);
  });
});

describe("mergeBookmarkImport", () => {
  let n = 0;
  const id = (p: string) => `${p}${++n}`;

  it("reuses folders by name, creates the rest, and never adds a stored URL twice", () => {
    const start = { folders: [{ id: "fw", name: "work" }], items: [{ id: "b0", url: "https://github.com/", title: "Mine", folder: null, addedAt: 1 }] };
    const r = mergeBookmarkImport(start, parseBookmarkHtml(CHROME), id, 99);
    expect(r.added).toBe(3);
    expect(r.foldersAdded).toBe(1);
    expect(r.state.folders.map((f) => f.name)).toEqual(["work", "Recipes"]);
    expect(r.state.items.find((x) => x.url === "https://linear.app/team")!.folder).toBe("fw");
    expect(r.state.items.filter((x) => x.url === "https://github.com/").length).toBe(1);
    expect(r.state.items.find((x) => x.title === "Mine")).toBeTruthy();
  });

  it("does not leave empty folders behind", () => {
    const first = mergeBookmarkImport(emptyBookmarks(), parseBookmarkHtml(CHROME), id);
    const again = mergeBookmarkImport(first.state, parseBookmarkHtml(CHROME), id);
    expect(again.added).toBe(0);
    expect(again.foldersAdded).toBe(0);
    expect(again.state.folders.length).toBe(first.state.folders.length);
  });
});

// ---------------------------------------------------------------- the start page

let root: HTMLElement;
const onOpen = vi.fn();
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const mount = async (privateTab = false) => { await act(() => { render(<P.StartPage onOpen={onOpen} privateTab={privateTab} />, root); }); await flush(); };
const q = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s);
const byLabel = (l: string) => root.querySelector<HTMLElement>(`[aria-label="${l}"]`);
const openScopes = async () => { await act(async () => { must(root.querySelector<HTMLButtonElement>(".start-scope-chip"), "scope chip").click(); }); };
const radio = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.trim() === text);
const btn = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
/** The import preview (ONB-18), drawn on the page's body. */
const preview = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const dlgBtn = (text: string) => [...(preview()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
/** Wait for the preview, then press its Import. */
const importNow = async () => {
  await vi.waitFor(() => expect(dlgBtn("Import")).toBeTruthy());
  await act(async () => { must(dlgBtn("Import"), "Import").click(); });
  await flush();
};
const type = async (text: string) => {
  const input = q<HTMLInputElement>('input[aria-label="Search or enter address"]')!;
  await act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { q("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
};

beforeEach(() => {
  delete context.workspace;
  store.clear(); onOpen.mockClear();
  S.history.value = []; S.bookmarks.value = emptyBookmarks(); S.settings.value = { ...S.settings.value, searchEngine: "duckduckgo" };
  P.startersHidden.value = null; P.bookmarkOrder.value = null; startSites.value = { kept: [], off: [] };
  startCall.mockReset(); resetStartWidgets();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

describe("resolveStartInput", () => {
  it("opens addresses as they are and searches everything else with the scope", () => {
    expect(P.resolveStartInput("example.com", "web", "duckduckgo")).toBe("https://example.com/");
    expect(P.resolveStartInput("localhost:3000", "github")).toBe("http://localhost:3000/");
    expect(P.resolveStartInput("mini://history", "mdn")).toBe("mini://history");
    expect(P.resolveStartInput("css grid", "web", "google")).toBe("https://www.google.com/search?q=css+grid");
    expect(P.resolveStartInput("css grid", "mdn")).toBe("https://developer.mozilla.org/en-US/search?q=css%20grid");
    expect(P.resolveStartInput("preact", "github")).toBe("https://github.com/search?type=repositories&q=preact");
    expect(P.resolveStartInput("Ada Lovelace", "wikipedia")).toBe("https://en.wikipedia.org/w/index.php?search=Ada%20Lovelace");
    expect(P.resolveStartInput("javascript:alert(1)", "web", "duckduckgo")).toMatch(/^https:\/\/duckduckgo\.com\/\?q=/);
    expect(P.resolveStartInput("   ")).toBeNull();
  });

  it("searches the web with the person's own engine and keeps the site scopes on their sites", () => {
    const kagi = { name: "Kagi", template: "https://kagi.com/search?q=%s" };
    expect(P.resolveStartInput("rust lifetimes", "web", kagi)).toBe("https://kagi.com/search?q=rust%20lifetimes");
    expect(P.resolveStartInput("rust lifetimes", "github", kagi)).toBe("https://github.com/search?type=repositories&q=rust%20lifetimes");
    expect(P.resolveStartInput("example.com", "web", kagi)).toBe("https://example.com/");
    S.settings.value = { ...S.settings.value, customSearch: kagi };
    try {
      expect(P.resolveStartInput("rust lifetimes")).toBe("https://kagi.com/search?q=rust%20lifetimes");
    } finally {
      S.settings.value = { ...S.settings.value, customSearch: null };
    }
  });
});

describe("StartPage", () => {
  it.each([
    { name: "background pane", embedded: true, focused: false, draft: false, autofocus: false },
    { name: "focused pane", embedded: true, focused: true, draft: false, autofocus: true },
    { name: "standalone window", embedded: false, focused: false, draft: false, autofocus: true },
    { name: "focused pane with a draft", embedded: true, focused: true, draft: true, autofocus: false },
    { name: "standalone window with a draft", embedded: false, focused: true, draft: true, autofocus: false },
  ])("respects start search autofocus in a $name", async ({ embedded, focused, draft, autofocus }) => {
    const parent = vi.spyOn(window, "parent", "get").mockReturnValue(embedded ? {} as Window : window);
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(focused);
    const focus = vi.spyOn(HTMLInputElement.prototype, "focus");
    try {
      const searchDraft = draft ? { text: "unfinished", scope: "web" as const } : undefined;
      await act(() => { render(<P.StartPage onOpen={onOpen} privateTab={false} searchDraft={searchDraft} />, root); });
      const input = must(q<HTMLInputElement>("input[name=q]"));
      expect(focus.mock.contexts.includes(input)).toBe(autofocus);
      expect(document.activeElement === input).toBe(autofocus);
      expect(input.value).toBe(draft ? "unfinished" : "");
      if (embedded && !focused) {
        hasFocus.mockReturnValue(true);
        await act(() => { window.dispatchEvent(new Event("focus")); });
        expect(focus.mock.contexts).not.toContain(input);
      }
    } finally {
      focus.mockRestore();
      hasFocus.mockRestore();
      parent.mockRestore();
    }
  });

  it("puts the Dashboard widgets last, under the starters and the import row, and keeps them out of a private tab", async () => {
    startCall.mockResolvedValue({ widgets: [{ id: "w1", title: "Steps", data: { kind: "metric", value: "4,200" }, at: Date.now() - 60_000 }] });
    await mount();
    expect(startCall).toHaveBeenCalledTimes(1);
    const row = must(q(".start-widgets"), "widgets row");
    for (const above of [".starters", ".start-import"]) {
      const el = must(q(above), above);
      expect(el.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(row.nextElementSibling).toBeNull();
    await act(() => { render(null, root); });
    startCall.mockClear();
    await mount(true);
    expect(q(".start-widgets")).toBeNull();
    expect(startCall).not.toHaveBeenCalled();
  });

  it("keeps the Dashboard widgets out of an agent's tab, which the agent can read", async () => {
    startCall.mockResolvedValue({ widgets: [{ id: "w1", title: "Steps", data: { kind: "metric", value: "4,200" }, at: Date.now() - 60_000 }] });
    await act(() => { render(<P.StartPage onOpen={onOpen} privateTab={false} viewer={{ id: "t1", agent: true } as never} />, root); });
    await flush();
    expect(q(".start-widgets")).toBeNull();
    expect(startCall).not.toHaveBeenCalled();
  });

  it("has a labelled search form that opens an address on Return", async () => {
    await mount();
    expect(q('form[role="search"]')!.getAttribute("aria-label")).toBe("Search or enter address");
    await type("github.com/preactjs");
    expect(onOpen).toHaveBeenCalledWith("https://github.com/preactjs");
  });

  it("searches with the person's engine for Web, and on the site of the chosen scope pill", async () => {
    S.settings.value = { ...S.settings.value, searchEngine: "bing" };
    await mount();
    expect(q(".start-go")?.getAttribute("aria-label")).toBe("Go");
    await type("flex gap");
    expect(onOpen).toHaveBeenLastCalledWith("https://www.bing.com/search?q=flex+gap");
    expect(root.querySelector('[role="radiogroup"]')).toBeNull();
    await openScopes();
    const group = q('[role="radiogroup"]')!;
    expect(group.getAttribute("aria-label")).toBe("Search with");
    expect([...group.querySelectorAll('[role="radio"]')].map((r) => [r.textContent, r.getAttribute("aria-checked")])).toEqual([["Web", "true"], ["GitHub", "false"], ["MDN", "false"], ["Wikipedia", "false"]]);
    await act(() => { must(radio("MDN"), "MDN scope").click(); });
    expect(q(".start-scope-chip")?.textContent).toBe("MDN");
    expect(q<HTMLInputElement>("input[name=q]")?.placeholder).toBe("Search MDN or type an address");
    expect(q(".start-scope-chip")?.getAttribute("aria-label")).toBe("Search with: MDN");
    expect(root.querySelector('[role="radiogroup"]')).toBeNull();
    await type("flex gap");
    expect(onOpen).toHaveBeenLastCalledWith("https://developer.mozilla.org/en-US/search?q=flex%20gap");
    await type("docs.example/guide");
    expect(q(".start-go")?.getAttribute("aria-label")).toBe("Search MDN or open address");
    expect(onOpen).toHaveBeenLastCalledWith("https://docs.example/guide");
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it("submits the current start-page query and the latest rapid scope choice", async () => {
    await mount();
    await openScopes();
    const group = q('[role="radiogroup"]');
    const form = q("form");
    const input = q<HTMLInputElement>("input[name=q]");
    const github = radio("GitHub");
    if (!group || !form || !input || !github) throw new Error("Start search controls are missing");
    const submit = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    };
    await act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      submit("grid layout");
    });
    expect(onOpen.mock.calls).toEqual([["https://developer.mozilla.org/en-US/search?q=grid%20layout"]]);
    expect(radio("MDN")?.getAttribute("aria-checked")).toBe("true");
    await act(() => { github.click(); submit("new query"); });
    expect(onOpen.mock.calls).toEqual([
      ["https://developer.mozilla.org/en-US/search?q=grid%20layout"],
      ["https://github.com/search?type=repositories&q=new%20query"],
    ]);
  });

  it.each([
    { name: "Back chord", key: "ArrowLeft", altKey: true },
    { name: "platform modifier", key: "ArrowRight", metaKey: true },
    { name: "input method arrow", key: "ArrowDown", isComposing: true },
  ])("leaves the $name alone while the new-tab search scope is open", async ({ name: _name, ...init }) => {
    await mount();
    await openScopes();
    const web = must(radio("Web"));
    expect(document.activeElement).toBe(web);
    const chord = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
    await act(() => { web.dispatchEvent(chord); });
    expect(chord.defaultPrevented).toBe(false);
    expect(web.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(web);
    const arrow = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    await act(() => { web.dispatchEvent(arrow); });
    expect(arrow.defaultPrevented).toBe(true);
    expect(radio("GitHub")?.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radio("GitHub"));
  });

  it.each(["opened the scope picker", "chosen the scope"] as const)("keeps held Enter from acting again after it has %s", async (phase) => {
    await mount();
    const form = must(q(".start-search"));
    const input = must(q<HTMLInputElement>("input[name=q]"));
    const enter = (at: HTMLElement, repeat: boolean, defaultAction: () => void) => {
      const e = new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true });
      at.dispatchEvent(e);
      if (!e.defaultPrevented) defaultAction(); // Happy DOM does not supply the key's native click or form submit.
      return e.defaultPrevented;
    };
    const submit = () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); };
    const search = "unsent picker query";
    await act(() => {
      input.value = search;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await openScopes();
    const web = must(radio("Web"));
    expect(document.activeElement === web).toBe(true);
    if (phase === "opened the scope picker") {
      await act(() => { enter(web, true, () => web.click()); });
      expect(q('[role="radiogroup"]')).not.toBeNull();
      expect(document.activeElement === web).toBe(true);
    }
    await act(() => {
      web.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      const github = must(radio("GitHub"));
      expect(document.activeElement === github).toBe(true);
      enter(github, false, () => github.click());
    });
    expect(q(".start-scope-chip")?.getAttribute("aria-label")).toBe("Search with: GitHub");
    expect(q('[role="radiogroup"]')).toBeNull();
    expect(document.activeElement === input).toBe(true);
    await act(() => { enter(input, true, submit); });
    expect(onOpen).not.toHaveBeenCalled();
    expect(input.value).toBe(search);

    const composing = new KeyboardEvent("keydown", { key: "Enter", repeat: true, isComposing: true, bubbles: true, cancelable: true });
    await act(() => { input.dispatchEvent(composing); });
    expect(composing.defaultPrevented).toBe(false);
    await act(() => { enter(input, false, submit); });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(P.resolveStartInput(search, "github"));
  });

  it("keeps unfinished start-page input private until composition finishes", async () => {
    await mount();
    const form = must(q("form"), "start search form");
    const input = must(q<HTMLInputElement>("input[name=q]"), "start search input");
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "nonfinal search";
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
      submit();
    });
    expect(onOpen).not.toHaveBeenCalled();
    await act(() => {
      input.value = "finished search";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      submit();
    });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]?.[0]).toContain("q=finished");
  });

  it("keeps focus with the latest scope interaction without a delayed focus steal", async () => {
    await mount();
    await openScopes();
    const web = radio("Web"), github = radio("GitHub"), mdn = radio("MDN");
    if (!web || !github || !mdn) throw new Error("Missing search scope pills");
    const right = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    await act(async () => {
      web.focus();
      web.dispatchEvent(right);
      expect(document.activeElement).toBe(github);
      github.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(mdn);
      web.focus();
      web.click();
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    });
    // Choosing a scope closes the list and returns to the field.
    expect(document.activeElement).toBe(q("input[name=q]"));
    expect(q(".start-scope-chip")?.textContent).toBe("Web");
  });

  it.each(["Escape", "outside press"] as const)("ignores a provider option after dismissing Search with by %s", async (dismissal) => {
    await mount();
    await openScopes();
    const web = must(radio("Web"), "Web scope");
    const github = must(radio("GitHub"), "GitHub scope");
    await act(() => {
      if (dismissal === "Escape") web.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      else document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
      github.click();
    });
    expect(q('[role="radiogroup"]')).toBeNull();
    expect(q(".start-scope-chip")?.textContent).toBe("Web");
    await type("current query");
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(P.resolveStartInput("current query", "web"));

    await openScopes();
    await act(() => { must(radio("GitHub"), "fresh GitHub scope").click(); });
    await type("new query");
    expect(onOpen).toHaveBeenLastCalledWith("https://github.com/search?type=repositories&q=new%20query");
  });

  it.each([
    { key: "Escape", shiftKey: false, prevented: true },
    { key: "Tab", shiftKey: false, prevented: false },
    { key: "Tab", shiftKey: true, prevented: false },
  ])("labels the search scope disclosure and keeps the keyboard contract for $key (shift=$shiftKey)", async ({ key, shiftKey, prevented }) => {
    await mount();
    const field = must(root.querySelector<HTMLInputElement>('input[name="q"]'), "search field");
    const chip = must(root.querySelector<HTMLButtonElement>(".start-scope-chip"), "scope chip");
    const query = "unsent scope choice";
    await act(() => { field.value = query; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(chip.hasAttribute("aria-haspopup")).toBe(false);
    expect(chip.hasAttribute("aria-controls")).toBe(false);

    chip.focus();
    await openScopes();
    const group = must(root.querySelector('[role="radiogroup"]'), "search with group");
    const id = must(chip.getAttribute("aria-controls"), "disclosed target");
    expect(document.getElementById(id)).toBe(group);
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(radio("Web"));

    // Tab goes on to the list's own button first, and out of the list from there.
    let from: Element = must(radio("Web"), "active scope");
    if (key === "Tab" && !shiftKey) {
      await act(() => { from.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
      expect(document.getElementById(id)).toBe(group);
      from = must(root.querySelector(".start-scope-more"), "Edit sites…");
    }
    const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    await act(() => { from.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(prevented);
    if (key === "Escape") expect(document.activeElement).toBe(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(chip.hasAttribute("aria-controls")).toBe(false);
    expect(document.getElementById(id)).toBeNull();
    expect(field.value).toBe(query);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("does not steal focus from Search with when using the slash shortcut", async () => {
    await mount();
    const input = must(root.querySelector<HTMLInputElement>('input[name="q"]'), "search field");
    const chip = must(root.querySelector<HTMLButtonElement>(".start-scope-chip"), "scope chip");
    const draft = "unsent search";
    await act(() => { input.value = draft; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await openScopes();
    const web = must(radio("Web"), "Web scope");
    expect(document.activeElement).toBe(web);

    const press = async (key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      await act(() => { must(document.activeElement).dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(await press("/")).toBe(false);
    expect(document.activeElement).toBe(web);
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(await press("Escape")).toBe(true);
    expect(document.activeElement).toBe(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(q('[role="radiogroup"]')).toBeNull();

    expect(await press("/")).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe(draft);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, draft.length]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("moves between scope pills with arrow keys", async () => {
    await mount();
    await openScopes();
    const group = q('[role="radiogroup"]')!;
    await act(() => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(radio("Wikipedia")?.getAttribute("aria-checked")).toBe("true");
    expect(radio("Wikipedia")?.tabIndex).toBe(0);
  });

  it("offers no way to change the list of sites from a private tab", async () => {
    await mount(true);
    await openScopes();
    expect(radio("Wikipedia")).toBeTruthy();
    expect(root.querySelector(".start-scope-more")).toBeNull();
    await act(() => { must(radio("Web"), "Web scope").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(q('[role="radiogroup"]')).toBeNull();
  });

  it("does nothing for an empty field", async () => {
    await mount();
    await type("   ");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("never shows 'Nothing here yet' on a fresh install: starter tiles and an import instead", async () => {
    await mount();
    expect(root.textContent).not.toContain("Nothing here yet");
    expect(root.querySelector('section[aria-label="Suggested sites"]')).toBeTruthy();
    expect(byLabel("Open Wikipedia")).toBeTruthy();
    expect(byLabel("Add YouTube to bookmarks")).toBeTruthy();
    expect(btn("Import bookmarks or tabs…")).toBeTruthy();
    expect(q('[role="status"][aria-live="polite"]')).toBeTruthy();
    await act(() => { byLabel("Open Wikipedia")!.click(); });
    expect(onOpen).toHaveBeenCalledWith("https://en.wikipedia.org/");
  });

  it("offers everyday places, not places for people who build software", async () => {
    await mount();
    const offered = [...must(q('section[aria-label="Suggested sites"]'), "suggestions").querySelectorAll("button[aria-label^='Open ']")].map((b) => b.getAttribute("aria-label"));
    expect(offered).toEqual(["Open Wikipedia", "Open YouTube", "Open OpenStreetMap", "Open Internet Archive"]);
  });

  it("pins a starter to bookmarks in one click, and unpins it again", async () => {
    await mount();
    await act(async () => { byLabel("Add YouTube to bookmarks")!.click(); });
    await flush();
    expect(S.bookmarks.value.items.map((b) => [b.title, b.url])).toEqual([["YouTube", "https://www.youtube.com/"]]);
    const pin = byLabel("Remove YouTube from bookmarks")!;
    expect(pin.getAttribute("aria-pressed")).toBe("true");
    // the pinned starter is not listed twice
    expect(root.querySelector('section[aria-label="Bookmarks"]')).toBeNull();
    await act(async () => { pin.click(); });
    await flush();
    expect(S.bookmarks.value.items).toEqual([]);
  });

  it.each(["https://www.youtube.com/", "https://youtube.com/"])("keeps an already-saved suggested site’s name and folder (%s)", async (url) => {
    await mount();
    const add = must(byLabel("Add YouTube to bookmarks"), "suggested site's Add button");
    const key = "browser.bookmarks";
    const otherView = {
      folders: [{ id: "fixture-folder", name: "My links" }],
      items: [{ id: "fixture-bookmark", url, title: "My saved video site", folder: "fixture-folder", addedAt: 8 }],
    };
    // Another view saves the address after this page drew its Add button.
    store.set(key, otherView);
    const write = vi.spyOn(mini.kv, "set");
    try {
      await act(async () => { add.click(); });
      await vi.waitFor(() => expect(byLabel("Remove YouTube from bookmarks")?.getAttribute("aria-pressed")).toBe("true"));
      expect(S.bookmarks.value).toEqual(otherView);
      expect(store.get(key)).toEqual(otherView);
      expect(write.mock.calls.filter(([name]) => name === key)).toEqual([]);
    } finally { write.mockRestore(); }
  });

  it.each([
    { action: "Add", committed: false },
    { action: "Add", committed: true },
    { action: "Remove", committed: true },
  ] as const)("checks a failed or lost $action bookmark reply without replay (committed: $committed)", async ({ action, committed }) => {
    context.workspace = "starter-fixture";
    const key = "browser.bookmarks";
    const saved = { folders: [], items: [{ id: "starter-1", url: "https://www.youtube.com/", title: "My saved title", folder: null, addedAt: 1 }] };
    if (action === "Remove") {
      store.set(key, structuredClone(saved));
      S.bookmarks.value = saved;
    }
    await mount();
    const attempt = must(byLabel(action === "Add" ? "Add YouTube to bookmarks" : "Remove YouTube from bookmarks"));
    const get = mini.kv.get.bind(mini.kv);
    const cap = mini.cap.bind(mini);
    const set = mini.kv.set.bind(mini.kv);
    let writes = 0;
    let readsAfterWrite = 0;
    let readable = true;
    const read = vi.spyOn(mini.kv, "get").mockImplementation(async (name, workspace) => {
      if (name === key) {
        if (writes > 0) readsAfterWrite++;
        if (!readable) throw new Error("Synthetic bookmark read refused");
      }
      return get(name, workspace);
    });
    const confirmRead = vi.spyOn(mini, "cap").mockImplementation(async <T,>(id: string, op: string, args?: unknown) => {
      if (id !== "storage.kv" || op !== "getMany") return cap<T>(id, op, args);
      expect(args).toEqual({ keys: [key], expectedWorkspace: "starter-fixture" });
      readsAfterWrite++;
      if (!readable) throw new Error("Synthetic exact bookmark read refused");
      return { values: store.has(key) ? { [key]: store.get(key) } : {} } as T;
    });
    const write = vi.spyOn(mini.kv, "set").mockImplementation(async (name, value, workspace) => {
      if (name !== key) return set(name, value, workspace);
      expect(workspace).toBe("starter-fixture");
      writes++;
      if (writes > 1) return set(name, value, workspace);
      if (committed) {
        await set(name, value, workspace);
        readable = false;
      }
      throw new Error(committed ? "Synthetic lost bookmark reply" : "Synthetic bookmark write refused");
    });
    const finalLabel = action === "Add" ? "Remove YouTube from bookmarks" : "Add YouTube to bookmarks";
    const click = (button: HTMLElement) => act(() => { button.click(); });
    try {
      await click(attempt);
      if (committed) {
        await vi.waitFor(() => expect(byLabel("Check YouTube bookmark")).not.toBeNull());
        expect(q('[role="alert"]')?.textContent).toContain("Couldn’t confirm");
        expect(byLabel("Check YouTube bookmark")?.getAttribute("aria-pressed")).toBeNull();
        const check = must(byLabel("Check YouTube bookmark"));
        await click(check);
        await flush();
        expect(writes).toBe(1);
        expect(byLabel("Check YouTube bookmark")).not.toBeNull();
        readable = true;
        await click(must(byLabel("Check YouTube bookmark")));
      } else {
        await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Couldn’t add YouTube to bookmarks"));
        expect(byLabel("Add YouTube to bookmarks")?.getAttribute("aria-pressed")).toBe("false");
        expect(writes).toBe(1);
        expect(store.get(key)).toBeUndefined();
        expect(readsAfterWrite).toBe(1);
        await click(must(byLabel("Add YouTube to bookmarks")));
      }
      await vi.waitFor(() => expect(byLabel(finalLabel)?.getAttribute("aria-pressed")).toBe(action === "Add" ? "true" : "false"));
      expect(q('[role="alert"]')).toBeNull();
      expect(writes).toBe(committed ? 1 : 2);
      expect((store.get(key) as typeof saved).items.map((x) => x.url)).toEqual(action === "Add" ? ["https://www.youtube.com/"] : []);
      expect(onOpen).not.toHaveBeenCalled();
    } finally { read.mockRestore(); confirmRead.mockRestore(); write.mockRestore(); }
  });

  it.each(["missing list", "partial row", "stored null", "incomplete reply"] as const)(
    "leaves a Remove bookmark outcome unknown for a %s without replacing the known list", async (badRead) => {
      const key = "browser.bookmarks";
      context.workspace = "starter-exact-fixture";
      const stored = {
        folders: [],
        items: [
          { id: "bookmark-1", url: "https://www.youtube.com/", title: "My saved bookmark", folder: null, addedAt: 1 },
          { id: "bookmark-2", url: "https://en.wikipedia.org/", title: "My knowledge bookmark", folder: null, addedAt: 2 },
        ],
      };
      S.bookmarks.value = stored;
      store.set(key, structuredClone(stored));
      await mount();
      const raw = badRead === "missing list" ? { folders: [] } : badRead === "partial row"
        ? { folders: [], items: [{ id: "bookmark-1" }, stored.items[1]] }
        : badRead === "stored null" ? null : undefined;
      let readExact = false;
      let writes = 0;
      const get = mini.kv.get.bind(mini.kv);
      const cap = mini.cap.bind(mini);
      const read = vi.spyOn(mini.kv, "get").mockImplementation(async <T,>(name: string, workspace?: string) => {
        if (name === key && writes > 0 && !readExact) return raw as T;
        return get<T>(name, workspace);
      });
      const confirmRead = vi.spyOn(mini, "cap").mockImplementation(async <T,>(id: string, op: string, args?: unknown) => {
        if (id !== "storage.kv" || op !== "getMany") return cap<T>(id, op, args);
        expect(args).toEqual({ keys: [key], expectedWorkspace: "starter-exact-fixture" });
        if (!readExact && badRead === "incomplete reply") return {} as T;
        return { values: { [key]: readExact ? stored : raw } } as T;
      });
      const write = vi.spyOn(mini.kv, "set").mockImplementation(async () => {
        writes++;
        throw new Error("Synthetic Remove bookmark reply lost");
      });
      const click = (button: HTMLElement) => act(() => { button.click(); });
      try {
        await click(must(byLabel("Remove YouTube from bookmarks")));
        await vi.waitFor(() => expect(byLabel("Check YouTube bookmark")).not.toBeNull());
        expect(S.bookmarks.value).toEqual(stored);
        expect(store.get(key)).toEqual(stored);
        expect(byLabel("Remove Wikipedia from bookmarks")?.getAttribute("aria-pressed")).toBe("true");
        await click(must(byLabel("Check YouTube bookmark")));
        await flush();
        expect(writes).toBe(1);
        expect(S.bookmarks.value).toEqual(stored);
        expect(byLabel("Check YouTube bookmark")).not.toBeNull();
        readExact = true;
        await click(must(byLabel("Check YouTube bookmark")));
        await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Couldn’t remove YouTube from bookmarks"));
        expect(byLabel("Remove YouTube from bookmarks")?.getAttribute("aria-pressed")).toBe("true");
        expect(writes).toBe(1);
        expect(store.get(key)).toEqual(stored);
      } finally { read.mockRestore(); confirmRead.mockRestore(); write.mockRestore(); }
    },
  );

  it("offers a new person places for anyone, each saying what it is for", async () => {
    await mount();
    const tiles = [...must(root.querySelector('section[aria-label="Suggested sites"]')).querySelectorAll(".start-tile .tx")].map((t) => [t.querySelector(".n")?.textContent, t.querySelector(".d")?.textContent]);
    expect(tiles).toEqual([["Wikipedia", "Look something up"], ["YouTube", "Watch videos"], ["OpenStreetMap", "Find a place"], ["Internet Archive", "Free books and films"]]);
  });

  it("hides suggestions and remembers it", async () => {
    await mount();
    await act(async () => { btn("Hide suggestions")!.click(); });
    await flush();
    expect(root.querySelector('section[aria-label="Suggested sites"]')).toBeNull();
    expect(store.get(P.HIDE_STARTERS_KEY)).toBe(true);
    expect(btn("Show suggestions")).toBeTruthy();
    act(() => { render(null, root); });
    P.startersHidden.value = null;
    await mount();
    expect(root.querySelector('section[aria-label="Suggested sites"]')).toBeNull();
  });

  it.each([
    [false, "focused"], [true, "focused"], [false, "moved"], [true, "moved"],
    [false, "unfocused"], [true, "unfocused"],
  ] as const)("handles focus while toggling Start suggestions (hidden: %s, %s)", async (hidden, mode) => {
    P.startersHidden.value = hidden;
    await mount();
    const sourceLabel = hidden ? "Show suggestions" : "Hide suggestions";
    const targetLabel = hidden ? "Hide suggestions" : "Show suggestions";
    const action = must(btn(sourceLabel), sourceLabel);
    const input = must(q<HTMLInputElement>('input[aria-label="Search or enter address"]'), "Start input");
    await act(() => { input.value = "Unsent fixture text"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    if (mode === "unfocused") input.focus();
    else action.focus();

    await act(() => {
      action.click();
      if (mode === "moved") input.focus();
    });
    const next = must(btn(targetLabel), targetLabel);
    expect(document.activeElement).toBe(mode === "focused" ? next : input);
    expect(input.value).toBe("Unsent fixture text");
    expect(onOpen).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(store.get(P.HIDE_STARTERS_KEY)).toBe(!hidden));
  });

  it.each([false, true])("keeps rapid Hide then Show preference saves ordered (workspace changes: %s)", async (changed) => {
    context.workspace = "start-fixture";
    await mount();
    let finish = () => {};
    const held = new Promise<void>(resolve => { finish = resolve; });
    const set = mini.kv.set.bind(mini.kv);
    const key = P.HIDE_STARTERS_KEY;
    const attempted: { hide: unknown; workspace?: string }[] = [];
    const write = vi.spyOn(mini.kv, "set").mockImplementation(async (name, value, workspace) => {
      if (name === key) {
        attempted.push({ hide: value, workspace });
        if (value === true) await held;
      }
      await set(name, value, workspace);
    });
    try {
      await act(() => must(btn("Hide suggestions")).click());
      await vi.waitFor(() => expect(attempted[0]?.hide).toBe(true));
      await act(() => must(btn("Show suggestions")).click());
      expect(q('[aria-label="Suggested sites"]')).not.toBeNull();
      if (changed) context.workspace = "another-start-workspace";
      await act(async () => { finish(); await held; });
      await flush();
      if (changed) {
        expect(attempted.map(action => action.hide)).toEqual([true]);
      } else {
        expect(store.get(key)).toBe(false);
        expect(attempted.map(action => action.hide)).toEqual([true, false]);
        await act(() => { render(null, root); });
        P.startersHidden.value = null;
        await mount();
        expect(q('[aria-label="Suggested sites"]')).not.toBeNull();
      }
      expect(attempted.every(action => action.workspace === "start-fixture")).toBe(true);
    } finally { finish(); write.mockRestore(); }
  });

  it.each(["old reply", "old failure"] as const)("keeps suggestions hidden after the earlier start page returns an %s", async (result) => {
    let resolve!: (v: boolean) => void;
    let reject!: (e: Error) => void;
    const held = new Promise<boolean>((done, fail) => { resolve = done; reject = fail; });
    void held.catch(() => {});
    const get = mini.kv.get.bind(mini.kv);
    let reads = 0;
    const read = vi.spyOn(mini.kv, "get").mockImplementation(async <T,>(key: string) => {
      if (key !== P.HIDE_STARTERS_KEY) return get<T>(key);
      return (await (++reads === 1 ? held : Promise.resolve(false))) as T;
    });
    try {
      await mount();
      expect(reads).toBe(1);
      await act(() => { render(null, root); });
      await mount();
      expect(reads).toBe(2);
      expect(q('[aria-label="Suggested sites"]')).toBeTruthy();
      await act(() => { must(btn("Hide suggestions")).click(); });
      expect(q('[aria-label="Suggested sites"]')).toBeNull();
      await act(async () => {
        if (result === "old failure") reject(new Error("Fixture read refused")); else resolve(false);
        await held.catch(() => {});
      });
      expect(q('[aria-label="Suggested sites"]')).toBeNull();
      expect(btn("Show suggestions")).toBeDefined();
      expect(store.get(P.HIDE_STARTERS_KEY)).toBe(true);
    } finally { read.mockRestore(); }
  });

  it("shows recent pages instead of suggestions once there is history", async () => {
    S.history.value = [{ url: "https://a.example/", title: "A site", visitedAt: 1 } as never];
    await mount();
    expect(root.querySelector('section[aria-label="Recently visited"]')!.textContent).toContain("A site");
    expect(root.querySelector('section[aria-label="Suggested sites"]')).toBeNull();
    expect(btn("Import bookmarks or tabs…")).toBeUndefined();
  });

  it("does not retarget a Start recent tile when a newer visit reorders the list", async () => {
    const a = { url: "https://a.fixture.invalid/notes", title: "Fixture A", visitedAt: 2, by: "you" as const };
    const b = { url: "https://b.fixture.invalid/docs", title: "Fixture B", visitedAt: 1, by: "you" as const };
    S.history.value = [b, a];
    P.startersHidden.value = false;
    P.startPick.value = "recent";
    const read = vi.spyOn(mini.kv, "get");
    const write = vi.spyOn(mini.kv, "set");
    try {
      await mount();
      const tiles = () => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Recently visited"] .start-tile')];
      const titles = () => tiles().map(tile => tile.querySelector(".n")?.textContent);
      expect(titles()).toEqual([a.title, b.title]);
      const originalA = must(tiles()[0], "original recent tile");
      originalA.focus();
      const reads = read.mock.calls.slice();

      await act(() => { S.history.value = [b, a, { ...b, visitedAt: 3 }]; });
      expect(titles()).toEqual([b.title, a.title]);
      expect(tiles()[1], "the DOM button still identifies A at its new position").toBe(originalA);
      expect(onOpen).not.toHaveBeenCalled();

      await act(() => originalA.click());
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(a.url);
      expect(read.mock.calls).toEqual(reads);
      expect(write).not.toHaveBeenCalled();
    } finally { read.mockRestore(); write.mockRestore(); }
  });

  it("does not retarget the focused New Tab bookmark when another view removes the preceding bookmark", async () => {
    const marks = ["A", "B", "C"].map((name, i) => ({
      id: `bookmark-${name}`, title: `Saved ${name}`,
      url: `https://bookmark.fixture.invalid/${name}`, addedAt: i + 1, folder: null,
    }));
    const b = must(marks[1]);
    S.bookmarks.value = { folders: [], items: marks };
    P.startPick.value = "bookmarks";
    P.startersHidden.value = true;
    const read = vi.spyOn(mini.kv, "get");
    const write = vi.spyOn(mini.kv, "set");
    const tiles = () => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Bookmarks"] .start-tile')];
    try {
      await mount();
      expect(tiles().map(tile => tile.querySelector(".n")?.textContent)).toEqual(["Saved A", "Saved B", "Saved C"]);
      const focused = must(tiles()[1]);
      focused.focus();
      const reads = read.mock.calls.slice();

      await act(() => { S.bookmarks.value = { folders: [], items: marks.slice(1) }; });
      expect(tiles().map(tile => tile.querySelector(".n")?.textContent)).toEqual(["Saved B", "Saved C"]);
      expect(document.activeElement).toBe(focused);
      await act(() => focused.click());
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(b.url);
      expect(tiles()[0]).toBe(focused);
      expect(read.mock.calls).toEqual(reads);
      expect(write).not.toHaveBeenCalled();
    } finally { read.mockRestore(); write.mockRestore(); }
  });

  it.each(["old preference", "read failure"])("keeps the selected new-tab list after a delayed %s", async (outcome) => {
    P.startPick.value = null;
    P.startersHidden.value = false;
    S.history.value = [{ url: "https://recent.fixture.invalid/", title: "Recent page", visitedAt: 1, by: "you" }];
    S.bookmarks.value = addBookmark(emptyBookmarks(), { id: "kept", url: "https://kept.fixture.invalid/", title: "Kept page", at: 1 });
    let finish = () => {};
    const pending = new Promise<string>((resolve, reject) => {
      finish = () => outcome === "old preference" ? resolve("recent") : reject(new Error("Fixture preference unavailable"));
    });
    const read = vi.spyOn(mini.kv, "get").mockReturnValueOnce(pending);
    try {
      await mount();
      expect(read).toHaveBeenCalledWith(P.START_PICK_KEY);
      expect(q('section[aria-label="Recently visited"]')?.textContent).toContain("Recent page");
      await act(() => { must(btn("Bookmarks"), "Bookmarks tab").click(); });
      expect(q('section[aria-label="Bookmarks"]')?.textContent).toContain("Kept page");
      await act(async () => { finish(); });
      expect(q('section[aria-label="Bookmarks"]')?.textContent).toContain("Kept page");
      expect(store.get(P.START_PICK_KEY)).toBe("bookmarks");
    } finally {
      finish();
      read.mockRestore();
      P.startPick.value = null;
    }
  });

  it("persists the last new-tab list choice when an older write is slow", async () => {
    P.startPick.value = "recent";
    P.startersHidden.value = false;
    S.history.value = [{ url: "https://recent.fixture.invalid/", title: "Recent page", visitedAt: 1, by: "you" }];
    S.bookmarks.value = addBookmark(emptyBookmarks(), { id: "kept", url: "https://kept.fixture.invalid/", title: "Kept page", at: 1 });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const persisted: unknown[] = [];
    const write = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value) => {
      if (key === P.START_PICK_KEY && value === "bookmarks") await held;
      store.set(key, value);
      if (key === P.START_PICK_KEY) persisted.push(value);
    });
    try {
      await mount();
      await act(() => must(btn("Bookmarks")).click());
      expect(q('section[aria-label="Bookmarks"]')?.textContent).toContain("Kept page");
      await act(() => must(btn("Recent")).click());
      expect(q('section[aria-label="Recently visited"]')?.textContent).toContain("Recent page");
      expect(write.mock.calls[0]?.slice(0, 2)).toEqual([P.START_PICK_KEY, "bookmarks"]);

      await act(async () => { release(); await held; });
      await vi.waitFor(() => expect(persisted).toHaveLength(2));
      expect(store.get(P.START_PICK_KEY)).toBe("recent");
      expect(persisted).toEqual(["bookmarks", "recent"]);
    } finally {
      release();
      write.mockRestore();
      P.startPick.value = null;
    }
  });

  it("shows a bookmarks file brought in from Mini on the Bookmarks page, and adds nothing by itself", async () => {
    P.broughtBookmarks.value = new File([CHROME], "bookmarks.html", { type: "text/html" });
    await act(async () => { render(<P.BookmarksPage onOpen={() => {}} />, root); });
    await flush();
    expect(P.broughtBookmarks.value).toBeNull();
    expect(S.bookmarks.value.items).toEqual([]);
    await importNow();
    expect(S.bookmarks.value.items.length).toBe(4);
  });

  it("imports a bookmarks file and announces the count", async () => {
    await mount();
    const input = q<HTMLInputElement>('input[type="file"]')!;
    expect(input.accept).toBe(".html,.htm,.json,.txt,.csv,text/html,application/json,text/plain");
    const file = new File([CHROME], "bookmarks.html", { type: "text/html" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    expect(S.bookmarks.value.items).toEqual([]);
    await importNow();
    expect(S.bookmarks.value.items.length).toBe(4);
    expect(S.bookmarks.value.folders.map((f) => f.name)).toEqual(["Work", "Recipes"]);
    await vi.waitFor(() => expect(q('.imp-status[aria-live="polite"]')!.textContent).toBe("Imported 4 bookmarks into 2 new folders"));
  });

  it("imports a Chrome Bookmarks file, and says so for a JSON file that is not one", async () => {
    await mount();
    const input = must(q<HTMLInputElement>('input[type="file"]'), "the file input");
    const choose = async (text: string, name: string) => {
      Object.defineProperty(input, "files", { value: [new File([text], name, { type: "application/json" })], configurable: true });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    };
    await choose('{"hello":"world"}', "notes.json");
    await flush();
    expect(q(".imp-status")?.textContent).toBe("No bookmarks or tabs found in that file");
    const chrome = JSON.stringify({ roots: { bookmark_bar: { type: "folder", name: "Bookmarks bar", children: [
      { type: "url", name: "Chrome one", url: "https://chrome-one.example/" },
      { type: "folder", name: "Trips", children: [{ type: "url", name: "Chrome two", url: "https://chrome-two.example/" }] },
    ] } } });
    await choose(chrome, "Bookmarks.json");
    await vi.waitFor(() => expect(dlgBtn("Import")).toBeTruthy());
    await importNow();
    expect(S.bookmarks.value.items.map((b) => b.title)).toEqual(["Chrome one", "Chrome two"]);
    expect(S.bookmarks.value.folders.map((f) => f.name)).toEqual(["Trips"]);
  });

  it("previews the file's folders first: an unticked folder stays out, Cancel imports nothing (ONB-18)", async () => {
    await mount();
    const input = must(q<HTMLInputElement>('input[type="file"]'), "the file input");
    const pick = async () => {
      Object.defineProperty(input, "files", { value: [new File([CHROME], "bookmarks.html")], configurable: true });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      await vi.waitFor(() => expect(dlgBtn("Import")).toBeTruthy());
    };
    await pick();
    await act(async () => { must(dlgBtn("Cancel"), "Cancel").click(); });
    await flush();
    expect(preview()).toBeNull();
    expect(q(".imp-status")?.textContent).toBe("Nothing imported");
    expect(S.bookmarks.value.items).toEqual([]);
    await pick();
    const rows = [...must(preview(), "the preview").querySelectorAll(".imp-tree label")].map((l) => l.textContent);
    expect(rows).toEqual(["Bookmarks bar 3", "Work 2", "Deep 1", "Other bookmarks 1", "Recipes 1"]);
    const recipes = must([...must(preview(), "the preview").querySelectorAll<HTMLLabelElement>(".imp-tree label")].find((l) => l.textContent?.startsWith("Recipes"))?.querySelector("input"), "the Recipes box");
    await act(async () => { recipes.click(); });
    await importNow();
    expect(preview()).toBeNull();
    expect(S.bookmarks.value.items.map((b) => b.title)).toEqual(["GitHub", "Linear & Co", "Deep link"]);
    expect(S.bookmarks.value.folders.map((f) => f.name)).toEqual(["Work"]);
    expect(q(".imp-status")?.textContent).toBe("Imported 3 bookmarks into 1 new folder");
  });

  it("says so when the file holds no bookmarks", async () => {
    await mount();
    const input = q<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [new File(["<p>hi</p>"], "x.html")], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    expect(q(".imp-status")!.textContent).toBe("No bookmarks or tabs found in that file");
    expect(S.bookmarks.value.items).toEqual([]);
  });

  it("in a private tab: a shield card and the address field, no suggestions or import", async () => {
    await mount(true);
    expect(q("h1")!.textContent).toBe("Private tab");
    expect(root.querySelector('section[aria-label="Private browsing"]')).toBeNull();
    await act(async () => { must(btn("What this means"), "disclosure").click(); });
    const shield = root.querySelector('section[aria-label="Private browsing"]')!;
    expect(shield).toBeTruthy();
    expect(shield.textContent).toContain("No history");
    expect(shield.textContent).toContain("Cookies cleared on close");
    expect(shield.textContent).toContain("Kept from the agent");
    expect(q("form.start-search.private")).toBeTruthy();
    expect(root.querySelector('section[aria-label="Suggested sites"]')).toBeNull();
    expect(btn("Import bookmarks or tabs…")).toBeUndefined();
    await type("example.org");
    expect(onOpen).toHaveBeenCalledWith("https://example.org/");
  });

  describe("open all and background open", () => {
    const folderOf = (n: number) => {
      S.bookmarks.value = { folders: [{ id: "f1", name: "Reading" }], items: Array.from({ length: n }, (_, i) => ({ id: `b${i}`, url: `https://p${i}.fixture.invalid/`, title: `Page ${i}`, folder: "f1", addedAt: i })) };
    };
    const showFolder = async () => { await act(() => { must([...root.querySelectorAll("nav button")].find(x => x.textContent?.includes("Reading")) as HTMLElement).click(); }); };
    const openAllBtn = () => [...root.querySelectorAll("button")].find(x => x.textContent?.trim().startsWith("Open all")) as HTMLButtonElement | undefined;
    const mount = async (bg: ReturnType<typeof vi.fn>) => { await act(() => { render(<P.BookmarksPage onOpen={onOpen} onOpenBackground={bg} />, root); }); };

    it("opens every page in a small folder in the background, each after the one before", async () => {
      folderOf(3);
      const bg = vi.fn(async (u: string, _after?: string) => `tab:${u}`);
      await mount(bg); await showFolder();
      await act(async () => { must(openAllBtn()).click(); });
      await vi.waitFor(() => expect(bg).toHaveBeenCalledTimes(3));
      expect(bg.mock.calls.map(c => c[0])).toEqual(["https://p0.fixture.invalid/", "https://p1.fixture.invalid/", "https://p2.fixture.invalid/"]);
      expect(bg.mock.calls.map(c => c[1])).toEqual([undefined, "tab:https://p0.fixture.invalid/", "tab:https://p1.fixture.invalid/"]);
      expect(onOpen).not.toHaveBeenCalled();
    });

    it("shows how many pages Open all opens and stays disabled until they are all open", async () => {
      folderOf(3);
      const releases: Array<() => void> = [];
      const bg = vi.fn((u: string, _after?: string) => new Promise<string>(resolve => { releases.push(() => resolve(`tab:${u}`)); }));
      await mount(bg); await showFolder();
      expect(must(openAllBtn()).textContent).toBe("Open all 3");
      expect(must(openAllBtn()).disabled).toBe(false);
      await act(async () => { must(openAllBtn()).click(); });
      await vi.waitFor(() => expect(bg).toHaveBeenCalledTimes(1));
      expect(must(openAllBtn()).disabled).toBe(true);
      await act(async () => { must(openAllBtn()).click(); });
      expect(bg).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 3; i++) { await vi.waitFor(() => expect(releases.length).toBe(i + 1)); await act(async () => { releases[i](); }); }
      await vi.waitFor(() => expect(must(openAllBtn()).disabled).toBe(false));
      expect(bg).toHaveBeenCalledTimes(3);
    });

    it.each(["unmounted", "another Bookmarks tab", "workspace changed and returned"] as const)(
      "ends an old Open all batch when its viewer is %s", async (change) => {
        folderOf(3);
        context.workspace = "fixture-main";
        let resolveFirst!: (id: string) => void;
        let rejectFirst!: (reason: Error) => void;
        const held = new Promise<string>((resolve, reject) => { resolveFirst = resolve; rejectFirst = reject; });
        const bg = vi.fn(async (u: string, _after?: string) => `tab:${u}`).mockReturnValueOnce(held);
        const view = (id: string) => <P.BookmarksPage onOpen={onOpen} onOpenBackground={bg} viewer={{ id, agent: false, private: false }} />;
        try {
          await act(() => { render(view("first"), root); });
          await showFolder();
          await act(() => { must(openAllBtn()).click(); });
          expect(bg).toHaveBeenCalledExactlyOnceWith("https://p0.fixture.invalid/", undefined);

          await act(async () => {
            if (change === "unmounted") render(null, root);
            else if (change === "another Bookmarks tab") render(view("second"), root);
            else {
              context.workspace = "fixture-other"; announceFrameContext();
              context.workspace = "fixture-main"; announceFrameContext();
            }
          });
          await act(async () => {
            if (change === "another Bookmarks tab") rejectFirst(new Error("Fixture delayed failure"));
            else resolveFirst("first-tab");
            await held.catch(() => {});
          });
          await flush();

          expect(bg).toHaveBeenCalledOnce();
          expect(q("[role=alert]")).toBeNull();
          if (change !== "unmounted") expect(must(openAllBtn()).disabled).toBe(false);
        } finally { resolveFirst("cleanup"); delete context.workspace; }
      },
    );

    it("re-enables Open all after a failed open and says so", async () => {
      folderOf(2);
      const bg = vi.fn(async () => { throw new Error("nope"); });
      await mount(bg); await showFolder();
      await act(async () => { must(openAllBtn()).click(); });
      await vi.waitFor(() => expect(q("[role=alert]")?.textContent).toContain("Couldn’t open every bookmark"));
      expect(must(openAllBtn()).disabled).toBe(false);
    });

    it("asks before opening a folder over the cap, then opens only the first 20", async () => {
      folderOf(25);
      const bg = vi.fn(async (u: string) => u);
      await mount(bg); await showFolder();
      await act(async () => { must(openAllBtn()).click(); });
      expect(bg).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain("Open 20 of 25 bookmarks?");
      await act(async () => { must([...document.body.querySelectorAll("button")].find(x => x.textContent === "Open 20") as HTMLElement).click(); });
      await vi.waitFor(() => expect(bg).toHaveBeenCalledTimes(20));
    });

    it("requires a fresh Open all review when the saved folder changes", async () => {
      folderOf(25);
      const bg = vi.fn(async (u: string) => u);
      await mount(bg); await showFolder();
      await act(async () => { must(openAllBtn()).click(); });
      expect(document.body.textContent).toContain("Open 20 of 25 bookmarks?");
      const reviewed = must([...document.body.querySelectorAll("button")].find(x => x.textContent === "Open 20") as HTMLElement);
      await act(async () => {
        const current = S.bookmarks.peek();
        S.bookmarks.value = { ...current, items: current.items.filter(x => x.url !== "https://p0.fixture.invalid/") };
        reviewed.click();
      });
      expect(bg).not.toHaveBeenCalled();
      expect(q("[role=alert]")?.textContent).toBe("This folder changed. Review Open all again before opening tabs.");
      await act(async () => { must(openAllBtn()).click(); });
      expect(document.body.textContent).toContain("Open 20 of 24 bookmarks?");
      await act(async () => { must([...document.body.querySelectorAll("button")].find(x => x.textContent === "Open 20") as HTMLElement).click(); });
      await vi.waitFor(() => expect(bg).toHaveBeenCalledTimes(20));
      expect(bg.mock.calls[0][0]).toBe("https://p1.fixture.invalid/");
    });

    it("opens nothing when the ask is cancelled", async () => {
      folderOf(25);
      const bg = vi.fn(async (u: string) => u);
      await mount(bg); await showFolder();
      await act(async () => { must(openAllBtn()).click(); });
      await act(async () => { must([...document.body.querySelectorAll("button")].find(x => x.textContent === "Cancel") as HTMLElement).click(); });
      expect(bg).not.toHaveBeenCalled();
      expect(document.body.textContent).not.toContain("Open 20 of 25");
    });

    it("shows no Open all on All bookmarks or without a background opener", async () => {
      folderOf(2);
      await mount(vi.fn(async (u: string) => u));
      expect(openAllBtn()).toBeUndefined();
      await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
      await showFolder();
      expect(openAllBtn()).toBeUndefined();
    });

    describe("open as a group", () => {
      const groupBtn = () => [...root.querySelectorAll("button")].find(x => x.textContent?.trim() === "Open as a group") as HTMLButtonElement | undefined;
      const mountGroup = async (og: ReturnType<typeof vi.fn> | undefined, bg: ReturnType<typeof vi.fn> | undefined = vi.fn(async (u: string) => u)) => {
        await act(() => { render(<P.BookmarksPage onOpen={onOpen} onOpenBackground={bg} onOpenGroup={og} />, root); });
      };
      const okGroup = () => vi.fn(async (name: string, urls: string[]) => ({ opened: urls.length, name }));

      it("offers a second button for a folder of two or more pages and opens them as one group named after the folder", async () => {
        folderOf(3);
        const og = okGroup();
        await mountGroup(og); await showFolder();
        expect(must(openAllBtn()).textContent).toBe("Open all 3");
        await act(async () => { must(groupBtn()).click(); });
        await vi.waitFor(() => expect(og).toHaveBeenCalledTimes(1));
        expect(og).toHaveBeenCalledWith("Reading", ["https://p0.fixture.invalid/", "https://p1.fixture.invalid/", "https://p2.fixture.invalid/"]);
        await vi.waitFor(() => expect(root.textContent).toContain("Opened 3 tabs as a group “Reading”"));
        expect(onOpen).not.toHaveBeenCalled();
      });

      it("drops the group status when Open all runs afterwards", async () => {
        folderOf(3);
        await mountGroup(okGroup()); await showFolder();
        await act(async () => { must(groupBtn()).click(); });
        await vi.waitFor(() => expect(root.textContent).toContain("Opened 3 tabs as a group"));
        await act(async () => { must(openAllBtn()).click(); });
        await vi.waitFor(() => expect(root.textContent).not.toContain("Opened 3 tabs as a group"));
      });

      it("says which name the group got when the folder name was taken", async () => {
        folderOf(2);
        const og = vi.fn(async (_n: string, urls: string[]) => ({ opened: urls.length, name: "Reading 2" }));
        await mountGroup(og); await showFolder();
        await act(async () => { must(groupBtn()).click(); });
        await vi.waitFor(() => expect(root.textContent).toContain("as a group “Reading 2”"));
      });

      it("is not offered for a one-page folder", async () => {
        folderOf(1);
        await mountGroup(okGroup()); await showFolder();
        expect(groupBtn()).toBeUndefined();
      });

      it("is not offered on All bookmarks or without a group opener", async () => {
        folderOf(3);
        await mountGroup(okGroup());
        expect(groupBtn()).toBeUndefined();
        await showFolder();
        expect(groupBtn()).toBeDefined();
        await act(() => { render(<P.BookmarksPage onOpen={onOpen} onOpenBackground={vi.fn(async (u: string) => u)} />, root); });
        expect(groupBtn()).toBeUndefined();
      });

      it("hides the button while a search is typed", async () => {
        folderOf(3);
        await mountGroup(okGroup()); await showFolder();
        expect(groupBtn()).toBeDefined();
        const box = must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'));
        await act(async () => { box.value = "page"; box.dispatchEvent(new Event("input", { bubbles: true })); });
        expect(groupBtn()).toBeUndefined();
      });

      it("asks first for a folder of more than 20 pages and then opens the first 20 as a group", async () => {
        folderOf(25);
        const og = okGroup();
        await mountGroup(og); await showFolder();
        await act(async () => { must(groupBtn()).click(); });
        expect(og).not.toHaveBeenCalled();
        expect(document.body.textContent).toContain("Open 20 of 25 bookmarks as a group?");
        await act(async () => { must([...document.body.querySelectorAll("button")].find(x => x.textContent === "Open 20") as HTMLElement).click(); });
        await vi.waitFor(() => expect(og).toHaveBeenCalledTimes(1));
        expect(og.mock.calls[0][1]).toHaveLength(20);
        expect(og.mock.calls[0][1][0]).toBe("https://p0.fixture.invalid/");
      });

      it("opens nothing when the ask is cancelled", async () => {
        folderOf(25);
        const og = okGroup();
        await mountGroup(og); await showFolder();
        await act(async () => { must(groupBtn()).click(); });
        await act(async () => { must([...document.body.querySelectorAll("button")].find(x => x.textContent === "Cancel") as HTMLElement).click(); });
        expect(og).not.toHaveBeenCalled();
      });

      it("asks for a fresh review when the folder changed while the ask was open", async () => {
        folderOf(25);
        const og = okGroup();
        await mountGroup(og); await showFolder();
        await act(async () => { must(groupBtn()).click(); });
        await act(async () => {
          const current = S.bookmarks.peek();
          S.bookmarks.value = { ...current, items: current.items.filter(x => x.url !== "https://p0.fixture.invalid/") };
          must([...document.body.querySelectorAll("button")].find(x => x.textContent === "Open 20") as HTMLElement).click();
        });
        expect(og).not.toHaveBeenCalled();
        expect(q("[role=alert]")?.textContent).toBe("This folder changed. Review Open as a group again before opening tabs.");
      });

      it("says so and lets the person try again when opening fails", async () => {
        folderOf(3);
        const og = vi.fn(async () => { throw new Error("write failed"); });
        await mountGroup(og); await showFolder();
        await act(async () => { must(groupBtn()).click(); });
        await vi.waitFor(() => expect(q("[role=alert]")?.textContent).toContain("Could not open this folder as a group"));
        expect(must(groupBtn()).disabled).toBe(false);
        expect(must(openAllBtn()).disabled).toBe(false);
      });

      it("says so when no page could be opened", async () => {
        folderOf(3);
        const og = vi.fn(async () => ({ opened: 0, name: "" }));
        await mountGroup(og); await showFolder();
        await act(async () => { must(groupBtn()).click(); });
        await vi.waitFor(() => expect(q("[role=alert]")?.textContent).toContain("Nothing opened"));
        expect(root.textContent).not.toContain("tabs as a group");
      });

      it("keeps both buttons off while the group opens, so a second press opens nothing more", async () => {
        folderOf(3);
        let release: () => void = () => {};
        const og = vi.fn((_n: string, urls: string[]) => new Promise<{ opened: number; name: string }>(r => { release = () => r({ opened: urls.length, name: "Reading" }); }));
        const bg = vi.fn(async (u: string) => u);
        await mountGroup(og, bg); await showFolder();
        await act(async () => { must(groupBtn()).click(); });
        await vi.waitFor(() => expect(og).toHaveBeenCalledTimes(1));
        expect(must(groupBtn()).disabled).toBe(true);
        expect(must(openAllBtn()).disabled).toBe(true);
        await act(async () => { must(groupBtn()).click(); must(openAllBtn()).click(); });
        expect(og).toHaveBeenCalledTimes(1);
        expect(bg).not.toHaveBeenCalled();
        await act(async () => { release(); });
        await vi.waitFor(() => expect(must(groupBtn()).disabled).toBe(false));
      });
    });

    it("middle-click opens one bookmark in the background and not in the current tab", async () => {
      folderOf(2);
      const bg = vi.fn(async (u: string) => u);
      await mount(bg);
      const row = must(q<HTMLElement>('[data-bookmark-id="b1"]'));
      await act(async () => { row.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true })); });
      expect(bg).toHaveBeenCalledWith("https://p1.fixture.invalid/");
      expect(onOpen).not.toHaveBeenCalled();
    });

    describe("a modified click on a bookmark", () => {
      const row = () => must(q<HTMLElement>('[data-bookmark-id="b1"]'));
      const clickRow = (init: MouseEventInit) => act(async () => { row().dispatchEvent(new MouseEvent("click", { button: 0, bubbles: true, cancelable: true, ...init })); });
      const mountWays = async (bg: ReturnType<typeof vi.fn>, beside: ReturnType<typeof vi.fn>) => {
        await act(() => { render(<P.BookmarksPage onOpen={onOpen} onOpenBackground={bg} onOpenBeside={beside} />, root); });
      };

      it.each([["Cmd", { metaKey: true }], ["Ctrl", { ctrlKey: true }]])("%s-click opens it in a new tab behind this one and leaves this tab alone", async (_name, init) => {
        folderOf(2);
        const bg = vi.fn(async (u: string) => u), beside = vi.fn();
        await mountWays(bg, beside);
        await clickRow(init);
        expect(bg).toHaveBeenCalledExactlyOnceWith("https://p1.fixture.invalid/");
        expect(beside).not.toHaveBeenCalled();
        expect(onOpen).not.toHaveBeenCalled();
      });

      it("Option-click opens it beside this tab, and a plain click still opens it here", async () => {
        folderOf(2);
        const bg = vi.fn(async (u: string) => u), beside = vi.fn();
        await mountWays(bg, beside);
        await clickRow({ altKey: true });
        expect(beside).toHaveBeenCalledExactlyOnceWith("https://p1.fixture.invalid/");
        expect(bg).not.toHaveBeenCalled();
        expect(onOpen).not.toHaveBeenCalled();
        await clickRow({});
        expect(onOpen).toHaveBeenCalledExactlyOnceWith("https://p1.fixture.invalid/");
        expect(beside).toHaveBeenCalledTimes(1);
      });

      it("says what they do in the row's hover text, and only for what this page can do", async () => {
        folderOf(2);
        await mountWays(vi.fn(async (u: string) => u), vi.fn());
        expect(row().title).toMatch(/^https:\/\/p1\.fixture\.invalid\/\n(?:Cmd- or )?Ctrl-click opens it in a new tab behind this one\. (?:Option|Alt)-click opens it beside this tab\.$/);
        await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
        expect(row().title).toBe("https://p1.fixture.invalid/");
      });

      it("opens it here as before when the page has no way to open another tab", async () => {
        folderOf(2);
        await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
        await clickRow({ metaKey: true });
        await clickRow({ altKey: true });
        expect(onOpen.mock.calls).toEqual([["https://p1.fixture.invalid/"], ["https://p1.fixture.invalid/"]]);
      });

      it("says so when the new tab could not be opened", async () => {
        folderOf(2);
        await mountWays(vi.fn(async () => { throw new Error("no tab"); }), vi.fn());
        await clickRow({ metaKey: true });
        await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Could not open that bookmark in the background."));
      });
    });
  });

  it("keeps the new folder name in the field until one bookmark write is confirmed", async () => {
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const input = q<HTMLInputElement>('input[placeholder="New folder"]')!;
    await act(() => { input.value = "Research backlog"; input.dispatchEvent(new Event("input", { bubbles:true })); });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const originalSet = mini.kv.set;
    const saving = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value) => { await gate; await originalSet(key, value); });
    try {
      const add = byLabel("Add folder")!;
      await act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true }));
        add.click();
      });
      await vi.waitFor(() => expect(saving).toHaveBeenCalledTimes(1));
      expect(input.value).toBe("Research backlog");
      expect(byLabel("Delete folder Research backlog")).toBeNull();
    } finally {
      await act(async () => { release(); await gate; });
      saving.mockRestore();
    }
    await vi.waitFor(() => expect(input.value).toBe(""));
    expect(byLabel("Delete folder Research backlog")).not.toBeNull();
    expect(S.bookmarks.value.folders).toHaveLength(1);
  });

  it("uses the current bookmark-folder name and preserves typing for the next folder", async () => {
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const input = q<HTMLInputElement>('input[placeholder="New folder"]');
    const add = byLabel("Add folder");
    if (!input || !add) throw new Error("Missing bookmark-folder controls");
    const type = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => type("Old folder name"));
    await act(() => { type(" "); add.click(); });
    expect(S.bookmarks.value.folders).toEqual([]);
    await act(() => type("Obsolete name"));
    await act(() => { type("Reviewed name"); add.click(); type("Next folder"); add.click(); });
    await vi.waitFor(() => expect(S.bookmarks.value.folders.map(x => x.name)).toEqual(["Reviewed name"]));
    expect(input.value).toBe("Next folder");
    await act(() => add.click());
    await vi.waitFor(() => expect(S.bookmarks.value.folders.map(x => x.name).sort()).toEqual(["Next folder", "Reviewed name"]));
  });

  it("does not create a bookmark folder until the input method has finished its name", async () => {
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const input = must(q<HTMLInputElement>('input[placeholder="New folder"]'));
    const add = must(byLabel("Add folder"));
    const write = vi.spyOn(mini.kv, "set").mockClear();
    const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
    try {
      await act(() => { input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); type("こう"); });
      await act(async () => { add.click(); });
      await flush();
      expect(S.bookmarks.value.folders.map(f => f.name)).toEqual([]);
      expect(write).not.toHaveBeenCalled();
      await act(() => { input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); type("航路"); });
      await act(async () => { add.click(); });
      await vi.waitFor(() => expect(S.bookmarks.value.folders.map(f => f.name)).toEqual(["航路"]));
      expect(write).toHaveBeenCalledTimes(1);
    } finally { write.mockRestore(); }
  });

  it.each(["Enter", "Add folder"] as const)("uses the completed folder name when %s arrives before the final input event", async action => {
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const input = must(q<HTMLInputElement>('input[placeholder="New folder"]'));
    const add = must(byLabel("Add folder"));
    const write = vi.spyOn(mini.kv, "set").mockClear();
    try {
      await act(() => {
        input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input.value = "こうろ";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(write).not.toHaveBeenCalled();

      await act(() => {
        input.value = "航路";
        input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        if (action === "Enter") input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        else add.click();
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(S.bookmarks.value.folders).toHaveLength(1));
      expect(S.bookmarks.value.folders.map(f => f.name)).toEqual(["航路"]);
      await vi.waitFor(() => expect(input.value).toBe(""));
      expect(write).toHaveBeenCalledTimes(1);
    } finally { write.mockRestore(); }
  });

  it("does not show a folder that failed to save and lets the user retry its name", async () => {
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const input = q<HTMLInputElement>('input[placeholder="New folder"]')!;
    await act(() => { input.value = "Retry this folder"; input.dispatchEvent(new Event("input", { bubbles:true })); });
    const saving = vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("Write denied"));
    try {
      await act(() => byLabel("Add folder")!.click());
      await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Couldn’t save the folder"));
      expect(S.bookmarks.value.folders).toEqual([]);
      expect(input.value).toBe("Retry this folder");
      expect(byLabel("Delete folder Retry this folder")).toBeNull();
      await act(() => byLabel("Add folder")!.click());
      await vi.waitFor(() => expect(byLabel("Delete folder Retry this folder")).not.toBeNull());
      expect(input.value).toBe("");
      expect(saving).toHaveBeenCalledTimes(2);
    } finally { saving.mockRestore(); }
  });

  it("keeps the folder draft and refuses to overwrite a partial saved bookmark list", async () => {
    const key = "browser.bookmarks";
    const known = { id: "existing-bookmark", url: "https://saved.fixture.invalid/", title: "Saved bookmark", folder: null, addedAt: 1 };
    const partial = { folders: [], items: [known, { id: "unreadable-bookmark", savedFormat: "newer" }] };
    store.set(key, partial);
    S.bookmarks.value = { folders: [], items: [known] };
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const input = must(q<HTMLInputElement>('input[placeholder="New folder"]'));
    const writes = vi.spyOn(mini.kv, "set");
    try {
      await act(() => {
        input.value = "Keep this folder draft";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const add = must(byLabel("Add folder"));
      await act(() => add.click());
      await vi.waitFor(() => expect(q('[role="alert"]') || byLabel("Delete folder Keep this folder draft")).toBeTruthy());
      expect(store.get(key)).toEqual(partial);
      expect(writes).not.toHaveBeenCalled();
      expect(input.value).toBe("Keep this folder draft");
      expect(byLabel("Delete folder Keep this folder draft")).toBeNull();

      store.set(key, { folders: [], items: [known] });
      await act(() => add.click());
      await vi.waitFor(() => expect(byLabel("Delete folder Keep this folder draft")).not.toBeNull());
      expect(input.value).toBe("");
      expect(writes).toHaveBeenCalledTimes(1);
      expect(store.get(key)).toMatchObject({ items: [known], folders: [{ name: "Keep this folder draft" }] });
    } finally { writes.mockRestore(); }
  });

  it("keeps the selected bookmark folder until deletion is saved", async () => {
    const saved = {
      folders:[{ id:"folder1", name:"Current folder" }, { id:"folder2", name:"Other folder" }],
      items:[{ id:"stay", url:"https://stay.example/", title:"Keep this bookmark", folder:"folder1", addedAt:1 }],
    };
    S.bookmarks.value = saved;
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const nav = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('nav[aria-label="Folders"] button')]
      .find(b => b.querySelector(".t")?.textContent === name)!;
    await act(() => nav("Current folder").click());
    await mini.kv.set("browser.bookmarks", saved);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const originalSet = mini.kv.set;
    const saving = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value) => { await gate; await originalSet(key, value); });
    try {
      await act(() => { const remove = byLabel("Delete folder Current folder")!; remove.click(); remove.click(); });
      await vi.waitFor(() => expect(saving).toHaveBeenCalledTimes(1));
      expect(nav("Current folder").getAttribute("aria-current")).toBe("page");
      await act(() => nav("Other folder").click());
    } finally {
      await act(async () => { release(); await gate; });
      saving.mockRestore();
    }
    await vi.waitFor(() => expect(byLabel("Delete folder Current folder")).toBeNull());
    expect(nav("Other folder").getAttribute("aria-current")).toBe("page");
    expect(S.bookmarks.value.items).toMatchObject([{ id:"stay", folder:null }]);
  });

  it("does not leave a selected bookmark folder when deletion fails", async () => {
    const saved = { folders:[{ id:"folder1", name:"Current folder" }], items:[] };
    S.bookmarks.value = saved;
    await mini.kv.set("browser.bookmarks", saved);
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const folder = [...root.querySelectorAll<HTMLButtonElement>('nav button')].find(b => b.querySelector(".t")?.textContent === "Current folder")!;
    await act(() => folder.click());
    const saving = vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("Could not write"));
    try {
      await act(() => byLabel("Delete folder Current folder")!.click());
      await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Couldn’t delete the folder"));
      expect(folder.getAttribute("aria-current")).toBe("page");
      expect(S.bookmarks.value).toEqual(saved);
      expect(saving).toHaveBeenCalledTimes(1);
    } finally { saving.mockRestore(); }
  });

  it("keeps a bookmark visible while removal is pending and preserves it on refusal", async () => {
    const saved = { folders: [], items: [{ id: "bookmark", url: "https://fixture.test/stay", title: "Fixture bookmark", folder: null, addedAt: 1 }] };
    S.bookmarks.value = saved;
    await mini.kv.set("browser.bookmarks", saved);
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    let refuse!: (error: Error) => void;
    const held = new Promise<void>((_, reject) => { refuse = reject; });
    const write = vi.spyOn(mini.kv, "set").mockReturnValueOnce(held);
    const remove = () => byLabel("Remove bookmark Fixture bookmark") as HTMLButtonElement | null;
    try {
      const savedControl = must(remove(), "Remove bookmark");
      await act(() => { savedControl.click(); savedControl.click(); });
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      expect(remove()?.disabled).toBe(true);
      expect(S.bookmarks.value).toEqual(saved);
      await act(async () => { refuse(new Error("Fixture refused the write")); await held.catch(() => {}); });
      await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Couldn’t remove the bookmark"));
      expect(S.bookmarks.value).toEqual(saved);
      expect(remove()?.disabled).toBe(false);

      await act(() => must(remove(), "Remove bookmark").click());
      await vi.waitFor(() => expect(remove()).toBeNull());
      expect(write).toHaveBeenCalledTimes(2);
      expect(S.bookmarks.value.items).toEqual([]);
    } finally { refuse(new Error("Cleanup")); void held.catch(() => {}); write.mockRestore(); }
  });

  describe("removing a bookmark, and a bookmark's own menu", () => {
    const three = () => ({
      folders: [{ id: "f1", name: "Reading" }],
      items: [
        { id: "b0", url: "https://zero.test/", title: "Zero", folder: null, addedAt: 1 },
        { id: "b1", url: "https://one.test/", title: "One", folder: "f1", addedAt: 2 },
        { id: "b2", url: "https://two.test/", title: "Two", folder: null, addedAt: 3 },
      ],
    });
    const seedThree = async () => { const saved = three(); S.bookmarks.value = saved; await mini.kv.set("browser.bookmarks", saved); return saved; };
    const status = () => [...root.querySelectorAll('[role="status"]')].map((x) => x.textContent).join(" ");
    const menuItem = (text: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.includes(text));
    const clipboard = (writeText: (t: string) => Promise<void>) => Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    afterEach(() => { Reflect.deleteProperty(navigator, "clipboard"); vi.mocked(mini.ui.toast).mockClear(); });

    it("offers Undo after Remove, and Undo puts the bookmark back in its place and folder", async () => {
      const saved = await seedThree();
      await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
      await act(() => must(byLabel("Remove bookmark One"), "remove").click());
      await vi.waitFor(() => expect(S.bookmarks.value.items.map((x) => x.id)).toEqual(["b0", "b2"]));
      await vi.waitFor(() => expect(status()).toContain("Removed “One”."));
      await act(() => must(btn("Undo"), "Undo").click());
      await vi.waitFor(() => expect(S.bookmarks.value).toEqual(saved));
      expect(status()).not.toContain("Removed");
      expect(await mini.kv.get("browser.bookmarks")).toEqual(saved);
    });

    it("keeps Undo, and says so, when putting the bookmark back is refused", async () => {
      await seedThree();
      await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
      await act(() => must(byLabel("Remove bookmark Zero"), "remove").click());
      await vi.waitFor(() => expect(status()).toContain("Removed “Zero”."));
      const write = vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("Fixture refused the write"));
      try {
        await act(() => must(btn("Undo"), "Undo").click());
        await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Could not bring the bookmark back"));
        expect(S.bookmarks.value.items.map((x) => x.id)).toEqual(["b1", "b2"]);
        expect(btn("Undo")).toBeDefined();
      } finally { write.mockRestore(); }
      await act(() => must(btn("Undo"), "Undo").click());
      await vi.waitFor(() => expect(S.bookmarks.value.items.map((x) => x.id)).toEqual(["b0", "b1", "b2"]));
    });

    it("lets go of Undo when the page is saved again meanwhile, without a second copy", async () => {
      await seedThree();
      await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
      await act(() => must(byLabel("Remove bookmark Two"), "remove").click());
      await vi.waitFor(() => expect(status()).toContain("Removed “Two”."));
      await S.mutateBookmarks((s) => addBookmark(s, { id: "again", url: "https://two.test/", title: "Two again", at: 9 }));
      await act(() => must(btn("Undo"), "Undo").click());
      await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("That page is already in your bookmarks."));
      expect(S.bookmarks.value.items.filter((x) => x.url === "https://two.test/").map((x) => x.id)).toEqual(["again"]);
      expect(btn("Undo")).toBeUndefined();
    });

    it("right-click opens the bookmark's menu: new tab, beside this tab, and copy address", async () => {
      await seedThree();
      const bg = vi.fn(async (u: string) => u), beside = vi.fn();
      const written: string[] = [];
      clipboard(async (t) => { written.push(t); });
      await act(() => { render(<P.BookmarksPage onOpen={onOpen} onOpenBackground={bg} onOpenBeside={beside} />, root); });
      const open = async (id: string) => {
        const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 });
        await act(async () => { must(q<HTMLElement>(`[data-bookmark-id="${id}"]`), id).dispatchEvent(ev); });
        expect(ev.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(menuItem("Copy address")).toBeDefined());
      };
      await open("b0");
      expect([...document.body.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent)).toEqual(["Open in new tab", "Open beside this tab", "Copy address"]);
      await act(async () => must(menuItem("Open in new tab")).click());
      expect(bg).toHaveBeenCalledExactlyOnceWith("https://zero.test/");
      await vi.waitFor(() => expect(menuItem("Copy address")).toBeUndefined());
      await open("b1");
      await act(async () => must(menuItem("Open beside this tab")).click());
      expect(beside).toHaveBeenCalledExactlyOnceWith("https://one.test/");
      await open("b2");
      await act(async () => must(menuItem("Copy address")).click());
      await vi.waitFor(() => expect(written).toEqual(["https://two.test/"]));
      expect(mini.ui.toast).toHaveBeenCalledWith("Address copied");
      expect(onOpen).not.toHaveBeenCalled();
    });

    it("reaches the same menu from the row's More button, with Copy address alone where the page opens no other tab", async () => {
      await seedThree();
      const written: string[] = [];
      clipboard(async (t) => { written.push(t); });
      await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
      const more = must(byLabel("More for One"), "More");
      await act(async () => more.click());
      await vi.waitFor(() => expect(menuItem("Copy address")).toBeDefined());
      expect([...document.body.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent)).toEqual(["Copy address"]);
      await act(async () => must(menuItem("Copy address")).click());
      await vi.waitFor(() => expect(written).toEqual(["https://one.test/"]));
      expect(document.activeElement).toBe(more);
    });

    it("says so, in plain words, when the address cannot be copied", async () => {
      await seedThree();
      clipboard(async () => { throw new Error("refused"); });
      const exec = document.execCommand;
      document.execCommand = () => false;
      const toastError = vi.fn();
      Object.assign(mini.ui, { toastError });
      try {
        await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
        await act(async () => must(byLabel("More for Zero"), "More").click());
        await vi.waitFor(() => expect(menuItem("Copy address")).toBeDefined());
        await act(async () => must(menuItem("Copy address")).click());
        await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not copy the address"));
        expect(mini.ui.toast).not.toHaveBeenCalled();
      } finally { document.execCommand = exec; Reflect.deleteProperty(mini.ui, "toastError"); }
    });
  });

  it("with nothing saved, leads with the import and offers no search; with bookmarks the search is back", async () => {
    S.bookmarks.value = { folders: [], items: [] };
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const search = () => q('input[placeholder="Search bookmarks"]');
    expect(root.textContent).toContain("No bookmarks yet");
    expect(search()).toBeNull();
    expect(btn("Import bookmarks or tabs…")?.className).toContain("primary");
    const name = "Home and garden ideas for next year";
    await act(() => { S.bookmarks.value = { folders: [{ id: "f1", name }], items: [{ id: "b1", url: "https://a.example/", title: "A", folder: null, addedAt: 1 }] }; });
    expect(search()).not.toBeNull();
    expect(btn("Import bookmarks or tabs…")?.className).not.toContain("primary");
    // A folder's name is cut in the narrow list, so pointing at it says it whole.
    expect([...root.querySelectorAll<HTMLElement>(".bm-folders button.row")].map((b) => b.title)).toContain(name);
  });

  it("puts Import bookmarks or tabs… in the Bookmarks page header", async () => {
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    expect(btn("Import bookmarks or tabs…")).toBeTruthy();
  });
});

describe("importSummary", () => {
  it("counts in words a person reads", () => {
    expect(P.importSummary(24, 0, 0, 0)).toBe("Imported 24 bookmarks");
    expect(P.importSummary(1, 1, 0, 0)).toBe("Imported 1 bookmark into 1 new folder");
    expect(P.importSummary(0, 0, 5, 0)).toBe("Those bookmarks are already here");
    expect(P.importSummary(1000, 0, 0, 20)).toBe("Imported 1,000 bookmarks · 20 more skipped (limit 1,000)");
  });
});

it("finishes the selected bookmarks import before accepting another file", async () => {
  await mount();
  let finish!: (html: string) => void;
  const held = new Promise<string>(resolve => { finish = resolve; });
  const first = new File([], "first.html");
  const second = new File(['<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://fixture.test/second">Second</A></DL>'], "second.html");
  const readFirst = vi.spyOn(first, "text").mockReturnValue(held);
  const readSecond = vi.spyOn(second, "text");
  const input = q<HTMLInputElement>('input[type="file"]')!;
  const pick = (file: File) => {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  try {
    await act(() => { pick(first); pick(second); });
    expect(readFirst).toHaveBeenCalledTimes(1);
    expect(readSecond).not.toHaveBeenCalled();
    expect(btn("Import bookmarks or tabs…")?.disabled).toBe(true);
    expect(q(".imp-status")?.textContent).toBe("Reading the file…");
    expect(S.bookmarks.value.items).toEqual([]);
  } finally { await act(async () => { finish(CHROME); await held; }); }
  // While the preview waits for an answer, another file is not read either.
  await vi.waitFor(() => expect(dlgBtn("Import")).toBeTruthy());
  await act(() => { pick(second); });
  expect(readSecond).not.toHaveBeenCalled();
  await importNow();
  await vi.waitFor(() => expect(q(".imp-status")?.textContent).toBe("Imported 4 bookmarks into 2 new folders"));
  expect(S.bookmarks.value.items.some(row => row.url === "https://fixture.test/second")).toBe(false);
  await act(() => { pick(second); });
  await importNow();
  await vi.waitFor(() => expect(S.bookmarks.value.items.some(row => row.url === "https://fixture.test/second")).toBe(true));
  expect(readSecond).toHaveBeenCalledTimes(1);
});

it.each(["unread file", "open review", "switch back"] as const)("keeps the bookmark import in the workspace that chose it (%s)", async (phase) => {
  context.workspace = "first";
  const listeners = new Set<() => void>();
  const changed = () => { for (const notify of listeners) notify(); };
  const subscribe = vi.spyOn(mini, "on").mockImplementation((name, callback) => {
    if (name !== "context") return () => {};
    const listener = () => callback(context as never);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  });
  await mount();
  const storageKey = "browser.bookmarks";
  const input = must(q<HTMLInputElement>('input[type="file"]'));
  const pick = (file: File) => {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  let finish!: (html: string) => void;
  const reading = new Promise<string>(resolve => { finish = resolve; });
  const old = new File([CHROME], "first.html");
  if (phase !== "open review") vi.spyOn(old, "text").mockReturnValue(reading);
  await act(() => { pick(old); });
  const oldImport = phase === "open review"
    ? await vi.waitFor(() => must(dlgBtn("Import"), "old import review"))
    : undefined;
  const destination = addBookmark(emptyBookmarks(), { id: "existing", title: "Keep me", url: "https://existing.invalid/", at: 1 });
  store.set(storageKey, destination);
  const write = vi.spyOn(mini.kv, "set");
  try {
    await act(async () => {
      context.workspace = "second";
      if (phase === "switch back") { changed(); context.workspace = "first"; changed(); }
      oldImport?.click();
      finish(CHROME);
    });
    await flush();
    expect(write).not.toHaveBeenCalled();
    expect(store.get(storageKey)).toEqual(destination);
    expect(dlgBtn("Import")).toBeUndefined();
    expect(q(".imp-status")?.textContent).toContain("Choose the bookmark file again");
    const current = new File(['<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://fixture.invalid/new">New</A></DL>'], "second.html");
    await act(() => { pick(current); });
    await importNow();
    expect(S.bookmarks.value.items.map(row => row.url).sort()).toEqual(["https://existing.invalid/", "https://fixture.invalid/new"]);
  } finally { write.mockRestore(); subscribe.mockRestore(); }
});

it("does not overwrite saved bookmarks from the cached list when storage cannot be read", async () => {
  const key = "browser.bookmarks";
  const saved = { folders: [], items: [{ id: "other-pane", url: "https://fixture.test/keep", title: "Another pane saved this", folder: null, addedAt: 1 }] };
  await mini.kv.set(key, saved);
  await mount();
  const read = mini.kv.get.bind(mini.kv);
  const spy = vi.spyOn(mini.kv, "get").mockImplementation((k, scope) => {
    if (k === key) return Promise.reject(new Error("Fixture could not read bookmarks"));
    return read(k, scope);
  });
  try {
    const input = q<HTMLInputElement>('input[type="file"]')!;
    const file = new File([CHROME], "bookmarks.html");
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(dlgBtn("Import")).toBeTruthy());
    const recipes = must([...must(preview(), "the preview").querySelectorAll<HTMLLabelElement>(".imp-tree label")]
      .find(l => l.textContent?.startsWith("Recipes"))?.querySelector("input"), "the Recipes box");
    await act(() => recipes.click());
    await importNow();
    await vi.waitFor(() => expect(preview()?.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t confirm the bookmark import"));
    expect(store.get(key)).toEqual(saved);
    expect(recipes.checked).toBe(false);
    expect(btn("Import bookmarks or tabs…")?.disabled).toBe(true);
    spy.mockRestore();
    await importNow();
    expect(preview()).toBeNull();
    expect(S.bookmarks.value.items.map(b => b.title)).toEqual(["Another pane saved this", "GitHub", "Linear & Co", "Deep link"]);
  } finally { spy.mockRestore(); }
});

it("does not duplicate bookmark writes when the import saved but its reply was lost", async () => {
  await mount();
  const key = "browser.bookmarks";
  const write = mini.kv.set.bind(mini.kv);
  let attempts = 0;
  const spy = vi.spyOn(mini.kv, "set").mockImplementation(async (k, value) => {
    await write(k, value);
    if (k === key && ++attempts === 1) throw new Error("The bookmark save reply was lost.");
  });
  try {
    const input = must(q<HTMLInputElement>('input[type="file"]'), "bookmark import file input");
    Object.defineProperty(input, "files", { value: [new File([CHROME], "bookmarks.html")], configurable: true });
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await importNow();
    await vi.waitFor(() => expect(preview()?.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t confirm"));
    const saved = JSON.stringify(store.get(key));
    expect(JSON.parse(saved).items).toHaveLength(4);
    await importNow();
    expect(preview()).toBeNull();
    expect(attempts).toBe(1);
    expect(JSON.stringify(store.get(key))).toBe(saved);
    expect(q(".imp-status")?.textContent).toContain("already here");
  } finally { spy.mockRestore(); }
});

it("reports bookmarks already saved by another view without rewriting them", async () => {
  await mount();
  const url = "https://fixture.test/saved";
  const saved = { folders: [], items: [{ id: "other-view", url, title: "Already saved", folder: null, addedAt: 1 }] };
  store.set("browser.bookmarks", saved);
  expect(S.bookmarks.value.items).toEqual([]);
  const write = vi.spyOn(mini.kv, "set");
  try {
    const input = q<HTMLInputElement>('input[type="file"]')!;
    const file = new File([`<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="${url}">Import title</A></DL>`], "bookmarks.html");
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await importNow();
    await vi.waitFor(() => expect(q(".imp-status")?.textContent).toBe("Those bookmarks are already here"));
    expect(write.mock.calls.filter(([key]) => key === "browser.bookmarks")).toEqual([]);
    expect(store.get("browser.bookmarks")).toEqual(saved);
    expect(S.bookmarks.value).toEqual(saved);
  } finally { write.mockRestore(); }
});

it("merges an import with a bookmark saved after the first storage read", async () => {
  useAtomicBookmarks = true;
  const key = "browser.bookmarks";
  const concurrent = { folders: [], items: [{ id: "other-view", url: "https://fixture.test/keep", title: "Saved by another view", folder: null, addedAt: 1 }] };
  const read = mini.kv.get.bind(mini.kv);
  let competingWrite = false;
  const spy = vi.spyOn(mini.kv, "get").mockImplementation(async (k, scope) => {
    const before = await read(k, scope);
    if (k === key && !competingWrite) {
      competingWrite = true;
      store.set(key, concurrent);
    }
    return before;
  });
  try {
    await mount();
    const input = must(q<HTMLInputElement>('input[type="file"]'), "the file input");
    Object.defineProperty(input, "files", { value: [new File([CHROME], "bookmarks.html")], configurable: true });
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await importNow();
    await vi.waitFor(() => expect(q(".imp-status")?.textContent).toBe("Imported 4 bookmarks into 2 new folders"));
    expect(S.bookmarks.value.items).toHaveLength(5);
    expect(S.bookmarks.value.items).toContainEqual(concurrent.items[0]);
  } finally { useAtomicBookmarks = false; spy.mockRestore(); }
});

it("does not move a bookmark into a folder another view already deleted", async () => {
  const key = "browser.bookmarks";
  const bookmark = { id: "fixture-bookmark", url: "https://fixture.test/keep", title: "Keep me", folder: null, addedAt: 1 };
  const folder = { id: "removed-folder", name: "Deleted elsewhere" };
  const other = { id: "current-folder", name: "Still available" };
  S.bookmarks.value = { folders: [folder, other], items: [bookmark] };
  const current = { folders: [other], items: [bookmark] };
  store.set(key, current);
  await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
  const select = () => q<HTMLSelectElement>(".hist-row select")!;
  const choose = (id: string) => act(async () => {
    select().value = id;
    select().dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect([...select().options].map(o => o.value)).toContain(folder.id);
  await choose(folder.id);
  await flush();
  expect(store.get(key)).toEqual(current);
  await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("That bookmark folder no longer exists"));
  expect([...select().options].map(o => o.value)).not.toContain(folder.id);
  expect(select().value).toBe("");
  await choose(other.id);
  await vi.waitFor(() => expect(store.get(key)).toEqual({ folders:[other], items:[{ ...bookmark, folder: other.id }] }));
  expect(q('[role="alert"]')).toBeNull();
});

it.each(["moved", "already filed", "renamed", "removed"] as const)("only moves the reviewed bookmark after a storage conflict (%s)", async (competing) => {
  const key = "browser.bookmarks";
  const bookmark = { id: "fixture-item", url: "https://bookmarks.fixture.invalid/guide", title: "Guide", folder: null, addedAt: 1 };
  const otherFolder = { id: "fresh-folder", name: "Newer filing" };
  const picked = { id: "picked-folder", name: "My filing" };
  const folders = [otherFolder, picked];
  const before = { folders, items: [bookmark] };
  const latestBookmark = {
    ...bookmark,
    folder: competing === "moved" ? otherFolder.id : competing === "already filed" ? picked.id : null,
    title: competing === "renamed" ? "Newer guide title" : bookmark.title,
  };
  const competingState = { folders, items: competing === "removed" ? [] : [latestBookmark] };
  useAtomicBookmarks = true;
  S.bookmarks.value = before;
  store.set(key, before);
  await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });

  const select = () => q<HTMLSelectElement>(".hist-row select");
  const choose = (id: string) => act(async () => {
    const picker = must(select(), "bookmark folder picker");
    picker.value = id;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const cap = vi.spyOn(mini, "cap");
  const casCalls = () => cap.mock.calls.filter(([capability, op, args]) =>
    capability === "storage.kv" && op === "compareExchange" && args && typeof args === "object" && "key" in args && args.key === key);
  const read = mini.kv.get.bind(mini.kv);
  let inject = true;
  const firstRead = vi.spyOn(mini.kv, "get").mockImplementation(async (k, scope) => {
    const value = await read(k, scope);
    if (k === key && inject) {
      inject = false;
      store.set(key, competingState); // The other pane commits after this chooser's first exact read.
    }
    return value;
  });
  cap.mockClear();
  try {
    expect(select()?.value).toBe("");
    await choose(picked.id);
    await flush();
    if (competing === "renamed") {
      const expected = { folders, items: [{ ...latestBookmark, folder: picked.id }] };
      expect(store.get(key)).toEqual(expected);
      expect(select()?.value).toBe(picked.id);
      expect(casCalls()).toHaveLength(2);
      expect(q('[role="alert"]')).toBeNull();
      return;
    }

    expect(store.get(key)).toEqual(competingState);
    expect(casCalls()).toHaveLength(1); // Only the first, rejected compare; no second write.
    if (competing === "already filed") {
      expect(select()?.value).toBe(picked.id);
      expect(q('[role="alert"]')).toBeNull();
    } else if (competing === "removed") {
      expect(select()).toBeNull();
      await vi.waitFor(() => expect(q('[role="alert"]')?.textContent ?? "").toContain("That bookmark is no longer there."));
    } else {
      expect(select()?.value).toBe(otherFolder.id);
      await vi.waitFor(() => expect(q('[role="alert"]')?.textContent ?? "").toContain("That bookmark moved to another folder."));
      await choose(picked.id);
      await flush();
      expect(store.get(key)).toEqual({ folders, items: [{ ...latestBookmark, folder: picked.id }] });
      expect(select()?.value).toBe(picked.id);
      expect(casCalls()).toHaveLength(2); // Exactly one new write from the refreshed picker.
      expect(q('[role="alert"]')).toBeNull();
    }
  } finally {
    firstRead.mockRestore();
    cap.mockRestore();
    useAtomicBookmarks = false;
  }
});

it.each([
  { cached: false, problem: "refused" }, { cached: true, problem: "refused" },
  { cached: false, problem: "incomplete" }, { cached: true, problem: "incomplete" },
] as const)("retries a $problem saved Bookmarks read without hiding cached rows ($cached)", async ({ cached, problem }) => {
  const key = "browser.bookmarks";
  const earlier = { id: "cached-fixture", url: "https://cached-bookmark.fixture.invalid/", title: "Cached fixture bookmark", folder: null, addedAt: 1 };
  const recovered = { id: "saved-fixture", url: "https://saved-bookmark.fixture.invalid/", title: "Recovered fixture bookmark", folder: null, addedAt: 2 };
  const saved = { folders: [], items: [earlier, recovered] };
  S.bookmarks.value = { folders: [], items: cached ? [earlier] : [] };
  store.set(key, saved);
  let refuse!: () => void;
  let finish!: (value: typeof saved) => void;
  const first = new Promise<unknown>((resolve, reject) => {
    refuse = () => problem === "incomplete" ? resolve({ folders: [], items: [{ id: "unreadable", format: "newer" }] }) :
      reject(new Error("Fixture storage read unavailable"));
  });
  const retry = new Promise<typeof saved>(resolve => { finish = resolve; });
  let reads = 0;
  const read = vi.spyOn(mini.kv, "get").mockImplementation(async <T,>(name: string) => {
    if (name !== key) return store.get(name) as T;
    return await (++reads === 1 ? first : retry) as T;
  });
  const write = vi.spyOn(mini.kv, "set");
  try {
    await act(() => { void S.loadBookmarks().catch(() => {}); render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const whileLoading = root.textContent;
    await act(async () => { refuse(); });
    await vi.waitFor(() => expect(q('[role="alert"]')?.textContent ?? "", root.textContent).toContain("Couldn’t load saved bookmarks"));
    expect(whileLoading).toContain("Loading saved bookmarks");
    expect(root.textContent).not.toContain("No bookmarks yet");
    if (cached) expect(root.textContent).toContain(earlier.title);
    const button = must(btn("Retry bookmarks"));
    const search = must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'), "Search bookmarks");
    const heading = must(q("h1"), "Bookmarks heading");
    const startFocus = cached ? search : button;
    startFocus.focus();
    expect(document.activeElement).toBe(startFocus);
    await act(() => { button.click(); button.click(); });
    expect(read.mock.calls.filter(([name]) => name === key)).toHaveLength(2);
    expect(root.textContent).toContain("Loading saved bookmarks");
    expect(cached ? document.activeElement === search : heading.contains(document.activeElement)).toBe(true);
    await act(async () => { finish(saved); });
    await vi.waitFor(() => expect(root.textContent).toContain(recovered.title));
    expect(cached ? document.activeElement === search : heading.contains(document.activeElement)).toBe(true);
    if (!cached) expect((document.activeElement as HTMLElement).tabIndex).toBe(-1);
    expect(root.textContent).toContain(earlier.title);
    expect(q('[role="alert"]')).toBeNull();
    expect(write).not.toHaveBeenCalled();
    expect(store.get(key)).toEqual(saved);
  } finally {
    if (reads === 1) refuse();
    finish(saved);
    read.mockRestore();
    write.mockRestore();
    S.bookmarks.value = emptyBookmarks();
  }
});

it.each([false, true])("does not present unconfirmed Bookmarks totals (cached: %s)", async (cached) => {
  const key = "browser.bookmarks";
  const folder = { id: "research", name: "Research" };
  const old = { id: "old", title: "Draft research", url: "https://bookmarks-count.fixture.invalid/old", addedAt: 1, folder: folder.id };
  const another = { ...old, id: "another", title: "Another research note", url: "https://bookmarks-count.fixture.invalid/another" };
  const unfiled = { ...old, id: "unfiled", title: "Draft outside folder", url: "https://bookmarks-count.fixture.invalid/unfiled", folder: null };
  const accepted = cached ? { folders: [folder], items: [old, another, unfiled] } : emptyBookmarks();
  S.bookmarks.value = cached ? { folders: [folder], items: [old, unfiled] } : emptyBookmarks();
  store.set(key, accepted);
  let fail!: (error: Error) => void;
  let finish!: (value: typeof accepted) => void;
  const first = new Promise<never>((_, reject) => { fail = reject; });
  const retry = new Promise<typeof accepted>((resolve) => { finish = resolve; });
  let reads = 0;
  const read = vi.spyOn(mini.kv, "get").mockImplementation(async <T,>(name: string) => {
    if (name !== key) return store.get(name) as T;
    return await (++reads === 1 ? first : retry) as T;
  });
  const write = vi.spyOn(mini.kv, "set");
  const totals = () => ({
    heading: q(".mini-pagehead .mini-badge")?.textContent,
    folders: [...root.querySelectorAll('nav[aria-label="Folders"] button.row .muted')].map(el => el.textContent),
  });
  const noTotals = { heading: undefined, folders: [] };
  const search = () => must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'), "search field");
  try {
    await act(() => { void S.loadBookmarks().catch(() => {}); render(<P.BookmarksPage onOpen={onOpen} />, root); });
    if (cached) {
      const label = [...root.querySelectorAll<HTMLButtonElement>('nav[aria-label="Folders"] button.row')]
        .find(button => button.querySelector(".t")?.textContent === folder.name);
      await act(() => { must(label, "Research folder").click(); });
      await act(() => { search().value = "Draft"; search().dispatchEvent(new Event("input", { bubbles: true })); });
      expect(q('[data-bookmark-id="old"]')).not.toBeNull();
      expect(q('[data-bookmark-id="unfiled"]')).toBeNull();
    }
    expect(root.textContent).toContain("Loading saved bookmarks");
    const pendingTotals = totals();
    if (!cached) expect(pendingTotals).toEqual(noTotals);
    await act(async () => { fail(new Error("Synthetic bookmark count read unavailable")); });
    await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Couldn’t load saved bookmarks"));
    expect(totals()).toEqual(noTotals);
    expect(pendingTotals).toEqual(noTotals);
    if (cached) expect(q('[data-bookmark-id="old"]')).not.toBeNull();
    await act(() => { must(btn("Retry bookmarks"), "Retry").click(); });
    expect(totals()).toEqual(noTotals);
    await act(async () => { finish(accepted); });
    await vi.waitFor(() => expect(totals()).toEqual(cached
      ? { heading: "3", folders: ["3", "1", "2"] }
      : { heading: "0", folders: ["0", "0"] }));
    if (cached) {
      expect(search().value).toBe("Draft");
      expect(q('nav[aria-label="Folders"] [aria-current="page"] .t')?.textContent).toBe("Research");
      expect(q('[data-bookmark-id="old"]')).not.toBeNull();
      expect(q('[data-bookmark-id="another"]')).toBeNull();
      expect(q('[data-bookmark-id="unfiled"]')).toBeNull();
    } else expect(root.textContent).toContain("No bookmarks yet");
    expect(reads).toBe(2);
    expect(onOpen).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(store.get(key)).toEqual(accepted);
  } finally {
    fail(new Error("Synthetic bookmark count read unavailable"));
    finish(accepted);
    await flush();
    read.mockRestore(); write.mockRestore();
    S.bookmarksRead.value = undefined;
  }
});

it.each([201, 401, "newer focus"] as const)("keeps keyboard orientation when revealing more bookmarks (%s)", async count => {
  const total = typeof count === "number" ? count : 201;
  const items = Array.from({ length: total }, (_, i) => ({
    id: `fixture-bookmark-${i}`, title: `Fixture bookmark ${i}`, url: `https://more-bookmarks.fixture.invalid/${i}`, folder: null, addedAt: i,
  }));
  S.bookmarks.value = { folders: [], items };
  await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
  const show = must(btn(`Show more (${total - 200} remaining)`), "initial Show more");
  expect(btn("Fixture bookmark 200more-bookmarks.fixture.invalid")).toBeUndefined();
  const search = must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'));
  show.focus();
  expect(document.activeElement).toBe(show);
  await act(() => {
    show.click();
    if (count === "newer focus") search.focus();
  });
  const newlyVisible = must([...root.querySelectorAll<HTMLButtonElement>(".hist-row .lnk")].find(button => button.querySelector(".ti")?.textContent === "Fixture bookmark 200"));
  expect(document.activeElement).toBe(count === "newer focus" ? search : newlyVisible);
  expect(root.querySelectorAll(".hist-row")).toHaveLength(Math.min(total, 400));
  expect(onOpen).not.toHaveBeenCalled();
});

describe("BRW-17: rename and search in the Bookmarks manager", () => {
  const key = "browser.bookmarks";
  const saved = () => store.get(key) as { items: { title: string }[]; folders: { name: string }[] };
  const seed = async () => {
    const saved = {
      folders: [{ id: "f1", name: "Travel" }, { id: "f2", name: "Work" }],
      items: [
        { id: "b1", url: "https://ferry.example/times", title: "Ferry timetable", folder: "f1", addedAt: 1 },
        { id: "b2", url: "https://docs.example/", title: "Team docs", folder: "f2", addedAt: 2 },
      ],
    };
    S.bookmarks.value = saved;
    store.set(key, structuredClone(saved));
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
  };
  const key_ = async (el: HTMLElement, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  const statusText = () => [...root.querySelectorAll('[role="status"]')].map((e) => e.textContent).join(" | ");
  const typeIn = async (el: HTMLInputElement, text: string) => act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });

  it("keeps every row control in the hover-or-focus fold, focusable, and working", async () => {
    await seed();
    const row = must(byLabel("Rename bookmark Ferry timetable")?.closest<HTMLElement>(".hist-row"), "bookmark row");
    const acts = must(row.querySelector<HTMLElement>(".row-acts"), "bookmark row controls");
    const rename = must(byLabel("Rename bookmark Ferry timetable"), "rename");
    const folder = must(q<HTMLSelectElement>('select[aria-label="Folder for Ferry timetable"]'), "folder");
    const remove = must(byLabel("Remove bookmark Ferry timetable"), "remove");
    for (const el of [rename, folder, remove]) expect(acts.contains(el)).toBe(true);
    // Focus inside the row is what reveals the controls (:focus-within in styles.css); happy-dom has no :hover,
    // :focus-within or computed opacity, so this proves the control takes focus and styles.targets.test.ts pins the rule.
    await act(() => rename.focus());
    expect(document.activeElement).toBe(rename);
    expect(row.contains(document.activeElement)).toBe(true);
    await act(async () => { folder.value = "f2"; folder.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(S.bookmarks.value.items.find(x => x.id === "b1")?.folder).toBe("f2"));
    await act(() => remove.click());
    await vi.waitFor(() => expect(S.bookmarks.value.items.map(x => x.id)).toEqual(["b2"]));
    await act(() => must(byLabel("Rename bookmark Team docs"), "rename docs").click());
    expect(q('input[aria-label="New name for bookmark Team docs"]')).not.toBeNull();
    const folderRow = must(byLabel("Delete folder Travel")?.closest<HTMLElement>(".bm-folder"), "folder row");
    expect(folderRow.querySelector(".row-acts")?.contains(byLabel("Rename folder Travel"))).toBe(true);
    await act(() => must(byLabel("Delete folder Travel"), "delete folder").click());
    await vi.waitFor(() => expect(S.bookmarks.value.folders.map(f => f.name)).toEqual(["Work"]));
  });

  it("names each folder picker for its own bookmark", async () => {
    await seed();
    const ferry = must(q<HTMLSelectElement>('select[aria-label="Folder for Ferry timetable"]'), "Ferry folder picker");
    const docs = must(q<HTMLSelectElement>('select[aria-label="Folder for Team docs"]'), "Docs folder picker");
    expect(ferry.value).toBe("f1");
    expect(docs.value).toBe("f2");
    await act(async () => {
      ferry.value = "f2";
      ferry.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => {
      expect(S.bookmarks.value.items.map(x => [x.id, x.folder])).toEqual([["b1", "f2"], ["b2", "f2"]]);
    });
  });

  it("renames a bookmark in place: the name opens selected, Enter saves, Undo puts it back", async () => {
    await seed();
    await act(() => must(byLabel("Rename bookmark Ferry timetable"), "rename").click());
    const field = must(q<HTMLInputElement>('input[aria-label="New name for bookmark Ferry timetable"]'), "field");
    expect(field.value).toBe("Ferry timetable");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "Ferry timetable".length]);
    await typeIn(field, "  Ferries  ");
    await key_(field, "Enter");
    await vi.waitFor(() => expect(saved().items[0].title).toBe("Ferries"));
    expect(q('input[aria-label^="New name"]')).toBeNull();
    await vi.waitFor(() => expect(statusText()).toContain("Renamed “Ferry timetable” to “Ferries”."));
    await act(() => must(btn("Undo"), "Undo").click());
    await vi.waitFor(() => expect(saved().items[0].title).toBe("Ferry timetable"));
    await vi.waitFor(() => expect(statusText()).not.toContain("Renamed"));
  });

  it.each([
    { kind: "bookmark", name: "Ferry timetable" },
    { kind: "folder", name: "Travel" },
  ])("does not undo a newer saved $kind rename from another pane", async ({ kind, name }) => {
    await seed();
    await act(() => must(byLabel(`Rename ${kind} ${name}`)).click());
    const field = must(q<HTMLInputElement>(`input[aria-label="New name for ${kind} ${name}"]`));
    await typeIn(field, "Local name");
    await key_(field, "Enter");
    await vi.waitFor(() => expect(btn("Undo")).toBeDefined());
    const current = structuredClone(saved());
    if (kind === "folder") must(current.folders[0]).name = "Newer name";
    else must(current.items[0]).title = "Newer name";
    store.set(key, current);
    const write = vi.spyOn(mini.kv, "set");
    try {
      await act(() => must(btn("Undo")).click());
      await vi.waitFor(() => expect(btn("Undo")).toBeUndefined());
      expect(write).not.toHaveBeenCalled();
      expect(saved()).toEqual(current);
      expect(root.textContent).toContain(`That ${kind} was renamed again. Kept its current name.`);
    } finally { write.mockRestore(); }
  });

  it.each([
    { kind: "bookmark", name: "Ferry timetable" },
    { kind: "folder", name: "Travel" },
  ] as const)("keeps a newer saved $kind name when finishing an older rename", async ({ kind, name }) => {
    await seed();
    await act(() => must(byLabel(`Rename ${kind} ${name}`)).click());
    const field = must(q<HTMLInputElement>(`input[aria-label="New name for ${kind} ${name}"]`));
    await typeIn(field, "Local name");
    const current = structuredClone(S.bookmarks.value);
    if (kind === "folder") must(current.folders[0]).name = "Newer name";
    else must(current.items[0]).title = "Newer name";
    store.set(key, current);
    await act(() => { S.bookmarks.value = current; });
    const write = vi.spyOn(mini.kv, "set");
    try {
      await key_(field, "Enter");
      await vi.waitFor(() => expect(root.textContent).toContain(`That ${kind} was renamed again. Kept its current name.`));
      expect(write).not.toHaveBeenCalled();
      expect(saved()).toEqual(current);
      expect(btn("Undo")).toBeUndefined();
    } finally { write.mockRestore(); }
  });

  it.each([
    { kind: "bookmark", name: "Ferry timetable" },
    { kind: "folder", name: "Travel" },
  ])("keeps the exact inline $kind rename draft after an unconfirmed save", async ({ kind, name }) => {
    await seed();
    const before = structuredClone(saved());
    let refuse!: (error: Error) => void;
    const held = new Promise<void>((_, reject) => { refuse = reject; });
    void held.catch(() => {});
    const write = vi.spyOn(mini.kv, "set").mockImplementationOnce(() => held);
    const opener = must(byLabel(`Rename ${kind} ${name}`));
    const input = () => q<HTMLInputElement>(`input[aria-label="New name for ${kind} ${name}"]`);
    const draft = "  A draft worth keeping  ";
    try {
      await act(() => opener.click());
      const field = must(input());
      await typeIn(field, draft);
      await key_(field, "Enter");
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      expect(input()).toBe(field);
      expect(field.value).toBe(draft);
      expect(field.readOnly).toBe(true);
      await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true })); });
      const search = must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'));
      await act(() => search.focus());

      await act(async () => { refuse(new Error("Synthetic rename reply unavailable")); await held.catch(() => {}); });
      await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Couldn’t confirm"));
      expect(input()).toBe(field);
      expect(field.value).toBe(draft);
      expect(document.activeElement).toBe(search);
      expect(saved()).toEqual(before);
      expect(btn("Undo")).toBeUndefined();
      await act(() => field.focus());
      await key_(field, "Enter");
      await act(() => field.blur());
      await flush();
      expect(write).toHaveBeenCalledTimes(1);

      await act(() => must(btn("Discard draft")).click());
      expect(input()).toBeNull();
      expect(q('[role="alert"]')).toBeNull();
      expect(saved()).toEqual(before);
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      refuse(new Error("Cleanup"));
      write.mockRestore();
    }
  });

  it("keeps an unconfirmed bookmark name draft while filtering to other bookmarks", async () => {
    await seed();
    const before = structuredClone(saved());
    let refuse!: (error: Error) => void;
    const held = new Promise<void>((_, reject) => { refuse = reject; });
    void held.catch(() => {});
    const write = vi.spyOn(mini.kv, "set").mockImplementationOnce(() => held);
    const draft = "  Ferry notes for Friday  ";
    const editor = () => q<HTMLInputElement>('input[aria-label="New name for bookmark Ferry timetable"]');
    try {
      await act(() => must(byLabel("Rename bookmark Ferry timetable")).click());
      const field = must(editor());
      await typeIn(field, draft);
      await key_(field, "Enter");
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));

      const search = must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'));
      await act(() => search.focus());
      await typeIn(search, "Team docs");
      expect(byLabel("Rename bookmark Team docs")).not.toBeNull();
      expect(editor() === field).toBe(true);
      expect(field.value).toBe(draft);
      expect(document.activeElement === search).toBe(true);

      await act(async () => { refuse(new Error("Synthetic rename reply unavailable")); await held.catch(() => {}); });
      await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Couldn’t confirm"));
      await typeIn(search, "");
      expect(editor() === field).toBe(true);
      expect(field.value).toBe(draft);
      expect(field.readOnly).toBe(true);
      expect(write).toHaveBeenCalledTimes(1);
      expect(saved()).toEqual(before);
      await act(() => must(btn("Discard draft")).click());
      expect(editor()).toBeNull();
    } finally {
      refuse(new Error("Cleanup"));
      write.mockRestore();
    }
  });

  it("does not attach an older unconfirmed rename to a newer inline editor", async () => {
    await seed();
    let refuse!: (error: Error) => void;
    const held = new Promise<void>((_, reject) => { refuse = reject; });
    void held.catch(() => {});
    const write = vi.spyOn(mini.kv, "set").mockImplementationOnce(() => held);
    try {
      await act(() => must(byLabel("Rename bookmark Ferry timetable")).click());
      const first = must(q<HTMLInputElement>('input[aria-label="New name for bookmark Ferry timetable"]'));
      await typeIn(first, "Older draft");
      await key_(first, "Enter");
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      await act(() => must(byLabel("Rename bookmark Team docs")).click());
      const second = must(q<HTMLInputElement>('input[aria-label="New name for bookmark Team docs"]'));
      await typeIn(second, "Newer unsent draft");
      await act(async () => { refuse(new Error("Synthetic earlier reply unavailable")); await held.catch(() => {}); });
      await flush();
      expect(second.isConnected).toBe(true);
      expect(second.value).toBe("Newer unsent draft");
      expect(q('[role="alert"]')).toBeNull();
      expect(btn("Undo")).toBeUndefined();
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      refuse(new Error("Cleanup"));
      write.mockRestore();
    }
  });

  it("retires the inline rename if Browser changes workspace and returns while the write is held", async () => {
    context.workspace = "bookmark-fixture/a";
    await seed();
    const before = structuredClone(saved());
    let refuse!: (error: Error) => void;
    const held = new Promise<void>((_, reject) => { refuse = reject; });
    void held.catch(() => {});
    const write = vi.spyOn(mini.kv, "set").mockImplementationOnce(() => held);
    try {
      await act(() => must(byLabel("Rename bookmark Ferry timetable")).click());
      const field = must(q<HTMLInputElement>('input[aria-label="New name for bookmark Ferry timetable"]'));
      await typeIn(field, "Draft from the old workspace visit");
      await key_(field, "Enter");
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      await act(() => {
        context.workspace = "bookmark-fixture/b"; announceFrameContext();
        context.workspace = "bookmark-fixture/a"; announceFrameContext();
      });
      await act(async () => { refuse(new Error("Synthetic late reply unavailable")); await held.catch(() => {}); });
      await flush();
      expect(field.isConnected).toBe(false);
      expect(q('[role="alert"]')).toBeNull();
      expect(btn("Undo")).toBeUndefined();
      expect(saved()).toEqual(before);
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      refuse(new Error("Cleanup"));
      write.mockRestore();
    }
  });

  it("does not restore an untouched older bookmark name just by leaving its field", async () => {
    await seed();
    await act(() => must(byLabel("Rename bookmark Ferry timetable")).click());
    const field = must(q<HTMLInputElement>('input[aria-label="New name for bookmark Ferry timetable"]'));
    const current = structuredClone(S.bookmarks.value);
    must(current.items[0]).title = "Newer name";
    store.set(key, current);
    await act(() => { S.bookmarks.value = current; });
    const write = vi.spyOn(mini.kv, "set");
    try {
      await act(() => field.blur());
      await flush();
      expect(field.isConnected).toBe(false);
      expect(write).not.toHaveBeenCalled();
      expect(saved()).toEqual(current);
      expect(q('[role="alert"]')).toBeNull();
    } finally { write.mockRestore(); }
  });

  it("waits for final composed text before saving a blurred bookmark rename", async () => {
    await seed();
    await act(() => must(byLabel("Rename bookmark Ferry timetable"), "rename").click());
    const field = must(q<HTMLInputElement>('input[aria-label="New name for bookmark Ferry timetable"]'), "field");
    await act(() => { field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await typeIn(field, "こう");
    await act(() => { field.blur(); });
    await flush();
    expect(saved().items[0].title).toBe("Ferry timetable");
    expect(field.isConnected).toBe(true);
    await act(() => {
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      field.value = "航路";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(saved().items[0].title).toBe("航路"));
    expect(field.isConnected).toBe(false);
  });

  it("saves the committed name when composition ends just before blur", async () => {
    await seed();
    await act(() => must(byLabel("Rename bookmark Ferry timetable"), "rename").click());
    const field = must(q<HTMLInputElement>('input[aria-label="New name for bookmark Ferry timetable"]'), "field");
    await act(() => { field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await typeIn(field, "こう");
    await act(() => {
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      field.blur();
      field.value = "航路";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(saved().items[0].title).toBe("航路"));
    expect(field.isConnected).toBe(false);
  });

  it.each([
    { kind: "bookmark", name: "Team docs" },
    { kind: "folder", name: "Travel" },
  ])("Escape cancels the $kind draft and focuses the exact Rename button", async ({ kind, name }) => {
    await seed();
    const opener = must(byLabel(`Rename ${kind} ${name}`));
    opener.focus();
    await act(() => opener.click());
    const field = must(q<HTMLInputElement>(`input[aria-label="New name for ${kind} ${name}"]`));
    expect(document.activeElement).toBe(field);
    const original = structuredClone(saved());
    const write = vi.spyOn(mini.kv, "set");
    try {
      await typeIn(field, "Something else");
      await key_(field, "Escape");
      await flush();
      expect(field.isConnected).toBe(false);
      expect(write).not.toHaveBeenCalled();
      expect(saved()).toEqual(original);
      expect(document.activeElement === opener).toBe(true);
    } finally { write.mockRestore(); }
  });

  it("leaves focus at the next control when leaving a bookmark rename", async () => {
    await seed();
    const opener = must(byLabel("Rename bookmark Team docs"));
    await act(() => opener.click());
    const field = must(q<HTMLInputElement>('input[aria-label="New name for bookmark Team docs"]'));
    const next = must(q<HTMLSelectElement>('select[aria-label="Folder for Team docs"]'));
    expect(document.activeElement).toBe(field);
    await typeIn(field, "Team handbook");
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(() => {
      field.dispatchEvent(tab);
      next.focus();
    });
    expect(tab.defaultPrevented).toBe(false);
    await vi.waitFor(() => expect(saved().items[1].title).toBe("Team handbook"));
    expect(field.isConnected).toBe(false);
    expect(document.activeElement).toBe(next);
  });

  it("leaves composing Escape to the input method before ordinary Escape returns focus", async () => {
    await seed();
    const opener = must(byLabel("Rename folder Travel"));
    await act(() => opener.click());
    const field = must(q<HTMLInputElement>('input[aria-label="New name for folder Travel"]'));
    await act(() => { field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await typeIn(field, "旅");
    await key_(field, "Escape");
    expect(field.isConnected).toBe(true);
    expect(document.activeElement).toBe(field);
    await act(() => { field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
    await key_(field, "Escape");
    expect(field.isConnected).toBe(false);
    expect(saved().folders[0].name).toBe("Travel");
    expect(document.activeElement === opener).toBe(true);
  });

  it("keeps a renamed bookmark folder when another view changed the folder before deletion", async () => {
    await seed();
    const stale = must(byLabel("Delete folder Travel"));
    const newest = structuredClone(S.bookmarks.peek());
    must(newest.folders[0]).name = "Trips";
    store.set(key, newest);

    await act(() => stale.click());
    await vi.waitFor(() => expect(byLabel("Delete folder Travel")).toBeNull());
    expect(store.get(key)).toEqual(newest);
    expect(q('[role="alert"]')?.textContent).toContain("Choose the current folder");

    await act(() => must(byLabel("Delete folder Trips")).click());
    await vi.waitFor(() => expect(saved().folders).toEqual([{ id: "f2", name: "Work" }]));
    expect(saved().items).toMatchObject([{ id: "b1", folder: null }, { id: "b2", folder: "f2" }]);
  });

  it("keeps the folder rename editable when another folder has that name", async () => {
    await seed();
    await act(() => must(byLabel("Rename folder Travel"), "rename").click());
    const field = must(q<HTMLInputElement>('input[aria-label="New name for folder Travel"]'), "field");
    await typeIn(field, "work");
    await key_(field, "Enter");
    await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("A folder with that name already exists."));
    expect(saved().folders[0].name).toBe("Travel");
    expect(saved().folders[1].name).toBe("Work");
    expect(q<HTMLInputElement>('input[aria-label="New name for folder Travel"]')).toBe(field);
    expect(field.value).toBe("work");
    expect(field.readOnly).toBe(false);
    expect(document.activeElement).toBe(field);
    await typeIn(field, "Trips");
    await key_(field, "Enter");
    await vi.waitFor(() => expect(saved().folders[0].name).toBe("Trips"));
    expect(byLabel("Delete folder Trips")).toBeTruthy();
    expect(q('[role="alert"]')).toBeNull();
    expect(statusText()).toContain("Renamed “Travel” to “Trips”.");
  });

  it.each([
    ["CAFÉ notes", "café"],
    ["CAFÉ notes", "café"],
  ])("finds %s using canonically equivalent typed accents", async (title, query) => {
    const bookmark = { id: "accented", title, url: "https://notes.fixture.invalid/", folder: null, addedAt: 1 };
    const book = { folders: [], items: [bookmark] };
    S.bookmarks.value = book;
    store.set(key, structuredClone(book));
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const search = must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'), "search");
    await typeIn(search, query);
    expect(q(".hist-row .ti")?.textContent).toBe(title);
    expect(store.get(key)).toEqual(book);
    await typeIn(search, "cafe");
    expect(root.textContent).toContain("No matching bookmarks");
  });

  it.each([
    ["ΟΔΗΓΟΣ ΧΡΗΣΤΗ", "οδηγοσ"],
    ["Οδηγός χρήστη", "οδηγόσ"],
    ["κόσμος", "κός"],
  ])("finds the original bookmark %s using a different sigma form", async (title, query) => {
    const book = { folders: [], items: [{ id: "greek", title, url: "https://guide.fixture.invalid/", folder: null, addedAt: 1 }] };
    S.bookmarks.value = book;
    store.set(key, structuredClone(book));
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
    const search = must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'), "search");
    await typeIn(search, query);
    expect(q(".hist-row .ti")?.textContent).toBe(title);
    expect(store.get(key)).toEqual(book);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("finds bookmarks by name or address", async () => {
    await seed();
    const search = must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'), "search");
    await typeIn(search, "ferry");
    expect(byLabel("Rename bookmark Ferry timetable")).toBeTruthy();
    expect(byLabel("Rename bookmark Team docs")).toBeNull();
    await typeIn(search, "docs.example");
    expect(byLabel("Rename bookmark Team docs")).toBeTruthy();
    await typeIn(search, "nothing like it");
    expect(root.textContent).toContain("No matching bookmarks");
  });
});

it.each([
  ["Cafe\u0301 catalogue", "CAFÉ"],
  ["Café catalogue", "CAFE\u0301"],
] as const)("finds canonically equivalent text in Browser History (%s)", async (title, query) => {
  const now = Date.now();
  const original = [
    { url: "https://accented-history.fixture.invalid/", title, visitedAt: now - 1, by: "you" as const },
    { url: "https://plain-history.fixture.invalid/", title: "Cafe unaccented", visitedAt: now, by: "you" as const },
  ];
  S.history.value = original;
  S.hostHistory.value = [];
  try {
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    expect(root.textContent).toContain(title);
    const search = must(q<HTMLInputElement>('input[placeholder="Search history"]'));
    await act(() => { search.value = query; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain(title);
    expect(root.textContent).not.toContain("Cafe unaccented");
    expect(S.history.value).toEqual(original);
  } finally { S.history.value = []; }
});

it.each([
  ["κόσμος", "κόσμοσ"],
  ["κόσμοσ", "κόσμος"],
  ["ΟΔΗΓΟΣ ΧΡΗΣΤΗ", "οδηγοσ"],
] as const)("finds the original History title %s with equivalent Greek sigma", async (title, query) => {
  const key = "browser.history";
  const now = Date.now();
  const row = { url: "https://sigma.fixture.invalid/Case", title, visitedAt: now - 1, by: "you" as const };
  const other = { url: "https://other.fixture.invalid/", title: "Unrelated fixture visit", visitedAt: now, by: "you" as const };
  const original = [row, other];
  store.set(key, original);
  S.history.value = original;
  S.hostHistory.value = [];
  const write = vi.spyOn(mini.kv, "set");
  try {
    await act(() => render(<P.HistoryPage onOpen={onOpen} />, root));
    const search = must(q<HTMLInputElement>('input[placeholder="Search history"]'));
    await act(() => { search.value = query; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect([...root.querySelectorAll(".hist-row .ti")].map(node => node.textContent)).toEqual([title]);
    expect(S.history.value).toEqual(original);
    expect(store.get(key)).toEqual(original);
    expect(write.mock.calls.filter(([name]) => name === key)).toHaveLength(0);
    expect(onOpen).not.toHaveBeenCalled();
  } finally { write.mockRestore(); S.history.value = []; }
});

describe("History search keys", () => {
  const now = Date.now();
  const rowsFixture = [
    { url: "https://example.com/project", title: "Example project page", visitedAt: now - 1, by: "you" as const, profile: "proj" },
    { url: "https://example.org/older", title: "Example older page", visitedAt: now - 2, by: "you" as const, profile: "work" },
    { url: "https://elsewhere.fixture.invalid/", title: "Elsewhere", visitedAt: now - 3, by: "you" as const },
  ];
  const search = () => must(q<HTMLInputElement>('input[placeholder="Search history"]'));
  const links = () => [...root.querySelectorAll<HTMLButtonElement>(".hist-row .lnk")];
  const key = async (target: HTMLElement, k: string, init: KeyboardEventInit = {}) => {
    const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
    await act(() => { target.dispatchEvent(ev); });
    return ev;
  };
  const show = async (text = "") => {
    S.history.value = rowsFixture;
    S.hostHistory.value = [];
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    await act(() => { search().value = text; search().dispatchEvent(new Event("input", { bubbles: true })); });
  };
  afterEach(() => { S.history.value = []; });

  it("says how many pages a search found, and a search with none offers all of history again", async () => {
    await show("example");
    expect(q(".hist-found")?.textContent).toBe("2 found");
    expect(q(".hist-row .ti mark")?.textContent).toBe("Example");
    await show("zebra");
    await act(() => { S.hostHistoryStatus.value = undefined; });
    expect(root.textContent).toContain("No matching pages");
    expect(q(".hist-found")).toBeNull();
    await act(() => { must([...root.querySelectorAll("button")].find((el) => el.textContent === "Show all history")).click(); });
    expect(links()).toHaveLength(3);
    expect(document.activeElement).toBe(search());
  });

  it.each(["project-north", "project-south"] as const)("does not reuse a different profile's row while history catches up (%s)", async (focusedProfile) => {
    const url = "https://same-visit.fixture.invalid/review";
    const north = { url, title: "North visit", visitedAt: now, by: "you" as const, profile: "project-north" };
    const south = { ...north, title: "South visit", profile: "project-south" };
    S.history.value = [north, south];
    S.hostHistory.value = [];
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    const direction = focusedProfile === "project-north" ? 1 : 0;
    expect(links().map((el) => el.querySelector(".ti")?.textContent)).toEqual(["South visit", "North visit"]);
    const focused = must(links()[direction]);
    await act(() => { focused.focus(); });
    await act(() => { S.hostHistory.value = [{ ...north, id: "confirmed-north" }]; });
    expect(links().map((el) => el.querySelector(".ti")?.textContent)).toEqual(["North visit", "South visit"]);
    if (focusedProfile === "project-south") {
      expect(focused).toBe(links()[1]);
      expect(document.activeElement).toBe(focused);
      await act(() => { focused.click(); });
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(url, "project-south");
    } else {
      expect(focused.isConnected).toBe(false);
      expect(document.activeElement).not.toBe(links()[1]);
      expect(onOpen).not.toHaveBeenCalled();
    }
    expect(S.history.value).toEqual([north, south]);
  });

  it("Enter opens the top match in the profile it was visited in", async () => {
    await show("exa");
    const shown = links().map((b) => b.querySelector(".ti")?.textContent);
    expect([...shown].sort()).toEqual(["Example older page", "Example project page"]);
    expect((await key(search(), "Enter")).defaultPrevented).toBe(true);
    const top = must(rowsFixture.find((r) => r.title === shown[0]));
    expect(onOpen.mock.calls).toEqual([[top.url, top.profile]]);
  });

  it("Enter with an empty search, while composing or held down opens nothing", async () => {
    await show("");
    await key(search(), "Enter");
    await act(() => { search().value = "exa"; search().dispatchEvent(new Event("input", { bubbles: true })); });
    await key(search(), "Enter", { isComposing: true });
    await key(search(), "Enter", { keyCode: 229 });
    await key(search(), "Enter", { repeat: true });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each([{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }])(
    "keeps modified arrows available to the History search: %j",
    async (modifiers) => {
      await show("exa");
      search().focus();
      expect((await key(search(), "ArrowDown", modifiers)).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(search());
      expect(onOpen).not.toHaveBeenCalled();
    },
  );

  it("only moves from a result on a plain arrow that is not in an input method", async () => {
    await show("exa");
    const first = links()[0];
    first.focus();
    for (const modifiers of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }]) {
      expect((await key(first, "ArrowDown", modifiers)).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(first);
    }
    expect((await key(first, "ArrowDown")).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(links()[1]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("Down moves from the search through the rows, and Up walks back to the search", async () => {
    await show("");
    await key(search(), "ArrowDown");
    expect(document.activeElement).toBe(links()[0]);
    await key(links()[0], "ArrowDown");
    expect(document.activeElement).toBe(links()[1]);
    await key(links()[1], "ArrowUp");
    expect(document.activeElement).toBe(links()[0]);
    await key(links()[0], "ArrowUp");
    expect(document.activeElement).toBe(search());
    expect(onOpen).not.toHaveBeenCalled();
  });
});

const historySubtitle = () => q(".mini-pagehead-title > .muted")?.textContent;

it.each([false, true])("distinguishes an unavailable History read from an empty list (cached visits: %s)", async (cached) => {
  const row = { id: "fixture-history", url: "https://history.fixture.invalid/page", title: "Recovered fixture visit", visitedAt: Date.now() };
  S.history.value = cached ? [{ url: "https://cached.fixture.invalid/", title: "Earlier local visit", visitedAt: Date.now() - 1, by: "you" }] : [];
  S.hostHistory.value = [];
  let fail!: (error: Error) => void;
  let finish!: (value: { entries: typeof row[] }) => void;
  const first = new Promise<never>((_, reject) => { fail = reject; });
  const retryResult = new Promise<{ entries: typeof row[] }>((resolve) => { finish = resolve; });
  let reads = 0;
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, route: string) => {
    if (method !== "GET" || !route.startsWith("/api/v1/history?")) throw new Error("Unexpected History operation");
    return await (++reads === 1 ? first : retryResult) as T;
  });
  try {
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    const whileLoading = root.textContent;
    const loadingSubtitle = historySubtitle();
    await act(async () => { fail(new Error("Synthetic History read unavailable")); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent ?? "", root.textContent).toContain("couldn’t load Mini’s saved history"));
    expect(root.textContent).not.toContain("No history yet");
    expect(whileLoading).toContain("Loading saved history");
    expect(whileLoading).not.toContain("No history yet");
    if (cached) {
      expect(whileLoading).toContain("Earlier local visit");
      expect(root.textContent).toContain("Earlier local visit");
    }
    expect([loadingSubtitle, historySubtitle()]).toEqual([undefined, undefined]);
    const retry = must(btn("Retry history"), "Retry history");
    act(() => { retry.click(); retry.click(); });
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => { finish({ entries: [row] }); });
    await vi.waitFor(() => expect(root.textContent).toContain(row.title));
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(btn("Retry history")).toBeUndefined();
    expect(historySubtitle()).toBe(cached ? "2 pages" : "1 page");
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    // Resolve any fixture work even when an assertion fails on the unpatched Browser.
    if (reads === 1) fail(new Error("Synthetic History read unavailable"));
    finish({ entries: [] });
    request.mockRestore();
    S.history.value = [];
    S.hostHistory.value = [];
  }
});

const HISTORY_VISIT = { id: "known-host-visit", url: "https://history.fixture.invalid/known", title: "Known Host-only visit", visitedAt: 1234, actor: { kind: "person" } };
const readHistoryRoute = "/api/v1/history?limit=400";

it("offers All, You and Agent only once an agent has opened a page", async () => {
  S.history.value = [];
  S.hostHistory.value = [];
  const filter = () => q('[aria-label="Who opened it"]');
  await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
  expect(filter()).toBeNull();
  await act(() => { S.history.value = [{ url: "https://a.example/", title: "A page", visitedAt: Date.now(), by: "you" }]; });
  expect(filter()).toBeNull();
  await act(() => { S.history.value = [...S.history.value, { url: "https://b.example/", title: "B page", visitedAt: Date.now(), by: "agent" }]; });
  expect(filter()).not.toBeNull();
});

it.each(["Retry button", "Search history"] as const)("keeps a useful History focus during Retry from %s", async (from) => {
  S.history.value = [];
  S.hostHistory.value = [];
  let finish!: (value: { entries: [] }) => void;
  const held = new Promise<{ entries: [] }>(resolve => { finish = resolve; });
  let reads = 0;
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, route: string) => {
    if (method !== "GET" || route !== readHistoryRoute) throw new Error("Unexpected History operation");
    if (++reads === 1) throw new Error("Synthetic History read unavailable");
    return await held as T;
  });
  try {
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    await vi.waitFor(() => expect(btn("Retry history")).toBeDefined());
    const retry = must(btn("Retry history"), "Retry history");
    const search = must(q<HTMLInputElement>('input[placeholder="Search history"]'), "Search history");
    const heading = must(q("h1"), "History heading");
    (from === "Retry button" ? retry : search).focus();
    await act(() => { retry.click(); });
    expect(btn("Retry history")).toBeUndefined();
    expect(root.textContent).toContain("Loading saved history");
    expect(from === "Retry button" ? heading.contains(document.activeElement) : document.activeElement === search).toBe(true);
    search.focus();
    await act(async () => { finish({ entries: [] }); });
    await vi.waitFor(() => expect(root.textContent).toContain("No history yet"));
    expect(document.activeElement).toBe(search);
    expect(request.mock.calls).toEqual(Array.from({ length: 2 }, () => ["GET", readHistoryRoute, undefined, { cache: "no-store" }]));
    expect(onOpen).not.toHaveBeenCalled();
  } finally { finish({ entries: [] }); request.mockRestore(); }
});

it.each([
  { label: "missing entries", invalid: {} },
  { label: "partial row", invalid: { entries: [{ ...HISTORY_VISIT, title: "Do not present a partial reply" }, { id: "partial-visit" }] } },
  { label: "unknown actor", invalid: { entries: [{ ...HISTORY_VISIT, actor: { kind: "unexpected" } }] } },
])("keeps confirmed History visible when a refresh has $label", async ({ invalid }) => {
  S.history.value = [];
  S.hostHistory.value = [];
  const next = { ...HISTORY_VISIT, id: "replacement-visit", title: "Recovered Host-only visit" };
  const replies: unknown[] = [{ entries: [HISTORY_VISIT] }, invalid, { entries: [next] }, { entries: [] }];
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, route: string) => {
    if (method !== "GET" || route !== readHistoryRoute) throw new Error("Unexpected History operation");
    return replies.shift() as T;
  });
  const paint = async () => { await act(async () => { render(<P.HistoryPage onOpen={onOpen} />, root); }); };
  try {
    await paint();
    expect(root.textContent).toContain(HISTORY_VISIT.title);
    await act(async () => { await S.loadHostHistory(); });
    expect(root.textContent).toContain("couldn’t load Mini’s saved history");
    expect(root.textContent).toContain(HISTORY_VISIT.title);
    expect(root.textContent).not.toContain("No history yet");
    expect(root.textContent).not.toContain("Do not present a partial reply");
    expect(historySubtitle()).toBeUndefined();
    const retry = must(btn("Retry history"));
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain(next.title));
    expect(root.textContent).not.toContain(HISTORY_VISIT.title);
    expect(request).toHaveBeenCalledTimes(3);
    await act(async () => { await S.loadHostHistory(); });
    expect(root.textContent).toContain("No history yet");
    expect(btn("Retry history")).toBeUndefined();
    expect(historySubtitle()).toBeUndefined();
    expect(request.mock.calls).toEqual(Array.from({ length: 4 }, () => ["GET", readHistoryRoute, undefined, { cache: "no-store" }]));
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
    S.hostHistory.value = [];
  }
});

it.each(["other scope", "denied", "locked"] as const)("does not keep old Host History after %s", async (change) => {
  S.history.value = [];
  S.hostHistory.value = [];
  context.workspace = "fixture/work";
  context.account = "previous-account";
  context.org = "same-name-org";
  context.project = "same-name-project";
  const refusal = change === "locked"
    ? new MiniApiError("conflict", "locked fixture", 409, { reason: "sealed_locked" })
    : new MiniApiError("forbidden", "refused fixture", 403);
  let reads = 0;
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, route: string) => {
    if (method !== "GET" || route !== readHistoryRoute) throw new Error("Unexpected History operation");
    if (++reads === 1) return { entries: [HISTORY_VISIT] } as T;
    if (change === "other scope") throw new Error("temporary unavailable fixture");
    throw refusal;
  });
  try {
    await act(async () => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    expect(root.textContent).toContain(HISTORY_VISIT.title);
    if (change === "other scope") context.account = "current-account";
    await act(async () => { await S.loadHostHistory(); });
    await vi.waitFor(() => expect(root.textContent).toContain("couldn’t load Mini’s saved history"));
    expect(root.textContent).not.toContain(HISTORY_VISIT.title);
    expect(root.textContent).not.toContain("No history yet");
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
    delete context.account;
    delete context.org;
    delete context.workspace;
    delete context.project;
    S.hostHistory.value = [];
  }
});

it.each([false, true])("uses the SDK view context event once per change and drops the held result (return: %s)", async (returnToFirst) => {
  S.hostHistory.value = [];
  context.workspace = "fixture/work";
  context.account = "previous-account";
  let release!: (reply: { entries: typeof HISTORY_VISIT[] }) => void;
  const held = new Promise<{ entries: typeof HISTORY_VISIT[] }>(resolve => { release = resolve; });
  const current = { ...HISTORY_VISIT, id: "current-host-visit", title: "Current confirmed history" };
  const returned = { ...HISTORY_VISIT, id: "returned-host-visit", title: "Fresh history after return" };
  let reads = 0;
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, route: string) => {
    if (method !== "GET" || route !== readHistoryRoute) throw new Error("Unexpected History operation");
    if (++reads === 1) return await held as T;
    return { entries: [reads === 2 ? current : returned] } as T;
  });
  const announce = async (account: string) => {
    await act(() => {
      context.account = account; // SDK updates mini.context before publishing the ordinary local event.
      announceFrameContext();
      announceFrameContext();
    });
  };
  try {
    await act(async () => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await announce("current-account");
    await vi.waitFor(() => expect(root.textContent).toContain(current.title));
    if (returnToFirst) {
      await announce("previous-account");
      await vi.waitFor(() => expect(root.textContent).toContain(returned.title));
    }
    await act(async () => { release({ entries: [HISTORY_VISIT] }); await held; });
    expect(root.textContent).toContain((returnToFirst ? returned : current).title);
    expect(root.textContent).not.toContain(HISTORY_VISIT.title);
    expect(S.hostHistory.peek()).toMatchObject([{ id: (returnToFirst ? returned : current).id }]);
    expect(request.mock.calls).toEqual(Array.from({ length: returnToFirst ? 3 : 2 }, () => ["GET", readHistoryRoute, undefined, { cache: "no-store" }]));
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    release({ entries: [] });
    request.mockRestore();
    delete context.account;
    delete context.workspace;
    S.hostHistory.value = [];
  }
});

describe("Clear history keyboard review", () => {
  const row = { id: "keyboard-history", url: "https://history.fixture.invalid/", title: "Saved fixture visit", visitedAt: Date.now() - 2 * 86_400_000 };

  it.each([
    { stage: "open range picker", prefix: [], activate: "Clear history", target: "Last 7 days" },
    { stage: "open confirmation", prefix: ["Clear history"], activate: "Everything", target: "Cancel" },
    { stage: "cancel range picker", prefix: ["Clear history"], activate: "Cancel", target: "Clear history" },
    { stage: "cancel confirmation", prefix: ["Clear history", "Everything"], activate: "Cancel", target: "Clear history" },
  ])("routes a focused control when you $stage without deleting history", async ({ prefix, activate, target }) => {
    const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, path: string) => {
      if (method !== "GET" || !path.startsWith("/api/v1/history?")) throw new Error("Unexpected test write");
      return { entries: [row] } as T;
    });
    const write = vi.spyOn(mini.kv, "set");
    try {
      await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
      await vi.waitFor(() => expect(root.textContent).toContain(row.title));
      for (const label of prefix) await act(() => must(btn(label), label).click());
      const control = must(btn(activate), activate);
      control.focus();
      expect(document.activeElement === control).toBe(true);
      await act(() => control.click());
      const focused = must(btn(target), target);
      expect(request.mock.calls.every(([method]) => method === "GET")).toBe(true);
      expect(write).not.toHaveBeenCalled();
      expect(root.textContent).toContain(row.title);
      expect(document.activeElement === focused).toBe(true);
      if (target === "Cancel") {
        const note = must(focused.getAttribute("aria-describedby"), "review description");
        expect(document.getElementById(note)?.textContent).toContain("1");
      }
    } finally { write.mockRestore(); request.mockRestore(); S.hostHistory.value = []; }
  });

  it("does not pull focus back after a deliberate move while replacing a History control", async () => {
    const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, path: string) => {
      if (method !== "GET" || !path.startsWith("/api/v1/history?")) throw new Error("Unexpected test write");
      return { entries: [row] } as T;
    });
    const write = vi.spyOn(mini.kv, "set");
    try {
      await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
      await vi.waitFor(() => expect(root.textContent).toContain(row.title));
      const search = must(q<HTMLInputElement>('input[placeholder="Search history"]'));
      for (const label of ["Clear history", "Everything", "Cancel"]) {
        const control = must(btn(label), label);
        control.focus();
        await act(() => { control.click(); search.focus(); });
        expect(document.activeElement).toBe(search);
      }
      expect(request.mock.calls.every(([method]) => method === "GET")).toBe(true);
      expect(write).not.toHaveBeenCalled();
    } finally { write.mockRestore(); request.mockRestore(); S.hostHistory.value = []; }
  });
});

it("keeps a History row’s saved page text until its deletion is confirmed", async () => {
  const { snapshots } = await import("../lookAgain");
  const key = "browser.history";
  const row = { url: "https://row.invalid/page", title: "Fixture row", visitedAt: Date.now(), by: "you" as const, profile: "project-fixture" };
  store.set(key, [row]);
  S.history.value = [row];
  const retained = vi.spyOn(snapshots(), "forgetPages").mockResolvedValue(undefined);
  const save = mini.kv.set.bind(mini.kv);
  let refuse = true;
  const write = vi.spyOn(mini.kv, "set").mockImplementation(async (name, value, workspace) => {
    if (name === key && refuse) throw new Error("Fixture refused history write");
    await save(name, value, workspace);
  });
  const remove = () => act(() => { must(byLabel("Remove Fixture row from history")).click(); });
  try {
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    await remove();
    await vi.waitFor(() => expect(root.textContent).toContain("Browser couldn’t confirm the deletion"));
    expect(store.get(key)).toEqual([row]);
    expect(retained).not.toHaveBeenCalled();
    refuse = false;
    await remove();
    await vi.waitFor(() => expect(retained).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ url: row.url, profile: row.profile })]));
    expect(store.get(key)).toEqual([]);
  } finally { retained.mockRestore(); write.mockRestore(); }
});

it("keeps Look Again text when deleting all History is not confirmed", async () => {
  const { snapshots } = await import("../lookAgain");
  const row = { id: "host-visit", url: "https://retained.fixture.invalid/page", title: "Host visit kept", visitedAt: Date.now() };
  let refused = true;
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, path: string): Promise<T> => {
    if (method === "POST" && path === "/api/v1/data/clear-browsing") {
      if (refused) throw new Error("Fixture refused bulk History clear");
      return { cleared: 1 } as T;
    }
    return { entries: [row] } as T;
  });
  const forget = vi.spyOn(snapshots(), "forgetAll").mockResolvedValue(undefined);
  const click = (label: string) => act(() => { must(btn(label), label).click(); });
  const clearEverything = async () => {
    await click("Clear history");
    await click("Everything");
    await click("Delete");
  };
  const clearRequests = () => request.mock.calls.filter(([method, path]) => method === "POST" && path === "/api/v1/data/clear-browsing");
  try {
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    await vi.waitFor(() => expect(root.textContent).toContain(row.title));
    await clearEverything();
    await vi.waitFor(() => expect(root.textContent).toContain("Browser couldn’t confirm the deletion"));
    expect(root.textContent).toContain(row.title);
    expect(clearRequests()).toHaveLength(1);
    expect(forget).not.toHaveBeenCalled();

    refused = false;
    await clearEverything();
    await vi.waitFor(() => expect(forget).toHaveBeenCalledTimes(1));
    expect(clearRequests()).toHaveLength(2);
    expect(root.textContent).not.toContain(row.title);
    expect(root.textContent).not.toContain("Browser couldn’t confirm the deletion");
  } finally { forget.mockRestore(); request.mockRestore(); S.hostHistory.value = []; }
});

it.each(["Last hour", "Today"])("keeps the text from an unconfirmed History range clear (%s)", async (range) => {
  const { snapshots } = await import("../lookAgain");
  const now = Date.now();
  const recent = { id: "recent-host", url: "https://range-recent.fixture.invalid/article", title: "Recent fixture visit", visitedAt: now, actor: { kind: "person", profile: "project-fixture" } };
  const earlier = { id: "older-host", url: "https://range-older.fixture.invalid/article", title: "Earlier fixture visit", visitedAt: now - 2 * 86_400_000 };
  let refused = true;
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, route: string) => {
    if (method === "POST" && route === "/api/v1/data/clear-browsing") {
      if (refused) throw new Error("Synthetic Host range deletion refused");
      return { host: 1 } as T;
    }
    return { entries: [recent, earlier] } as T;
  });
  const forget = vi.spyOn(snapshots(), "forgetPages").mockResolvedValue(undefined);
  const click = (label: string) => act(async () => { must(btn(label), label).click(); });
  const clearRange = async () => { await click("Clear history"); await click(range); await click("Delete"); };
  const clears = () => request.mock.calls.filter(([method]) => method === "POST");
  try {
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    await vi.waitFor(() => expect(root.textContent).toContain(recent.title));
    await clearRange();
    await vi.waitFor(() => expect(root.textContent).toContain("Browser couldn’t confirm the deletion"));
    expect(root.textContent).toContain(recent.title);
    expect(root.textContent).toContain(earlier.title);
    expect(clears()).toHaveLength(1);
    expect(forget).not.toHaveBeenCalled();

    refused = false;
    await clearRange();
    await vi.waitFor(() => expect(forget).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ url: recent.url, profile: "project-fixture" }),
    ]));
    expect(clears()).toHaveLength(2);
    expect(root.textContent).not.toContain(recent.title);
    expect(root.textContent).toContain(earlier.title);
  } finally { forget.mockRestore(); request.mockRestore(); S.hostHistory.value = []; }
});

it.each([
  { pick: "Last hour", phrase: "from the last hour", host: 12 },
  { pick: "Today", phrase: "from today", host: 0 },
  { pick: "Last 7 days", phrase: "from the last 7 days", host: 0 },
])("confirms clearing $pick without reporting the preview as a deletion count", async ({ pick, phrase, host }) => {
  const now = new Date(2026, 11, 13, 12, 0).getTime();
  const time = vi.spyOn(Date, "now").mockReturnValue(now);
  const { snapshots } = await import("../lookAgain");
  const forget = vi.spyOn(snapshots(), "forgetPages").mockResolvedValue(undefined);
  const key = "browser.history";
  const row = { url: "https://history-receipt.fixture.invalid/", title: "One visible fixture visit", visitedAt: now - 1000, by: "you" as const };
  store.set(key, [row]);
  S.history.value = [row];
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, path: string) => {
    if (method === "GET") return { entries: [] } as T;
    if (method === "POST" && path === "/api/v1/data/clear-browsing") return { host } as T;
    throw new Error("Unexpected request in the History fixture");
  });
  const click = (label: string) => act(async () => { must(btn(label), label).click(); });
  try {
    await act(() => render(<P.HistoryPage onOpen={onOpen} />, root));
    await click("Clear history");
    await click(pick);
    expect(root.textContent).toContain(`Delete 1 page ${phrase}?`);
    // Mini's own history had nothing in the range, so Undo may follow and the question does not say otherwise.
    expect(root.textContent).not.toContain("can’t be undone");
    await click("Delete");
    const status = () => [...root.querySelectorAll('[role="status"]')].map(node => node.textContent ?? "").join(" ");
    await vi.waitFor(() => expect(status()).toMatch(/(?:Deleted|Cleared) .+\./));
    const since = pick === "Last hour" ? now - 3_600_000 : pick === "Last 7 days" ? now - 7 * 86_400_000 : new Date(2026, 11, 13).getTime();
    expect(request.mock.calls.filter(([method]) => method === "POST")).toEqual([
      ["POST", "/api/v1/data/clear-browsing", { since }],
    ]);
    expect(store.get(key)).toEqual([]);
    expect(!!btn("Undo")).toBe(host === 0);
    const confirmation = status();
    expect(confirmation).toContain(`Cleared history ${phrase}.`);
    // No count of what went: the range itself may hold a number ("the last 7 days").
    expect(confirmation.replace(phrase, "")).not.toMatch(/\b\d+\b/);
  } finally { time.mockRestore(); forget.mockRestore(); request.mockRestore(); S.history.value = []; S.hostHistory.value = []; }
});

it.each([
  { pick: "Today", kept: true }, { pick: "Today", kept: false }, { pick: "Everything", kept: false },
])("the question before clearing $pick says when it can’t be undone (kept by Mini: $kept)", async ({ pick, kept }) => {
  const row = { url: "https://history-final.fixture.invalid/", title: "A fixture visit", visitedAt: Date.now(), by: "you" as const };
  store.set("browser.history", [row]);
  S.history.value = [row];
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>() => ({
    entries: kept ? [{ id: "hist_final", url: row.url, title: row.title, visitedAt: row.visitedAt, actor: { kind: "person" } }] : [],
  }) as T);
  const click = (label: string) => act(async () => { must(btn(label), label).click(); });
  try {
    await act(() => render(<P.HistoryPage onOpen={onOpen} />, root));
    await vi.waitFor(() => expect(S.hostHistoryStatus.value).toBeUndefined());
    await click("Clear history");
    await click(pick);
    expect(root.textContent?.includes("This can’t be undone.")).toBe(kept || pick === "Everything");
  } finally { request.mockRestore(); S.history.value = []; S.hostHistory.value = []; }
});

it("cannot restore a deleted History visit from an Undo just dismissed by Clear history", async () => {
  const key = "browser.history";
  const older = { url: "https://older-undo.fixture.invalid/", title: "Older fixture visit", visitedAt: Date.now() - 2 * 86_400_000, by: "you" as const };
  const first = { url: "https://first-undo.fixture.invalid/", title: "First deleted visit", visitedAt: Date.now(), by: "you" as const };
  const outside = { url: "https://fresh-undo.fixture.invalid/", title: "New fixture visit", visitedAt: Date.now() + 1, by: "you" as const };
  const seed = (list: typeof first[]) => { store.set(key, list); S.history.value = list; };
  seed([older, first]);
  S.hostHistory.value = [];
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, path: string) =>
    (method === "POST" && path === "/api/v1/data/clear-browsing" ? { host: 0 } : { entries: [] }) as T);
  const write = vi.spyOn(mini.kv, "set");
  const click = (label: string) => act(async () => { must(btn(label), label).click(); });
  const clearRecent = async () => { await click("Clear history"); await click("Last hour"); await click("Delete"); };
  try {
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    await clearRecent();
    await vi.waitFor(() => expect(btn("Undo")).toBeDefined());
    expect(store.get(key)).toEqual([older]);

    const undo = must(btn("Undo"));
    write.mockClear();
    const clear = must(btn("Clear history"));
    await act(async () => { clear.click(); undo.click(); });
    await vi.waitFor(() => expect(btn("Last hour")).toBeDefined());
    expect(write.mock.calls.filter(([name]) => name === key)).toHaveLength(0);
    expect(store.get(key)).toEqual([older]);
    expect(root.textContent).not.toContain(first.title);

    await click("Cancel");
    await act(() => seed([older, outside]));
    await clearRecent();
    await vi.waitFor(() => expect(btn("Undo")).toBeDefined());
    await click("Undo");
    await vi.waitFor(() => expect(root.textContent).toContain(outside.title));
    expect(store.get(key)).toEqual([older, outside]);
    expect(root.textContent).not.toContain(first.title);
  } finally { write.mockRestore(); request.mockRestore(); S.history.value = []; S.hostHistory.value = []; }
});

it.each(["stay on Undo", "move to Search"] as const)("keeps keyboard recovery for an unconfirmed History Undo (%s)", async focus => {
  const key = "browser.history";
  const row = { url: "https://fixture.example/visit", title: "Kept fixture page", visitedAt: Date.now(), by: "you" as const };
  store.set(key, [row]);
  S.history.value = [row];
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, path: string): Promise<T> =>
    (method === "POST" && path === "/api/v1/data/clear-browsing" ? { host: 0 } : { entries: [] }) as T);
  const click = (label: string) => act(async () => { must(btn(label), label).click(); });
  await act(async () => { render(<P.HistoryPage onOpen={onOpen} />, root); });
  await click("Clear history");
  await click("Last hour");
  await click("Delete");
  await vi.waitFor(() => expect(store.get(key)).toEqual([]));
  await vi.waitFor(() => expect(btn("Undo"), root.textContent).toBeDefined());
  const save = mini.kv.set.bind(mini.kv);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const lost = vi.spyOn(mini.kv, "set").mockImplementationOnce(async (...args) => {
    await held;
    await save(...args);
    throw new Error("Lost the restore reply");
  });
  try {
    const undo = must(btn("Undo"));
    const search = must(q<HTMLInputElement>('input[placeholder="Search history"]'));
    undo.focus();
    await click("Undo");
    await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1));
    expect(btn("Undo")).toBe(undo);
    expect(document.activeElement).toBe(undo);
    expect(undo.getAttribute("aria-busy")).toBe("true");
    expect(root.textContent).toContain("Restoring history…");
    expect(root.textContent).not.toContain("Deleting history…");
    await click("Undo");
    expect(lost).toHaveBeenCalledTimes(1);
    if (focus === "move to Search") search.focus();

    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(root.textContent).toContain("Couldn’t put those pages back."));
    expect(store.get(key)).toEqual([row]);
    expect(btn("Undo")).toBe(undo);
    expect(document.activeElement).toBe(focus === "move to Search" ? search : undo);
    await click("Undo");
    await vi.waitFor(() => expect(root.textContent).toContain("Kept fixture page"));
    expect(store.get(key)).toEqual([row]);
    expect(btn("Undo")).toBeUndefined();
    const heading = must(q('[tabindex="-1"]'));
    expect(heading.textContent).toBe("History");
    expect(document.activeElement).toBe(focus === "move to Search" ? search : heading);
  } finally { release(); lost.mockRestore(); request.mockRestore(); }
});


it("does not replay an old bookmark change after switching workspaces", async () => {
  context.workspace = "first";
  const replacement = emptyBookmarks();
  const read = vi.spyOn(mini.kv, "get").mockImplementationOnce(async <T,>() => {
    context.workspace = "second";
    store.set("browser.bookmarks", replacement);
    return emptyBookmarks() as T;
  });
  const change = vi.fn(() => addBookmark(emptyBookmarks(), { id: "old", url: "https://first.example/", title: "First", at: 1 }));
  try {
    await expect(S.mutateBookmarks(change)).rejects.toThrow("The bookmarks workspace changed.");
    expect(read).toHaveBeenCalledWith("browser.bookmarks", "first");
    expect(change).not.toHaveBeenCalled();
    expect(store.get("browser.bookmarks")).toEqual(replacement);
  } finally { read.mockRestore(); }
});

describe("History during workspace changes", () => {
  const key = "browser.history";
  const old = { url: "https://first.example/", title: "First", visitedAt: 1, by: "you" as const };
  const current = { ...old, url: "https://second.example/", title: "Second" };
  const switchWorkspace = () => {
    context.workspace = "second";
    store.set(key, [current]);
    S.history.value = [current];
  };

  it.each(["all", "range", "row", "load"])("discards a late %s read after switching", async (action) => {
    context.workspace = "first";
    const read = vi.spyOn(mini.kv, "get").mockImplementationOnce(async <T,>() => {
      switchWorkspace();
      return [old] as T;
    });
    const requests = vi.spyOn(mini, "request").mockClear();
    try {
      if (action === "load") await S.loadHistory();
      else {
        const clear = action === "range" ? S.clearHistorySince(0) : S.clearHistory(action === "row" ? h => h.url === old.url : undefined);
        await expect(clear).rejects.toThrow("The History workspace changed.");
      }
      expect(store.get(key)).toEqual([current]);
      expect(S.history.value).toEqual([current]);
      expect(mini.request).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledWith(key, "first");
    } finally { read.mockRestore(); requests.mockRestore(); }
  });

  it.each(["all", "range"])("does not start a host %s clear after a workspace change during the local write", async (action) => {
    context.workspace = "first";
    store.set(key, [old]);
    const write = vi.spyOn(mini.kv, "set").mockImplementationOnce(async () => switchWorkspace());
    const requests = vi.spyOn(mini, "request").mockClear();
    try {
      const clear = action === "range" ? S.clearHistorySince(0) : S.clearHistory();
      await expect(clear).rejects.toThrow("The History workspace changed.");
      expect(write).toHaveBeenCalledWith(key, [], "first");
      expect(requests).not.toHaveBeenCalled();
      expect(S.history.value).toEqual([current]);
    } finally { write.mockRestore(); requests.mockRestore(); }
  });

  it("keeps queued visits and title patches out of the next workspace", async () => {
    context.workspace = "first";
    const tab = { id: "a", url: old.url, title: "", lastActive: 1, pinned: false, private: false, agent: false };
    S.noteVisit(tab, old.url, old.title);
    S.noteTitle(tab, current.url, "First workspace title");
    switchWorkspace();
    await S.flushHistory();
    expect(store.get(key)).toEqual([current]);
    expect(S.history.value).toEqual([current]);
  });
});

it("does not restore an old History deletion into a newly selected workspace", async () => {
  const key = "browser.history";
  const row = { url: "https://fixture.example/old-workspace", title: "Old workspace visit", visitedAt: Date.now(), by: "you" as const };
  const replacement = { ...row, url: "https://fixture.example/current-workspace", title: "Current workspace visit" };
  context.workspace = "first";
  store.set(key, [row]);
  S.history.value = [row];
  const request = vi.spyOn(mini, "request").mockImplementation(async <T,>(method: string, path: string): Promise<T> =>
    (method === "POST" && path === "/api/v1/data/clear-browsing" ? { host: 0 } : { entries: [] }) as T);
  const click = (label: string) => act(async () => { must(btn(label), label).click(); });
  try {
    await act(async () => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    await click("Clear history");
    await click("Last hour");
    await click("Delete");
    await vi.waitFor(() => expect(btn("Undo")).toBeDefined());
    context.workspace = "second";
    store.set(key, [replacement]);
    await click("Undo");
    await flush();
    expect(store.get(key)).toEqual([replacement]);
    expect(btn("Undo")).toBeUndefined();
  } finally { request.mockRestore(); }
});

it("keeps bookmarks to different sections of the same page as separate entries", () => {
  const first = "https://fixture.example/guide#Requirements";
  const second = "https://fixture.example/guide#Examples";
  let saved = addBookmark(emptyBookmarks(), { id: "req", url: first, title: "Requirements", at: 1 });
  saved = addBookmark(saved, { id: "ex", url: second, title: "Examples", at: 2 });
  saved = addBookmark(saved, { id: "same", url: first, title: "Updated requirements", at: 3 });
  expect(saved.items).toHaveLength(2);
  expect(findBookmark(saved, first)).toMatchObject({ id: "req", title: "Updated requirements", url: first });
  expect(findBookmark(saved, second)).toMatchObject({ id: "ex", title: "Examples", url: second });

  const file = `<DL><DT><A HREF="${first}">Requirements</A><DT><A HREF="${second}">Examples</A></DL>`;
  const scanned = parseBookmarkHtml(file, { existing: [first] });
  expect(scanned.items.map(row => row.url)).toEqual([second]);
  expect(scanned.skipped.duplicate).toBe(1);
});

describe("Middle-click on history rows and start tiles", () => {
  const middle = async (el: HTMLElement) => {
    const down = new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true });
    const aux = new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true });
    await act(async () => { el.dispatchEvent(down); el.dispatchEvent(aux); });
    return { down, aux };
  };
  afterEach(() => { S.history.value = []; });

  it("opens a history row in the background in the profile it was visited in", async () => {
    S.history.value = [{ url: "https://example.com/project", title: "Example project page", visitedAt: Date.now(), by: "you", profile: "proj" }];
    S.hostHistory.value = [];
    const bg = vi.fn();
    await act(() => { render(<P.HistoryPage onOpen={onOpen} onOpenBackground={bg} />, root); });
    const { down, aux } = await middle(must(q<HTMLButtonElement>(".hist-row .lnk")));
    expect(bg).toHaveBeenCalledExactlyOnceWith("https://example.com/project", "proj");
    expect(onOpen).not.toHaveBeenCalled();
    expect(down.defaultPrevented && aux.defaultPrevented).toBe(true);
  });

  it("opens a recent start tile in the background and leaves the tab alone", async () => {
    S.history.value = [{ url: "https://a.fixture.invalid/", title: "Fixture A", visitedAt: 1, by: "you" }];
    P.startersHidden.value = false;
    P.startPick.value = "recent";
    const bg = vi.fn();
    await act(() => { render(<P.StartPage onOpen={onOpen} onOpenBackground={bg} privateTab={false} />, root); });
    await flush();
    await middle(must(q<HTMLButtonElement>('[aria-label="Recently visited"] .start-tile')));
    expect(bg).toHaveBeenCalledExactlyOnceWith("https://a.fixture.invalid/");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("opens a suggested site in the background", async () => {
    P.startersHidden.value = false;
    const bg = vi.fn();
    await act(() => { render(<P.StartPage onOpen={onOpen} onOpenBackground={bg} privateTab={false} />, root); });
    await flush();
    await middle(must(q<HTMLButtonElement>(".starter-open")));
    expect(bg).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("leaves a primary click and a page without the prop as they were", async () => {
    S.history.value = [{ url: "https://a.fixture.invalid/", title: "Fixture A", visitedAt: 1, by: "you" }];
    S.hostHistory.value = [];
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    const row = must(q<HTMLButtonElement>(".hist-row .lnk"));
    const { down } = await middle(row);
    expect(down.defaultPrevented).toBe(false);
    await act(() => row.click());
    expect(onOpen).toHaveBeenCalledOnce();
  });
});

describe("BookmarksPage sort", () => {
  const mark = (id: string, title: string, url: string, addedAt: number) => ({ id, title, url, folder: null, addedAt });
  const ids = () => [...root.querySelectorAll<HTMLElement>("button[data-bookmark-id]")].map((b) => b.dataset.bookmarkId);
  const sorter = () => q<HTMLSelectElement>('select[aria-label="Sort bookmarks"]');
  const pick = async (v: string) => { await act(async () => { const s = must(sorter(), "sort picker"); s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); }); await flush(); };
  const mount = async () => { await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); }); await flush(); };
  const marks = [mark("a", "banana", "https://b.test/", 2), mark("b", "Apple", "https://a.test/", 3), mark("c", "cherry", "https://c.test/", 1)];

  it("shows the saved order first, re-orders the view only, and keeps the choice", async () => {
    S.bookmarks.value = { folders: [], items: marks };
    await mount();
    expect(ids()).toEqual(["a", "b", "c"]);
    await pick("newest");
    expect(ids()).toEqual(["b", "a", "c"]);
    await pick("title");
    expect(ids()).toEqual(["b", "a", "c"]);
    expect(S.bookmarks.value.items.map((x) => x.id)).toEqual(["a", "b", "c"]);
    await vi.waitFor(() => expect(store.get(P.BOOKMARK_ORDER_KEY)).toBe("title"));
    await pick("saved");
    expect(ids()).toEqual(["a", "b", "c"]);
    await vi.waitFor(() => expect(store.get(P.BOOKMARK_ORDER_KEY)).toBe("saved"));
  });

  it("reads a stored choice, ignores an unknown one, and hides the picker with one bookmark", async () => {
    store.set(P.BOOKMARK_ORDER_KEY, "newest");
    S.bookmarks.value = { folders: [], items: marks };
    await mount();
    await vi.waitFor(() => expect(ids()).toEqual(["b", "a", "c"]));
    act(() => { render(null, root); });
    P.bookmarkOrder.value = null; store.set(P.BOOKMARK_ORDER_KEY, "sideways");
    await mount();
    expect(ids()).toEqual(["a", "b", "c"]);
    act(() => { render(null, root); });
    S.bookmarks.value = { folders: [], items: marks.slice(0, 1) };
    await mount();
    expect(sorter()).toBeNull();
  });
});

describe("Clear cookies and site data on the History page (PAR10)", () => {
  it("opens its choices next to Clear history and clears nothing by opening", async () => {
    const request = vi.spyOn(mini, "request").mockImplementation(async <T,>() => ({ entries: [] }) as T);
    const cap = vi.spyOn(mini, "cap");
    try {
      await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
      const open = must(btn("Clear cookies and site data"), "Clear cookies and site data");
      expect(open.getAttribute("aria-expanded")).toBe("false");
      await act(() => open.click());
      expect(q('section[aria-label="Clear cookies and site data"]')).not.toBeNull();
      expect(open.getAttribute("aria-expanded")).toBe("true");
      expect(cap.mock.calls.some(([, op]) => op === "data.clear")).toBe(false);
      await act(() => must(btn("Cancel"), "Cancel").click());
      expect(q('section[aria-label="Clear cookies and site data"]')).toBeNull();
      expect(cap.mock.calls.some(([, op]) => op === "data.clear")).toBe(false);
    } finally { cap.mockRestore(); request.mockRestore(); }
  });

  it("is not offered in a private or Agent tab", async () => {
    const request = vi.spyOn(mini, "request").mockImplementation(async <T,>() => ({ entries: [] }) as T);
    try {
      for (const viewer of [{ private: true, agent: false }, { private: false, agent: true }]) {
        await act(() => { render(<P.HistoryPage onOpen={onOpen} viewer={viewer} />, root); });
        expect(btn("Clear cookies and site data")).toBeUndefined();
        await act(() => { render(null, root); });
      }
    } finally { request.mockRestore(); }
  });
});

// ---------------------------------------------------------------- importing open tabs

const live = await import("../live");
const tabsMod = await import("../core/tabs");
const arcFile = (urls: { pinned: string[]; other: string[] }) => JSON.stringify({ sidebar: { containers: [{
  topAppsContainerIDs: ["fav"],
  spaces: [{ id: "s", containerIDs: ["unpinned", "unpin"] }],
  items: [
    ...urls.pinned.flatMap((u, i) => [`f${i}`, { id: `f${i}`, parentID: "fav", data: { tab: { savedURL: u, savedTitle: `Pinned ${i}` } } }]),
    ...urls.other.flatMap((u, i) => [`u${i}`, { id: `u${i}`, parentID: "unpin", data: { tab: { savedURL: u, savedTitle: `Other ${i}` } } }]),
  ],
} ] } });
const ARC = arcFile({ pinned: ["https://pin-a.example/", "https://pin-b.example/"], other: ["https://other-a.example/"] });

describe("Import bookmarks or tabs…: open tabs", () => {
  const pickFile = async (text: string, name = "StorableSidebar.json") => {
    const input = must(q<HTMLInputElement>('input[type="file"]'), "the file input");
    Object.defineProperty(input, "files", { value: [new File([text], name, { type: "application/json" })], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
  };
  const tick = async (name: string) => {
    const box = must([...must(preview(), "the window").querySelectorAll<HTMLLabelElement>("label.mini-check")].find((l) => l.textContent?.startsWith(`${name} `))?.querySelector("input"), name);
    await act(async () => { box.click(); });
  };
  const urls = () => S.tabs.value.tabs.map((t) => t.url);
  beforeEach(() => {
    S.tabs.value = tabsMod.emptyTabs();
    live.toasts.value = [];
  });

  it("Import bookmarks or tabs… opens the tabs window for an Arc file and opens the ticked tabs on Import", async () => {
    await mount();
    await pickFile(ARC);
    await vi.waitFor(() => expect(dlgBtn("Import")).toBeTruthy());
    expect(preview()?.getAttribute("aria-label")).toBe("Import from “StorableSidebar.json”");
    expect(preview()?.textContent).toContain("Pinned tabs (2)");
    expect(preview()?.textContent).toContain("Other open tabs (1)");
    await importNow();
    await vi.waitFor(() => expect(preview()).toBeNull());
    expect(urls()).toEqual(["https://pin-a.example/", "https://pin-b.example/"]);
    expect(S.tabs.value.tabs.every((t) => t.pinned && t.sleeping)).toBe(true);
    expect(q(".imp-status")?.textContent).toBe("Opened 2 tabs");
    expect(live.toasts.value.at(-1)?.text).toBe("Opened 2 tabs");
    expect(live.toasts.value.at(-1)?.action?.label).toBe("Undo");
  });

  it.each([
    { kind: "tabs", name: "StorableSidebar.json", text: () => ARC },
    { kind: "bookmarks", name: "bookmarks.html", text: () => CHROME },
  ])("Escape on the $kind window puts focus back on the Import button", async ({ name, text }) => {
    await mount();
    const opener = must(btn("Import bookmarks or tabs…"), "the Import button");
    opener.focus();
    expect(document.activeElement).toBe(opener);
    await pickFile(text(), name);
    await vi.waitFor(() => expect(dlgBtn("Import")).toBeTruthy());
    // Chrome drops focus from a button the moment it becomes disabled; the window then opens with focus on the page body.
    if (document.activeElement === opener) opener.blur();
    await act(async () => { must(preview(), "the window").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(preview()).toBeNull());
    expect(opener.disabled).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("a file with nothing to import gives the keyboard back to the Import button", async () => {
    await mount();
    const opener = must(btn("Import bookmarks or tabs…"), "the Import button");
    opener.focus();
    const input = must(q<HTMLInputElement>('input[type="file"]'), "the file input");
    let read!: (text: string) => void;
    const file = new File([], "notes.txt");
    vi.spyOn(file, "text").mockReturnValue(new Promise<string>((resolve) => { read = resolve; }));
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(opener.disabled).toBe(true);
    // Chrome drops focus from a button the moment it becomes disabled.
    if (document.activeElement === opener) opener.blur();
    await act(async () => { read("just some words"); });
    await vi.waitFor(() => expect(q(".imp-status")?.textContent).toBe("No bookmarks or tabs found in that file"));
    expect(document.activeElement).toBe(opener);
  });

  it("a bookmarks file still opens the folder window (unchanged)", async () => {
    await mount();
    await pickFile(CHROME, "bookmarks.html");
    await vi.waitFor(() => expect(dlgBtn("Import")).toBeTruthy());
    expect(preview()?.querySelector(".imp-tree")?.getAttribute("aria-label")).toBe("Folders in the file");
    expect(preview()?.textContent).not.toContain("Pinned tabs");
  });

  it('an unrecognised file says "No bookmarks or tabs found in that file"', async () => {
    await mount();
    await pickFile("just some words\nand more words", "notes.txt");
    expect(q(".imp-status")?.textContent).toBe("No bookmarks or tabs found in that file");
    expect(preview()).toBeNull();
  });

  it('all tabs already open says "Those tabs are already open"', async () => {
    S.tabs.value = { ...tabsMod.emptyTabs(), tabs: [{ id: "x", url: "https://other-a.example/", title: "", group: null, pinned: false, private: false, agent: false, lastActive: 1, openedAt: 1 }] };
    await mount();
    await pickFile("https://other-a.example/\n", "list.txt");
    expect(q(".imp-status")?.textContent).toBe("Those tabs are already open");
    expect(preview()).toBeNull();
  });

  it("Undo in the toast closes exactly the imported tabs", async () => {
    const mine = await (await import("../tabActions")).openTab("https://mine.example/");
    await mount();
    await pickFile(ARC);
    await tick("Other open tabs");
    await importNow();
    await vi.waitFor(() => expect(urls()).toHaveLength(4));
    await vi.waitFor(() => expect(live.toasts.value.at(-1)?.action).toBeTruthy());
    const undo = must(live.toasts.value.at(-1)?.action, "Undo");
    await act(async () => { undo.run(); });
    await vi.waitFor(() => expect(urls()).toEqual(["https://mine.example/"]));
    expect(S.tabs.value.tabs[0]?.id).toBe(mine);
  });

  it("a workspace change between choosing the file and pressing Import opens nothing", async () => {
    context.workspace = "one";
    await mount();
    await pickFile(ARC);
    await vi.waitFor(() => expect(dlgBtn("Import")).toBeTruthy());
    context.workspace = "two"; announceFrameContext();
    await flush();
    expect(preview()).toBeNull();
    expect(urls()).toEqual([]);
    expect(q(".imp-status")?.textContent).toBe("The bookmarks workspace changed. Choose the bookmark file again.");
  });
});

describe("History: one site, one day", () => {
  const noon = (daysAgo: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - daysAgo); return d.getTime(); };
  const visits = [
    { url: "https://maps.fixture.invalid/", title: "Maps", visitedAt: noon(9), by: "you" as const },
    { url: "https://www.shop.fixture.invalid/lamps", title: "Lamps", visitedAt: noon(3), by: "you" as const },
    { url: "https://news.fixture.invalid/", title: "News", visitedAt: noon(3) + 1, by: "you" as const },
    { url: "https://shop.fixture.invalid/chairs", title: "Chairs", visitedAt: noon(1), by: "agent" as const },
  ];
  const show = async () => {
    S.history.value = visits; S.hostHistory.value = [];
    await act(() => { render(<P.HistoryPage onOpen={onOpen} />, root); });
    await act(() => { S.hostHistoryStatus.value = undefined; });
  };
  const titles = () => [...root.querySelectorAll(".hist-row .ti")].map((x) => x.textContent);
  const day = () => q<HTMLSelectElement>('select[aria-label="Day"]');
  const pickDay = (value: string) => act(() => { const el = must(day(), "Day"); el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
  const moreFromSite = async (row: string) => {
    await act(() => must(byLabel(`More for ${row}`), "More").click());
    await act(() => must([...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.includes("More from this site")), "row").click());
  };
  afterEach(() => { S.history.value = []; });

  it("shows only one site from a row's menu, with the keyboard on the chip that leads back", async () => {
    await show();
    await moreFromSite("Lamps");
    expect(titles()).toEqual(["Chairs", "Lamps"]); // www. is the same site
    expect(q(".hist-found")?.textContent).toBe("2 found");
    const chip = must(byLabel("Only shop.fixture.invalid. Show every site"), "chip");
    expect(document.activeElement).toBe(chip);
    await act(() => must(byLabel("More for Lamps"), "More").click());
    expect(document.body.querySelector('[role="menu"]')?.textContent).not.toContain("More from this site");
    await act(() => must(byLabel("More for Lamps"), "More").click()); // closes its menu again
    await act(() => chip.click());
    expect(titles()).toHaveLength(4);
    expect(document.activeElement).toBe(q('input[placeholder="Search history"]'));
  });

  it("lists only the days that hold pages, and shows the one chosen", async () => {
    await show();
    const options = [...must(day(), "Day").options];
    expect(options.map((o) => o.textContent).slice(0, 2)).toEqual(["Any day", "Yesterday"]);
    expect(options).toHaveLength(4);
    await pickDay(must(options[2]).value);
    expect(titles()).toEqual(["News", "Lamps"]);
    await moreFromSite("News"); // a site is shown over every day
    expect(titles()).toEqual(["News"]);
    expect(day()?.value).toBe("");
  });

  it("offers all of history again when nothing fits the site and the day", async () => {
    await show();
    await moreFromSite("News");
    await pickDay(must(must(day()).options[1]).value);
    expect(root.textContent).toContain("No matching pages");
    expect(root.textContent).toContain("Nothing here fits everything you chose.");
    await act(() => must(btn("Show all history")).click());
    expect(titles()).toHaveLength(4);
  });

  it("goes back to every day when the chosen day's last page is removed, and offers no Day for a single day", async () => {
    await show();
    await pickDay(must(must(day()).options[3]).value);
    expect(titles()).toEqual(["Maps"]);
    await act(() => { S.history.value = visits.slice(1); });
    expect(titles()).toHaveLength(3);
    await act(() => { S.history.value = visits.slice(3); });
    expect(day()).toBeNull();
  });
});

describe("Export bookmarks", () => {
  it("saves every bookmark in one file, says so, and is not there with nothing to export", async () => {
    const files: { name: string; data: Blob }[] = [];
    const blobs: Blob[] = [];
    const made = vi.spyOn(URL, "createObjectURL").mockImplementation((data) => { if (data instanceof Blob) blobs.push(data); return "blob:fixture"; });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { files.push({ name: this.download, data: must(blobs.at(-1)) }); });
    const { toasts } = await import("../live");
    toasts.value = [];
    try {
      await act(() => { render(<P.BookmarksPage onOpen={onOpen} />, root); });
      expect(btn("Export bookmarks")).toBeUndefined();
      await act(() => { S.bookmarks.value = { folders: [{ id: "f1", name: "Reading" }], items: [{ id: "a", url: "https://one.test/", title: "One", folder: "f1", addedAt: 1 }] }; });
      await act(() => must(btn("Export bookmarks")).click());
      expect(files).toHaveLength(1);
      expect(files[0]?.name).toMatch(/^bookmarks-\d{4}-\d\d-\d\d\.html$/);
      const text = await must(files[0]).data.text();
      expect(text).toContain("<H3>Reading</H3>");
      expect(text).toContain('HREF="https://one.test/"');
      expect(toasts.value.at(-1)?.text).toMatch(/^Saving 1 bookmark as bookmarks-.*\.html to your downloads\.$/);
    } finally { made.mockRestore(); click.mockRestore(); toasts.value = []; }
  });
});

describe("Bookmarks: several at once", () => {
  const five = () => ({
    folders: [{ id: "f1", name: "Reading" }, { id: "f2", name: "Work" }],
    items: ["Zero", "One", "Two", "Three", "Four"].map((title, i) => ({ id: `b${i}`, url: `https://${title.toLowerCase()}.test/`, title, folder: i % 2 ? "f1" : null, addedAt: i + 1 })),
  });
  const openTab = vi.fn(async (_url: string, _after?: string) => "tab");
  const show = async () => {
    const saved = five();
    S.bookmarks.value = saved; await mini.kv.set("browser.bookmarks", saved); openTab.mockClear();
    await act(() => { render(<P.BookmarksPage onOpen={onOpen} onOpenBackground={openTab} />, root); });
    await act(() => must(btn("Select"), "Select").click());
    return saved;
  };
  const row = (id: string) => must(q<HTMLButtonElement>(`button[data-bookmark-id="${id}"]`), id);
  const press = (id: string, init: MouseEventInit = {}) => act(() => { row(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
  const bar = () => q("fieldset.bm-picked");
  const said = () => [...root.querySelectorAll(".said")].map((x) => x.textContent).join(" ");

  it("ticks rows instead of opening them, and offers actions only once one is ticked", async () => {
    await show();
    expect(bar()?.textContent).toBe("Choose bookmarksSelect allDone");
    await press("b1");
    expect(onOpen).not.toHaveBeenCalled();
    expect(row("b1").getAttribute("aria-pressed")).toBe("true");
    expect(bar()?.textContent).toContain("1 selected");
    expect(btn("Remove")).toBeDefined();
    await press("b3", { shiftKey: true });
    expect(bar()?.textContent).toContain("3 selected");
    await press("b2");
    expect(bar()?.textContent).toContain("2 selected");
    await act(() => { row("b2").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(btn("Select"));
    await press("b1");
    expect(onOpen).toHaveBeenCalledWith("https://one.test/");
  });

  it("hands the ticked ones to Recipes by address and title, and never one saved from a private tab", async () => {
    const ask = vi.spyOn(mini, "request").mockResolvedValue([{ id: "dev.mini.recipes", enabled: true }] as never), openView = vi.spyOn(mini.ui, "openView").mockImplementation((() => undefined) as never);
    try {
      const saved = await show();
      S.bookmarks.value = { ...saved, items: saved.items.map((x) => (x.id === "b2" ? { ...x, private: true as const } : x)) };
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      await press("b1"); await press("b2"); await press("b3");
      await act(() => must(btn("Run a recipe…"), "Run a recipe").click());
      expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { forThings: {
        things: [{ kind: "page", url: "https://one.test/", title: "One" }, { kind: "page", url: "https://three.test/", title: "Three" }], left: [{ why: "private", n: 1 }] } } });
      await press("b1"); await press("b3");
      expect(btn("Run a recipe…")).toBeUndefined();
    } finally { ask.mockRestore(); openView.mockRestore(); }
  });

  it("removes them together, and one Undo puts each back in its place and folder", async () => {
    const saved = await show();
    await press("b0"); await press("b3");
    await act(() => must(btn("Remove")).click());
    await vi.waitFor(() => expect(S.bookmarks.value.items.map((x) => x.id)).toEqual(["b1", "b2", "b4"]));
    await vi.waitFor(() => expect(said()).toContain("Removed 2 bookmarks."));
    expect(bar()).toBeNull();
    await act(() => must(btn("Undo")).click());
    await vi.waitFor(() => expect(S.bookmarks.value).toEqual(saved));
    expect(said()).toBe("");
    expect(await mini.kv.get("browser.bookmarks")).toEqual(saved);
  });

  it("moves them together, and Undo files each back where it was", async () => {
    const saved = await show();
    await press("b0"); await press("b1");
    const move = must(q<HTMLSelectElement>('select[aria-label="Move the selected bookmarks to a folder"]'));
    await act(() => { move.value = "f2"; move.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(said()).toContain("Moved 2 bookmarks to “Work”."));
    expect(S.bookmarks.value.items.map((x) => x.folder)).toEqual(["f2", "f2", null, "f1", null]);
    await act(() => must(btn("Undo")).click());
    await vi.waitFor(() => expect(S.bookmarks.value).toEqual(saved));
  });

  it("opens them in the background in list order", async () => {
    await show();
    await press("b4"); await press("b1");
    await act(async () => { must(btn("Open")).click(); });
    await vi.waitFor(() => expect(said()).toContain("Opened 2 bookmarks in the background."));
    expect(openTab.mock.calls.map(([url]) => url)).toEqual(["https://one.test/", "https://four.test/"]);
  });

  it("never acts on a ticked bookmark the search hides", async () => {
    await show();
    await act(() => must(btn("Select all")).click());
    expect(btn("Select all")).toBeUndefined();
    const search = must(q<HTMLInputElement>('input[placeholder="Search bookmarks"]'));
    await act(() => { search.value = "two"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(bar()?.textContent).toContain("1 selected");
    await act(() => must(btn("Remove")).click());
    await vi.waitFor(() => expect(S.bookmarks.value.items.map((x) => x.id)).toEqual(["b0", "b1", "b3", "b4"]));
  });

  it("keeps the ticks and says so when the change is refused", async () => {
    await show();
    await press("b0");
    const write = vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("Fixture refused the write"));
    try {
      await act(() => must(btn("Remove")).click());
      await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toContain("Couldn’t change those bookmarks."));
      expect(bar()?.textContent).toContain("1 selected");
    } finally { write.mockRestore(); }
  });
});

describe("New Tab: keep a site, or take it off Recent", () => {
  const visit = (host: string, at: number) => ({ url: `https://${host}.test/`, title: host, visitedAt: at, by: "you" as const });
  const names = () => [...root.querySelectorAll(".start-tile .n")].map((x) => x.textContent);
  const tile = (name: string) => must([...root.querySelectorAll<HTMLElement>(".start-tile")].find((x) => x.querySelector(".n")?.textContent === name), name);
  const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const choose = async (name: string, text: string) => {
    tile(name).focus();
    await act(() => { tile(name).dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })); });
    await act(async () => { must(items().find((x) => x.textContent?.startsWith(text)), text).click(); });
    await flush();
  };
  const toasts = async () => (await import("../live")).toasts;
  const show = async () => {
    P.startPick.value = "recent";
    S.history.value = ["Old", "Four", "Three", "Two", "One"].map((h, i) => visit(h, i + 1));
    await mount();
  };
  afterEach(async () => { S.history.value = []; P.startPick.value = null; (await toasts()).value = []; });

  it("keeps a site first however long ago it was visited, says so, and lets it go again", async () => {
    await show();
    expect(names()).toEqual(["One", "Two", "Three", "Four"]);
    await choose("Four", "Keep on New Tab");
    expect(names()).toEqual(["Four", "One", "Two", "Three"]);
    expect(tile("Four").textContent).toContain("Kept on New Tab");
    expect((await toasts()).value.at(-1)?.text).toBe("Kept “Four” on New Tab");
    await act(() => { S.history.value = [...S.history.value, visit("Five", 9)]; });
    expect(names()).toEqual(["Four", "Five", "One", "Two"]);
    await choose("Four", "Stop keeping on New Tab");
    expect(names()).toEqual(["Five", "One", "Two", "Three"]);
    expect(store.get(START_SITES_KEY)).toEqual({ kept: [], off: [] });
  });

  it("takes a site off for good, moves the keyboard on, and Undo puts it back", async () => {
    await show();
    await choose("Two", "Don’t show this site here");
    expect(names()).toEqual(["One", "Three", "Four", "Old"]);
    expect(document.activeElement).toBe(tile("Three"));
    await act(() => { S.history.value = [...S.history.value, visit("Two", 9)]; }); // visited again: still off
    expect(names()).toEqual(["One", "Three", "Four", "Old"]);
    const last = must((await toasts()).value.at(-1));
    expect(last.text).toBe("two.test won’t show in Recent");
    await act(async () => { last.action?.run(); });
    await flush();
    expect(names()).toEqual(["Two", "One", "Three", "Four"]);
  });

  it("can bring hidden sites back later, also when none is left to show", async () => {
    store.set(START_SITES_KEY, { kept: [], off: ["one.test", "two.test", "three.test", "four.test", "old.test"] });
    await show();
    expect(names()).toEqual([]);
    expect(btn("Hide suggestions")).toBeUndefined(); // not a fresh install
    await act(async () => { must(btn("Show hidden sites again")).click(); });
    await flush();
    expect(names()).toEqual(["One", "Two", "Three", "Four"]);
  });

  it("changes nothing and says so when the choice cannot be saved", async () => {
    await show();
    const write = vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("Fixture refused the write"));
    const toastError = vi.fn();
    const ui = mini.ui;
    mini.ui = { ...ui, toastError };
    try {
      await choose("One", "Don’t show this site here");
      expect(names()).toEqual(["One", "Two", "Three", "Four"]);
      expect(toastError).toHaveBeenCalledWith("Mini couldn’t save that. Try again.");
    } finally { write.mockRestore(); mini.ui = ui; }
  });

  it("offers neither on bookmarks", async () => {
    S.bookmarks.value = { folders: [], items: [{ id: "a", url: "https://a.test/", title: "A", folder: null, addedAt: 1 }] };
    P.startPick.value = "bookmarks";
    await mount();
    await act(() => { tile("A").dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })); });
    expect(items().map((x) => x.textContent).join()).not.toMatch(/New Tab|Don’t show/);
  });
});
