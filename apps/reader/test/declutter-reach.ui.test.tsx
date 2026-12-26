// @vitest-environment happy-dom
// The reachability proof for the calmer Reader: every control that moved out of plain sight is not shown at rest, is
// reached in at most two presses from where it now lives, and its shortcut still works. The whole App runs on a session
// already reading a 300-page workspace PDF; only opening a file and drawing pages are stand-ins (as in app-keys).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import type { LifecycleInfo } from "@mini/sdk";
import type { Prefs } from "../src/core";
import type { ReaderSession } from "../src/session";
import type { PageScrollerHandle } from "../src/view/PageScroller";
import { setCanAddToProject } from "@mini/kit";
import * as printEngine from "../src/view/print";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };

const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[],
  saved: [] as Partial<Prefs>[],
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, context: undefined,
    on: (_name: string, _cb: (info: LifecycleInfo) => void) => () => {},
    handle: () => () => {},
    ui: { setTitle: () => {}, toast: () => {} },
    intents: { initial: () => null, send: async () => ({ ok: true }) },
    typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));

vi.mock("../src/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/session")>();
  class ReadingSession extends m.ReaderSession {
    constructor() {
      super();
      this.state = { ...this.state, status: "ready", name: "long.pdf", title: "Long", path: "papers/long.pdf", pages: 300, page: 150, generation: 1 };
      this.doc = {} as never;
      h.sessions.push(this);
    }
  }
  return { ...m, ReaderSession: ReadingSession };
});

vi.mock("../src/api", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/api")>();
  return {
    ...m,
    api: {
      ...m.api,
      prefs: () => new Promise(() => {}),
      library: () => new Promise(() => {}),
      savePrefs: async (p: Partial<Prefs>) => { h.saved.push(p); return { prefs: p }; },
      saveProgress: async () => ({}),
    },
  };
});

vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ handle }: { handle(h: PageScrollerHandle | null): void }) => {
    useLayoutEffect(() => {
      handle({ scrollToPage: () => {} });
      return () => handle(null);
    }, []);
    return <div class="pages" />;
  },
}));

vi.mock("../src/view/Presentation", () => ({
  Presentation: () => <div class="presentation-stand-in" />,
}));

const { App, Empty } = await import("../src/App");

const host = document.createElement("div");
document.body.append(host);
const session = () => must(h.sessions[0]);
const key = (k: string, over: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over }));
const settle = (ms = 500) => new Promise((r) => setTimeout(r, ms));
const press = async (el: HTMLElement) => { await act(() => { el.click(); }); };
const byLabel = (label: string, root: ParentNode = host) => root.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const byText = (text: string, root: ParentNode = host) =>
  [...root.querySelectorAll<HTMLElement>("button, summary, [role=menuitem], [role=menuitemradio]")].find((b) => b.textContent?.trim() === text) ?? null;
/** Shown means in the DOM and not inside a closed disclosure (happy-dom keeps a closed `<details>` body in the DOM). */
const shown = (el: Element | null) => !!el && !el.closest("details:not([open]) > :not(summary)");

beforeEach(async () => {
  h.saved.length = 0;
  await act(async () => { render(<App />, host); });
});
afterEach(async () => { await act(async () => { render(null, host); }); });

describe("Appearance holds the page-view settings", () => {
  const openAppearance = async () => {
    await press(must(host.querySelector<HTMLElement>('button[aria-label="Appearance"]')));
    return must(host.querySelector<HTMLElement>(".pop.appearance"));
  };

  it.each(["Rotate left", "Rotate right", "Scroll", "Side by side"])("%s: hidden at rest, one press away", async (label) => {
    expect(byLabel(label)).toBeNull();
    const pop = await openAppearance();
    expect(shown(byLabel(label, pop))).toBe(true);
  });

  it.each(["Extra contrast", "Hand tool", "Show as"])("%s: hidden at rest, two presses away under More options", async (label) => {
    expect(byLabel(label)).toBeNull();
    const pop = await openAppearance();
    const fold = must(pop.querySelector<HTMLDetailsElement>("details.more-opts"));
    expect(fold.open).toBe(false);
    expect(shown(byLabel(label, pop))).toBe(false);
    await press(must(fold.querySelector<HTMLElement>("summary")));
    expect(fold.open).toBe(true);
    expect(shown(byLabel(label, pop))).toBe(true);
  });

  it("puts focus on the checked Reading mode, not on another group's checked radio", async () => {
    const pop = await openAppearance();
    await act(async () => {});
    expect(document.activeElement?.closest('[aria-label="Reading mode"]')).not.toBeNull();
    expect(pop.contains(document.activeElement)).toBe(true);
  });
});

describe("Zoom keeps the fits up front", () => {
  it("shows the eight sizes after Other sizes…", async () => {
    const percents = () => [...host.querySelectorAll(".pop [role=menuitem]")].filter((b) => /^\d+%$/.test(b.textContent ?? ""));
    await press(must(host.querySelector<HTMLElement>('button[aria-label^="Zoom "]')));
    expect(percents()).toHaveLength(0);
    await press(must(byText("Other sizes…")));
    expect(percents()).toHaveLength(8);
    expect(document.activeElement).toBe(percents()[0]);
  });
});

describe("More keeps the everyday rows and folds the rest behind More…", () => {
  const ROWS = ["Print", "Present", "Save PDF to Notes", "Where you used this PDF", "Add to a task…", "Properties", "Keyboard shortcuts"];

  it.each(ROWS)("%s: hidden at rest, two presses away", async (row) => {
    await press(must(host.querySelector<HTMLElement>('button[aria-label="More"]')));
    expect(byText(row)).toBeNull();
    await press(must(byText("More…")));
    expect(shown(byText(row))).toBe(true);
  });
});

describe("a scan is not offered what needs its words", () => {
  const ROWS = ["Ask the Agent about this page", "Save page to Notes"];
  it("draws the two rows for a PDF with text, and none of them for a scan", async () => {
    await press(must(host.querySelector<HTMLElement>('button[aria-label="More"]')));
    for (const row of ROWS) expect(byText(row), row).not.toBeNull();
    await act(() => { session().state = { ...session().state, textless: true }; session().observe(151); });
    for (const row of ROWS) expect(byText(row), row).toBeNull();
    expect(byText("Save a copy")).not.toBeNull();
    // The session outlives a test: the next one reads a PDF with words again.
    await act(() => { session().state = { ...session().state, textless: false }; session().observe(152); });
  });
});

describe("Find shows its steps, options and Results only with a query", () => {
  it("reveals Previous, Next, the options and the Results tab after typing", async () => {
    await act(() => { key("s"); });
    await act(() => { key("f", { ctrlKey: true }); });
    const field = must(host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]'));
    const tabs = () => [...host.querySelectorAll(".side [role=tab]")].map((t) => t.textContent?.trim() ?? "");
    for (const label of ["Previous match", "Next match", "Match case", "Whole words"]) expect(byLabel(label)).toBeNull();
    expect(tabs().some((t) => t.startsWith("Results"))).toBe(false);
    await act(() => { field.value = "x"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    for (const label of ["Previous match", "Next match", "Match case", "Whole words"]) expect(shown(byLabel(label))).toBe(true);
    await vi.waitFor(() => expect(tabs().some((t) => t.startsWith("Results"))).toBe(true));
  });
});

describe("the keys keep working", () => {
  it("h switches Extra contrast and Shift+H the hand tool", async () => {
    await act(() => { key("h"); });
    await settle();
    expect(h.saved.at(-1)).toMatchObject({ hdr: true });
    expect(host.querySelector(".reader")?.getAttribute("data-hdr")).toBe("on");
    await act(() => { key("H", { shiftKey: true }); });
    await settle();
    expect(h.saved.at(-1)).toMatchObject({ tool: "hand" });
  });

  it("Shift+R rotates the page", async () => {
    await act(() => { key("R", { shiftKey: true }); });
    expect(session().state.rotation).toBe(90);
  });

  it.each([
    ["Mod+P", "Print", () => key("p", { ctrlKey: true })],
    ["Mod+I", "Properties", () => key("i", { ctrlKey: true })],
    ["?", "Keyboard shortcuts", () => key("?")],
  ] as const)("%s opens %s", async (_keys, label, go) => {
    const print = vi.spyOn(printEngine, "printPages").mockResolvedValue("unavailable");
    try {
      await act(() => { go(); });
      await vi.waitFor(() => expect(host.querySelector(`[role="dialog"][aria-label="${label}"]`)).not.toBeNull());
    } finally {
      print.mockRestore();
    }
  });

  it("Shift+P presents", async () => {
    await act(() => { key("P", { shiftKey: true }); });
    await vi.waitFor(() => expect(host.querySelector(".presentation-stand-in")).not.toBeNull());
  });
});

describe("the start screen keeps the path field and the shortcuts behind More options", () => {
  it("shows them two presses away at most", async () => {
    await act(async () => { render(<Empty recent={[]} notice="" onPick={vi.fn()} onOpen={vi.fn()} onShortcuts={vi.fn()} />, host); });
    const fold = must(host.querySelector<HTMLDetailsElement>(".empty-state details.more-opts"));
    const path = () => host.querySelector<HTMLElement>('[aria-label="Workspace PDF path"]');
    const shortcuts = () => host.querySelector<HTMLElement>(".shortcuts-open");
    expect(fold.open).toBe(false);
    expect(shown(path())).toBe(false);
    expect(shown(shortcuts())).toBe(false);
    await press(must(fold.querySelector<HTMLElement>("summary")));
    expect(shown(path())).toBe(true);
    expect(shown(shortcuts())).toBe(true);
  });
});

describe("Add to project… (Labs: Projects)", () => {
  const openMenu = () => press(must(host.querySelector<HTMLElement>('button[aria-label="More"]')));
  const here = (yes: boolean) => vi.spyOn(must(h.sessions.at(-1)), "inThisWorkspace").mockReturnValue(yes);
  afterEach(() => act(() => setCanAddToProject(false)));

  it("is in More only while Mini offers it, and asks Mini by the PDF's own row", async () => {
    here(true);
    await openMenu();
    expect(byText("Add to project…")).toBeNull();
    const said = vi.fn(), real = Object.getOwnPropertyDescriptor(window, "parent");
    Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: said } });
    try {
      await act(() => setCanAddToProject(true));
      await press(must(byText("Add to project…")));
    } finally { if (real) Object.defineProperty(window, "parent", real); }
    expect(said.mock.calls.map((c) => c[0]).filter((m) => m.type === "project.pick")).toMatchObject([{ items: [{ id: "open:papers/long.pdf", title: "Long" }] }]);
    expect(byText("Add to project…")).toBeNull();
  });

  it("is not there for a PDF with no place in the workspace", async () => {
    here(false); // picked from the computer, or left from another workspace
    await act(() => setCanAddToProject(true));
    await openMenu();
    expect(byText("Copy citation")).not.toBeNull();
    expect(byText("Add to project…")).toBeNull();
  });
});
