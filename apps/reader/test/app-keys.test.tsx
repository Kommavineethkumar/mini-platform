// @vitest-environment happy-dom
// The whole App, mounted on a session that is already reading a 300-page document. The real ReaderSession logic runs
// (goto, observe, gotoSeq); only opening a file is skipped. The page view is a stand-in: see the PageScroller mock.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import type { LifecycleInfo } from "@mini/sdk";
import type { Context } from "@mini/types";
import { cleanPrefs, DEFAULT_PREFS, FONT_STEP, type Prefs } from "../src/core";
import type { ReaderSession } from "../src/session";
import type { PageScrollerHandle } from "../src/view/PageScroller";
import type { LinkTarget } from "../src/view/links";
import type { PdfDocument } from "../src/pdf";
import { buildModel } from "../src/reading/model";
import * as printEngine from "../src/view/print";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };

type ViewCommand = { name: string; args?: unknown };
const h = vi.hoisted(() => ({
  sessions: [] as ReaderSession[],
  lifecycle: undefined as ((info: LifecycleInfo) => void) | undefined,
  context: undefined as Context | undefined,
  contextListeners: new Set<() => void>(),
  commands: new Set<(command: ViewCommand) => void>(),
  download: vi.fn((_bytes: Uint8Array, _name: string) => true),
  saved: [] as Partial<Prefs>[],
  finishPrefs: undefined as ((result: { prefs: Prefs }) => void) | undefined,
  /** Every `scrollToPage` the page view was sent, in order. */
  jumps: [] as number[],
  /** The point on the page each of those jumps carried. */
  points: [] as unknown[],
  /** Every toast the shell was asked to show. */
  toasts: [] as string[],
  /** What sending an intent gives back; a test may replace it. */
  send: (async () => ({ ok: true })) as (_input?: unknown) => Promise<unknown>,
  /** Every page the page view reported, in order. */
  reports: [] as number[],
  /** The page view's `onLink`, as the App last passed it: how a test follows a link. */
  onLink: null as ((t: LinkTarget) => void) | null,
  /** What the App answers the shell with, by name. */
  handled: {} as Record<string, (input: unknown) => unknown>,
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, get context() { return h.context; },
    on: (name: string, cb: (info: LifecycleInfo | ViewCommand) => void) => {
      if (name === "command") {
        h.commands.add(cb);
        return () => { h.commands.delete(cb); };
      }
      if (name === "context") {
        const listener = () => cb({ name: "fixture context changed" });
        h.contextListeners.add(listener);
        return () => { h.contextListeners.delete(listener); };
      }
      if (name !== "lifecycle") return () => {};
      h.lifecycle = cb;
      return () => { h.lifecycle = undefined; };
    },
    handle: (name: string, fn: (input: unknown) => unknown) => { h.handled[name] = fn; return () => {}; },
    ui: { setTitle: () => {}, toast: (t: string) => { h.toasts.push(t); } },
    intents: { initial: () => null, send: (input: unknown) => h.send(input) },
    typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));

vi.mock("../src/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/session")>();
  class ReadingSession extends m.ReaderSession {
    constructor() {
      super();
      this.state = { ...this.state, status: "ready", name: "long.pdf", title: "Long", pages: 300, page: 150, generation: 1 };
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
      prefs: () => new Promise(resolve => { h.finishPrefs = resolve; }),
      library: () => new Promise(() => {}),
      savePrefs: async (p: Partial<Prefs>) => { h.saved.push(p); return { prefs: p }; },
      saveProgress: async () => ({}),
    },
  };
});

// The page view's one behaviour these tests depend on, as the real one has it: it shares the scroll pane with the
// reading view, so when it mounts the pane's scroll position is wherever the reading view left it, clamped. Its first
// animation frame reports the page under that position (page 1 here) unless a jump has reached it first.
vi.mock("../src/view/PageScroller", () => ({
  PageScroller: ({ onPage, onLink, handle }: { onPage(n: number): void; onLink(t: LinkTarget): void; handle(h: PageScrollerHandle | null): void }) => {
    h.onLink = onLink;
    useLayoutEffect(() => {
      let jumped = false;
      handle({ scrollToPage: (n, pos) => { jumped = true; h.jumps.push(n); h.points.push(pos); } });
      const raf = requestAnimationFrame(() => { if (!jumped) { h.reports.push(1); onPage(1); } });
      return () => { cancelAnimationFrame(raf); handle(null); };
    }, []);
    return <div class="pages" />;
  },
}));

vi.mock("../src/view/save", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/view/save")>(),
  saveCopy: h.download,
}));

const { App } = await import("../src/App");

const host = document.createElement("div");
document.body.append(host);
const session = () => must(h.sessions[0]);
const view = () => must(host.querySelector(".reader")).getAttribute("data-view");
const key = (k: string, over: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over }));
/** Presses with no render in between: inside one `act`, Preact renders only when it ends. */
const pressAll = async (...keys: string[]) => { await act(async () => { for (const k of keys) key(k); }); };
/** Long enough for the frames, effects and the 400 ms prefs save debounce. */
const settle = (ms = 500) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  h.saved.length = 0; h.jumps.length = 0; h.points.length = 0; h.reports.length = 0; h.toasts.length = 0;
  h.send = async () => ({ ok: true });
  h.context = undefined;
  h.download.mockReset().mockReturnValue(true);
  await act(async () => { render(<App />, host); });
  session().goto(150);
  await act(async () => {});
  h.jumps.length = 0; h.points.length = 0;
});
afterEach(async () => { await act(async () => { render(null, host); }); });

it("opens a PDF the person brought into Mini as if it was picked here, and says what is not one", async () => {
  const openFile = vi.spyOn(session(), "openFile").mockResolvedValue(session().state);
  const pdf = new File(["%PDF-1.4"], "paper.pdf", { type: "application/pdf" });
  const bring = (id: string, file: File) => act(async () => { expect(h.handled["file.bring"]?.({ id, file })).toEqual({ taken: true }); });
  await bring("1", pdf);
  await bring("1", pdf);
  await bring("2", new File(["a"], "list.csv"));
  expect(openFile).toHaveBeenCalledExactlyOnceWith(pdf);
  await vi.waitFor(async () => { await act(async () => {}); expect(host.textContent).toContain("list.csv is not a PDF."); });
  // References from another program open a window of their own, over what is open.
  await bring("3", new File(["@article{a, title = {Tides}}"], "library.bib"));
  await vi.waitFor(async () => { await act(async () => {}); expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Import references"); }, 8000);
  expect(openFile).toHaveBeenCalledOnce();
});

it.each(["current", "exit", "replacement"] as const)(
  "recovers from a held Presentation module failure (%s)",
  async outcome => {
    const reader = session(), originalDoc = reader.doc, original = reader.state;
    const openPath = vi.spyOn(reader, "openPath").mockRejectedValue(new Error("Unexpected PDF read"));
    const openFile = vi.spyOn(reader, "openFile").mockRejectedValue(new Error("Unexpected PDF read"));
    let fail!: (reason: Error) => void;
    const held = new Promise<never>((_resolve, reject) => { fail = reject; });
    const load = vi.fn(() => held);
    vi.doMock("../src/view/Presentation", load);
    const failure = new Error("Fixture presentation chunk unavailable");
    const failureText = "Couldn’t open presentation. Your PDF is still open.";
    const stage = () => host.querySelector("main.stage");
    try {
      await act(() => { key("P", { shiftKey: true }); });
      await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
      const loading = stage()?.querySelector('[role="status"]')?.textContent;
      const back = [...(stage()?.querySelectorAll("button") ?? [])].find(button => button.textContent === "Back to PDF");
      expect(reader.state.page).toBe(original.page);

      if (outcome === "exit") {
        await act(() => { if (back) back.click(); else key("Escape"); });
      } else if (outcome === "replacement") {
        await act(() => {
          reader.doc = {} as PdfDocument;
          reader.state = { ...original, title: "New fixture", generation: original.generation + 1 };
          reader.goto(83);
        });
      }

      await act(async () => {
        fail(failure);
        await vi.dynamicImportSettled();
      });
      expect(stage()?.querySelector(".pages")).not.toBeNull();
      expect(stage()?.getAttribute("aria-label")).toBe(outcome === "replacement" ? "New fixture, pages" : "Long, pages");
      expect(reader.state.generation).toBe(original.generation + (outcome === "replacement" ? 1 : 0));
      expect(reader.state.page).toBe(outcome === "replacement" ? 83 : original.page);
      expect(reader.doc === originalDoc).toBe(outcome !== "replacement");
      expect(host.querySelector('[role="alert"]')?.textContent ?? "").not.toContain(failure.message);
      if (outcome === "current") expect(host.querySelector('[role="alert"]')?.textContent).toContain(failureText);
      else expect(host.textContent).not.toContain(failureText);
      expect(loading).toBe("Opening presentation…");
      expect(back).toBeDefined();
      expect(host.textContent).not.toContain("Opening presentation…");
      expect(openPath).not.toHaveBeenCalled();
      expect(openFile).not.toHaveBeenCalled();
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      fail(failure);
      await vi.dynamicImportSettled();
      vi.doUnmock("../src/view/Presentation");
      reader.doc = originalDoc;
      reader.state = original;
      openPath.mockRestore();
      openFile.mockRestore();
    }
  },
);

it.each(["cancel", "escape", "replacement", "failure then replacement", "current"] as const)(
  "keeps the PDF usable if Reader Print options cannot load (%s)",
  async outcome => {
    const reader = session(), originalDoc = reader.doc, original = reader.state;
    const openPath = vi.spyOn(reader, "openPath").mockRejectedValue(new Error("Unexpected PDF read"));
    const openFile = vi.spyOn(reader, "openFile").mockRejectedValue(new Error("Unexpected PDF read"));
    const readBytes = vi.spyOn(reader, "bytes").mockRejectedValue(new Error("Unexpected PDF byte read"));
    const systemPrint = vi.spyOn(window, "print").mockImplementation(() => {});
    let fail!: (reason: Error) => void;
    const held = new Promise<never>((_resolve, reject) => { fail = reject; });
    const load = vi.fn(() => held);
    vi.doMock("../src/view/PrintDialog", load);
    const failure = new Error("Private fixture print chunk details");
    const failureText = "Couldn’t open print options. Your PDF is still open.";
    const stage = () => must(host.querySelector<HTMLElement>("main.stage"));
    const dialog = () => host.querySelector('[role="dialog"][aria-label="Print"]');
    const notice = () => host.querySelector('.notice[role="alert"]')?.textContent ?? "";
    const replace = () => act(() => {
      reader.doc = {} as PdfDocument;
      reader.state = { ...original, title: "New fixture", generation: original.generation + 1 };
      reader.goto(83);
    });

    try {
      stage().focus();
      await act(() => { key("p", { ctrlKey: true }); });
      await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
      const loading = dialog()?.querySelector('[role="status"]')?.textContent;
      const cancel = [...(dialog()?.querySelectorAll("button") ?? [])].find(button => button.textContent === "Cancel");
      expect(dialog()?.querySelector('[role="radiogroup"]') ?? null).toBeNull();
      expect(stage().querySelector(".pages")).not.toBeNull();
      expect(reader.state.page).toBe(original.page);

      if (outcome === "cancel") {
        await act(() => { cancel?.click(); });
        expect(dialog()).toBeNull();
      } else if (outcome === "escape") {
        await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
        expect(dialog()).toBeNull();
      } else if (outcome === "replacement") {
        await replace();
        expect(dialog()).toBeNull();
      }

      await act(async () => { fail(failure); await vi.dynamicImportSettled(); });
      expect(dialog()).toBeNull();
      expect(stage().querySelector(".pages")).not.toBeNull();
      expect(notice()).not.toContain(failure.message);
      if (outcome === "current" || outcome === "failure then replacement") {
        expect(notice()).toContain(failureText);
      } else {
        expect(notice()).not.toContain(failureText);
      }
      expect(loading).toBe("Opening print options…");
      expect(cancel).toBeDefined();
      if (outcome === "failure then replacement") {
        await replace();
        expect(notice()).not.toContain(failureText);
      }
      const replaced = outcome === "replacement" || outcome === "failure then replacement";
      expect(stage().getAttribute("aria-label")).toBe(replaced ? "New fixture, pages" : "Long, pages");
      expect(reader.doc === originalDoc).toBe(!replaced);
      expect(reader.state.page).toBe(replaced ? 83 : original.page);
      if (!replaced) expect(document.activeElement).toBe(stage());
      if (outcome === "current") {
        vi.doUnmock("../src/view/PrintDialog");
        await act(() => { key("p", { ctrlKey: true }); });
        await vi.waitFor(() => expect(dialog()?.querySelector('[role="radiogroup"]') ?? null).not.toBeNull());
        expect(notice()).not.toContain(failureText);
        const close = [...dialog()!.querySelectorAll("button")].find(button => button.textContent === "Cancel");
        if (!close) throw new Error("Missing Cancel in regular Print options");
        await act(() => close.click());
        expect(dialog()).toBeNull();
      }
      expect(openPath).not.toHaveBeenCalled();
      expect(openFile).not.toHaveBeenCalled();
      expect(readBytes).not.toHaveBeenCalled();
      expect(systemPrint).not.toHaveBeenCalled();
      expect(h.download).not.toHaveBeenCalled();
    } finally {
      fail(failure);
      await vi.dynamicImportSettled();
      vi.doUnmock("../src/view/PrintDialog");
      reader.doc = originalDoc;
      reader.state = original;
      openPath.mockRestore();
      openFile.mockRestore();
      readBytes.mockRestore();
      systemPrint.mockRestore();
    }
  },
);

it("does not prepare print pages from a Reader dialog retired by a replacement PDF", async () => {
  const reader = session(), originalDoc = reader.doc, originalState = reader.state;
  const oldRead = vi.fn(async () => { throw new Error("Fixture stops before printing"); });
  const newRead = vi.fn(async () => { throw new Error("Fixture stops before printing"); });
  const systemPrint = vi.spyOn(window, "print").mockImplementation(() => {});
  const dialog = () => host.querySelector('[role="dialog"][aria-label="Print"]');
  const button = () => [...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Print");
  const open = async () => {
    await act(() => { key("p", { ctrlKey: true }); });
    return vi.waitFor(() => {
      const target = button();
      if (!target) throw new Error("Missing Print control");
      return target;
    });
  };
  try {
    reader.doc = { ...originalDoc, getPage:oldRead } as unknown as PdfDocument;
    const old = await open();
    await act(() => {
      reader.doc = { ...originalDoc, getPage:newRead } as unknown as PdfDocument;
      reader.state = { ...originalState, generation:originalState.generation + 1, title:"Next PDF" };
      reader.observe(83);
      old.click();
    });
    expect(oldRead).not.toHaveBeenCalled();
    expect(newRead).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(host.querySelector("main")?.getAttribute("aria-label")).toBe("Next PDF, pages");

    const current = await open();
    await act(() => current.click());
    await vi.waitFor(() => expect(newRead).toHaveBeenCalledExactlyOnceWith(1));
    expect(oldRead).not.toHaveBeenCalled();
    expect(systemPrint).not.toHaveBeenCalled();
  } finally {
    systemPrint.mockRestore();
    await act(() => { reader.doc = originalDoc; reader.state = originalState; reader.observe(149); });
  }
});

it("does not read or download a retry copy from a Print dialog retired by a replacement PDF", async () => {
  const reader = session(), originalState = reader.state;
  const copied = new Uint8Array([37, 80, 68, 70, 45, 49]);
  const bytes = vi.spyOn(reader, "bytes").mockResolvedValue(copied);
  const print = vi.spyOn(printEngine, "printPages").mockResolvedValue("unavailable");
  const dialog = () => host.querySelector('[role="dialog"][aria-label="Print"]');
  const button = (label: string) => vi.waitFor(() => {
    const target = [...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === label);
    if (!target) throw new Error(`Missing ${label} in Print dialog`);
    return target;
  });
  const openFallback = async () => {
    await act(() => { key("p", { ctrlKey: true }); });
    const submit = await button("Print");
    await act(() => submit.click());
    return button("Save a copy");
  };
  try {
    const retired = await openFallback();
    await act(() => {
      reader.state = { ...originalState, generation:originalState.generation + 1, name:"replacement.pdf", title:"Replacement" };
      reader.observe(83);
      retired.click();
    });
    expect(bytes).not.toHaveBeenCalled();
    expect(h.download).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(host.querySelector("main")?.getAttribute("aria-label")).toBe("Replacement, pages");

    const current = await openFallback();
    await act(() => { current.click(); current.click(); });
    expect(bytes).toHaveBeenCalledTimes(1);
    expect(h.download).toHaveBeenCalledExactlyOnceWith(copied, "replacement.pdf");
    expect(dialog()).toBeNull();
  } finally {
    bytes.mockRestore();
    print.mockRestore();
    await act(() => { reader.state = originalState; reader.observe(149); });
  }
});

it.each(["cancel", "escape", "replacement", "current"] as const)(
  "keeps the PDF usable if Reader Properties cannot load (%s)",
  async outcome => {
    const reader = session(), originalDoc = reader.doc, original = reader.state;
    const openPath = vi.spyOn(reader, "openPath").mockRejectedValue(new Error("Unexpected PDF open"));
    const readBytes = vi.spyOn(reader, "bytes").mockRejectedValue(new Error("Unexpected PDF byte read"));
    const getMetadata = vi.fn(async () => ({ info: { Title: "Fixture Properties" } }));
    const getPage = vi.fn(async () => ({ getViewport: () => ({ width: 595.28, height: 841.89 }) }));
    const pdf = { ...originalDoc, getMetadata, getPage } as unknown as PdfDocument;
    reader.doc = pdf;
    let fail!: (reason: Error) => void;
    const held = new Promise<never>((_, reject) => { fail = reject; });
    const load = vi.fn(() => held);
    vi.doMock("../src/Properties", load);
    const failure = new Error("Private fixture module details");
    const failed = "Couldn’t open Properties. Your PDF is still open.";
    const stage = () => must(host.querySelector<HTMLElement>("main.stage"));
    const sheet = () => host.querySelector('[role="dialog"][aria-label="Properties"]');
    const notice = () => host.querySelector('.notice[role="alert"]')?.textContent ?? "";
    const pressEscape = (isComposing = false) => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", isComposing, bubbles: true, cancelable: true,
    }));

    try {
      stage().focus();
      await act(() => { key("i", { ctrlKey: true }); });
      await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
      const pending = sheet()?.querySelector('[role="status"]')?.textContent;
      const cancel = [...(sheet()?.querySelectorAll("button") ?? [])].find(button => button.textContent === "Cancel");
      expect(reader.state.page).toBe(original.page);
      await pressAll("n");
      expect(reader.state.page).toBe(original.page);
      if (outcome === "cancel") await act(() => { cancel?.click(); });
      if (outcome === "escape") {
        await act(() => { pressEscape(true); });
        expect(sheet()?.getAttribute("aria-modal")).toBe("true");
        await act(() => { pressEscape(); });
      }
      if (outcome === "replacement") await act(() => {
        reader.doc = {} as PdfDocument;
        reader.state = { ...original, title: "New fixture", generation: original.generation + 1 };
        reader.goto(83);
      });
      if (outcome !== "current") expect(sheet()).toBeNull();

      await act(async () => { fail(failure); await vi.dynamicImportSettled(); });
      expect(sheet()).toBeNull();
      expect(stage().querySelector(".pages")).not.toBeNull();
      expect(notice()).not.toContain(failure.message);
      const replacement = outcome === "replacement";
      expect(reader.doc === pdf).toBe(!replacement);
      expect(reader.state.page).toBe(replacement ? 83 : original.page);
      expect(stage().getAttribute("aria-label")).toBe(replacement ? "New fixture, pages" : "Long, pages");
      if (outcome === "current") expect(notice()).toContain(failed);
      else expect(notice()).not.toContain(failed);
      if (!replacement) expect(document.activeElement).toBe(stage());
      await pressAll("n");
      expect(reader.state.page).toBe(replacement ? 84 : original.page + 1);
      expect(pending).toBe("Opening Properties…");
      expect(cancel).toBeDefined();
      expect(getMetadata).toHaveBeenCalledTimes(1);
      expect(getPage.mock.calls).toEqual([[original.page]]);

      if (outcome === "current") {
        vi.doUnmock("../src/Properties");
        type PropertiesModule = typeof import("../src/Properties");
        let finish!: (module: PropertiesModule) => void;
        const next = vi.fn(() => new Promise<PropertiesModule>(resolve => { finish = resolve; }));
        vi.doMock("../src/Properties", next);
        await act(() => { key("i", { ctrlKey: true }); });
        await vi.waitFor(() => expect(next).toHaveBeenCalledTimes(1));
        expect(notice()).not.toContain(failed);
        await act(() => { pressEscape(); });
        const actual = await vi.importActual<PropertiesModule>("../src/Properties");
        await act(async () => { finish(actual); await vi.dynamicImportSettled(); });
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(stage());

        await act(() => { key("i", { ctrlKey: true }); });
        await vi.waitFor(() => expect(sheet()?.textContent).toContain("Fixture Properties"));
        expect(sheet()?.contains(document.activeElement)).toBe(true);
        await act(() => { pressEscape(); });
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(stage());
        expect(getMetadata).toHaveBeenCalledTimes(3);
        expect(getPage.mock.calls).toEqual([[original.page], [original.page + 1], [original.page + 1]]);
      }
      expect(openPath).not.toHaveBeenCalled();
      expect(readBytes).not.toHaveBeenCalled();
    } finally {
      fail(failure);
      await vi.dynamicImportSettled();
      vi.doUnmock("../src/Properties");
      reader.doc = originalDoc;
      reader.state = original;
      openPath.mockRestore();
      readBytes.mockRestore();
    }
  },
);

it.each(["cancel", "workspace changed", "different PDF", "retry"] as const)(
  "keeps Reader usable until the Review panel opens (%s)",
  async outcome => {
    const reader = session(), original = reader.state, originalDoc = reader.doc;
    const openPath = vi.spyOn(reader, "openPath").mockRejectedValue(new Error("Unexpected PDF open"));
    const openBytes = vi.spyOn(reader, "openBytes").mockRejectedValue(new Error("Unexpected PDF byte open"));
    const send = vi.fn(async () => ({ ok: true }));
    h.send = send;
    type ToolModule = typeof import("../src/ReviewPanel");
    let finish!: (module: ToolModule) => void, fail!: (reason: Error) => void;
    const held = new Promise<ToolModule>((resolve, reject) => { finish = resolve; fail = reject; });
    const load = vi.fn(() => held);
    vi.doMock("../src/ReviewPanel", load);
    const failure = new Error("Private fixture review module details");
    const stage = () => must(host.querySelector<HTMLElement>("main.stage"));
    const moreButton = () => must(host.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
    const pane = () => host.querySelector<HTMLElement>('aside[aria-label="Review"]');
    const changeWorkspace = (workspace: string) => act(() => {
      h.context = { workspace } as Context;
      for (const listener of h.contextListeners) listener();
    });
    const show = async () => {
      moreButton().focus();
      await act(() => { moreButton().click(); });
      const open = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
        .find(button => button.textContent === "Share for review…");
      if (!open) throw new Error("Missing Reader review menu action");
      await act(() => { open.click(); });
    };

    try {
      await changeWorkspace("workspace-one");
      await show();
      await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
      const building = pane()?.querySelector('[role="status"]')?.textContent;
      expect(building).toBe("Opening review…");
      expect(pane()?.getAttribute("aria-modal")).toBeNull();
      stage().focus();
      await pressAll("n");
      expect(reader.state.page).toBe(original.page + 1);
      const active = pane()?.querySelector<HTMLButtonElement>('button[aria-label="Close review"]');

      if (outcome === "cancel") {
        if (!active) throw new Error("Missing Close on pending review panel");
        active.focus();
        await act(() => { active.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
        expect(pane()).toBeNull();
        expect(document.activeElement).toBe(moreButton());
      } else if (outcome === "workspace changed") {
        await changeWorkspace("workspace-two");
        expect(pane()).toBeNull();
      } else if (outcome === "different PDF") {
        await act(() => {
          reader.doc = {} as PdfDocument;
          reader.state = { ...original, title: "New fixture", generation: original.generation + 1 };
          reader.goto(83);
        });
        expect(pane()).toBeNull();
      }

      if (outcome === "workspace changed") {
        const actual = await vi.importActual<ToolModule>("../src/ReviewPanel");
        await act(async () => { finish(actual); await vi.dynamicImportSettled(); });
        await changeWorkspace("workspace-one"); // Going back still isn't a fresh opening.
        expect(pane()).toBeNull();
      } else {
        await act(async () => { fail(failure); await vi.dynamicImportSettled(); });
      }
      expect(host.textContent).not.toContain(failure.message);

      if (outcome === "retry") {
        expect(pane()?.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t open the review panel.");
        let complete!: (module: ToolModule) => void;
        const next = vi.fn(() => new Promise<ToolModule>(resolve => { complete = resolve; }));
        vi.doUnmock("../src/ReviewPanel");
        vi.doMock("../src/ReviewPanel", next);
        const retry = [...(pane()?.querySelectorAll("button") ?? [])].find(button => button.textContent === "Try again");
        if (!retry) throw new Error("Missing Review retry");
        retry.focus();
        await act(() => { retry.click(); retry.click(); });
        await vi.waitFor(() => expect(next).toHaveBeenCalledTimes(1));
        expect(document.activeElement).toBe(moreButton());
        expect(pane()?.querySelector('[role="status"]')?.textContent).toBe("Opening review…");
        const actual = await vi.importActual<ToolModule>("../src/ReviewPanel");
        await act(async () => { complete(actual); await vi.dynamicImportSettled(); });
        await vi.waitFor(() => expect(pane()?.textContent).toContain("Reviews need this workspace to be connected"));
        expect(pane()?.querySelector('[role="alert"]')).toBeNull();
      } else {
        expect(pane()).toBeNull();
        expect(host.textContent).not.toContain("Couldn’t open the review panel.");
      }
      const replacement = outcome === "different PDF";
      expect(reader.doc === originalDoc).toBe(!replacement);
      expect(reader.state.page).toBe(replacement ? 83 : original.page + 1);
      expect(stage().querySelector(".pages")).not.toBeNull();
      expect(openPath).not.toHaveBeenCalled();
      expect(openBytes).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    } finally {
      fail(failure);
      vi.doUnmock("../src/ReviewPanel");
      reader.doc = originalDoc;
      reader.state = original;
      openPath.mockRestore();
      openBytes.mockRestore();
    }
  },
);

it("distinguishes unreadable PDF metadata from empty fields and keeps the page facts", async () => {
  const reader = session(), original = reader.doc;
  const getMetadata = vi.fn()
    .mockRejectedValueOnce(new Error("Private fixture parser details"));
  reader.doc = { ...original, getMetadata, getPage: async () => ({ getViewport: () => ({ width: 595.28, height: 841.89 }) }) } as unknown as PdfDocument;
  try {
    await act(() => { key("i", { ctrlKey: true }); });
    const sheet = () => host.querySelector('[role="dialog"][aria-label="Properties"]');
    await vi.waitFor(() => {
      expect(sheet()?.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t read the PDF metadata");
      expect(sheet()?.textContent).toContain("210 × 297 mm (A4, portrait)");
    });
    expect(getMetadata).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain("Private fixture parser details");
    expect(sheet()?.textContent).toContain("long.pdf");
    expect(sheet()?.textContent).not.toContain("Retry metadata");
    expect(reader.state.status).toBe("ready");
  } finally { reader.doc = original; }
});

it("shows a pending metadata read instead of the previous failure when Properties reopens", async () => {
  const reader = session(), original = reader.doc;
  let finish!: (metadata: { info: { Title: string } }) => void;
  const freshMetadata = new Promise<{ info: { Title: string } }>(resolve => { finish = resolve; });
  const getMetadata = vi.fn()
    .mockRejectedValueOnce(new Error("Temporary metadata parser failure"))
    .mockReturnValueOnce(freshMetadata);
  reader.doc = { ...original, getMetadata, getPage: async () => ({ getViewport: () => ({ width: 595.28, height: 841.89 }) }) } as unknown as PdfDocument;
  const sheet = () => host.querySelector('[role="dialog"][aria-label="Properties"]');
  const title = () => [...(sheet()?.querySelectorAll("dt") ?? [])]
    .find(node => node.textContent === "Title")?.nextElementSibling?.textContent;
  try {
    await act(() => { key("i", { ctrlKey: true }); });
    await vi.waitFor(() => expect(sheet()?.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t read the PDF metadata"));
    await act(() => { sheet()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click(); });
    expect(sheet()).toBeNull();
    await act(() => { key("i", { ctrlKey: true }); });
    expect(getMetadata).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(title()).toBe("…"));
    expect(sheet()?.querySelector('[role="alert"]')).toBeNull();
    expect(sheet()?.querySelector(".props")?.getAttribute("aria-busy")).toBe("true");
    await act(async () => { finish({ info: { Title: "Recovered PDF title" } }); await freshMetadata; });
    await vi.waitFor(() => expect(title()).toBe("Recovered PDF title"));
    expect(sheet()?.querySelector(".props")?.getAttribute("aria-busy")).toBeNull();
  } finally { finish({ info: { Title: "" } }); reader.doc = original; }
});

it("reports an unreadable page size, without treating a pending measurement as failed", async () => {
  const reader = session(), original = reader.doc;
  let failPage!: (reason: Error) => void;
  let finishPage!: (page: { getViewport: () => { width: number; height: number } }) => void;
  let finishMetadata!: (metadata: { info: { Title: string } }) => void;
  const metadata = new Promise<{ info: { Title: string } }>((resolve) => { finishMetadata = resolve; });
  const getPage = vi.fn()
    .mockReturnValueOnce(new Promise((_, reject) => { failPage = reject; }))
    .mockReturnValueOnce(new Promise((resolve) => { finishPage = resolve; }));
  reader.doc = { ...original, getMetadata: () => metadata, getPage } as unknown as PdfDocument;
  const sheet = () => host.querySelector('[role="dialog"][aria-label="Properties"]');
  const value = (label: string) => [...(sheet()?.querySelectorAll("dt") ?? [])]
    .find((labelNode) => labelNode.textContent === label)?.nextElementSibling?.textContent;
  const size = () => value("Page size (page 150)");

  try {
    await act(() => { key("i", { ctrlKey: true }); });
    expect(getPage).toHaveBeenCalledExactlyOnceWith(150);
    await vi.waitFor(() => expect(size(), sheet()?.textContent ?? "Properties dialog not rendered").toBe("…"));
    await act(async () => { failPage(new Error("Private fixture page details")); });
    await vi.waitFor(() => expect(size()).toBe("Couldn’t read this page’s size"));
    expect(value("Title")).toBe("…");
    expect(sheet()?.textContent).not.toContain("Private fixture page details");

    await act(async () => { finishMetadata({ info: { Title: "Fixture PDF" } }); });
    await vi.waitFor(() => expect(value("Title")).toBe("Fixture PDF"));
    expect(size()).toBe("Couldn’t read this page’s size");

    await act(() => { sheet()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click(); });
    expect(sheet()).toBeNull();
    await act(() => { key("i", { ctrlKey: true }); });
    expect(getPage.mock.calls).toEqual([[150], [150]]);
    await vi.waitFor(() => expect(size()).toBe("…"));
    await act(async () => { finishPage({ getViewport: () => ({ width: 595.28, height: 841.89 }) }); });
    await vi.waitFor(() => expect(size()).toBe("210 × 297 mm (A4, portrait)"));
  } finally { reader.doc = original; }
});

it.each([false, true])("submits the actual PDF password field without waiting for repaint (input event: %s)", async inputEvent => {
  const reader = session();
  const before = reader.state;
  const submit = vi.spyOn(reader, "submitPassword").mockResolvedValue(reader.state);
  try {
    await act(() => {
      reader.state = {...reader.state, status:"password"};
      reader.observe(149);
    });
    const password = must(host.querySelector<HTMLInputElement>('input[aria-label="PDF password"]'));
    expect(password).toBeTruthy();
    await act(() => {
      password.value = "synthetic typed PDF passphrase";
      if (inputEvent) password.dispatchEvent(new Event("input", {bubbles:true}));
      password.form!.dispatchEvent(new Event("submit", {bubbles:true, cancelable:true}));
    });
    expect(submit).toHaveBeenCalledExactlyOnceWith("synthetic typed PDF passphrase");
  } finally {
    submit.mockRestore();
    await act(() => {
      reader.state = before;
      reader.observe(149);
    });
  }
});

it("waits for the Reader password composition before submitting", async () => {
  const reader = session(), before = reader.state;
  const submit = vi.spyOn(reader, "submitPassword").mockResolvedValue(before);
  try {
    await act(() => {
      reader.state = { ...before, status: "password" };
      reader.observe(149);
    });
    const field = must(host.querySelector<HTMLInputElement>('input[aria-label="PDF password"]'));
    const send = () => field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      field.value = "あ";
      field.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: field.value }));
      send();
    });
    expect(submit).not.toHaveBeenCalled();
    expect(field.value).toBe("あ");
    expect(host.querySelector('input[aria-label="PDF password"]')).toBe(field);
    await act(() => {
      field.value = "あさ";
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: field.value }));
      send();
    });
    expect(submit).toHaveBeenCalledExactlyOnceWith("あさ");
  } finally {
    submit.mockRestore();
    await act(() => { reader.state = before; reader.observe(149); });
  }
});

it("ties what is wrong with a PDF password to its field, and says a wrong one", async () => {
  const reader = session(), before = reader.state;
  try {
    await act(() => { reader.state = { ...before, status: "password", name: "plan.pdf", passwordRetry: false }; reader.observe(149); });
    const field = must(host.querySelector<HTMLInputElement>('input[aria-label="PDF password"]'));
    const why = () => document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent;
    expect(why()).toBe("plan.pdf is password protected.");
    expect(field.hasAttribute("aria-invalid")).toBe(false);
    const alert = must(field.form?.querySelector('[role="alert"]'));
    expect(alert.textContent).toBe("");
    await act(() => { reader.state = { ...reader.state, passwordRetry: true }; reader.observe(148); });
    expect(alert.isConnected && alert.textContent).toBe(" That password was not right.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(why()).toContain("not right");
  } finally { await act(() => { reader.state = before; reader.observe(149); }); }
});

it("gives the keyboard back to the password box after a wrong password", async () => {
  const reader = session(), before = reader.state;
  try {
    await act(() => { reader.state = { ...before, status: "password", name: "plan.pdf", passwordRetry: false }; reader.observe(149); });
    await act(() => { reader.state = { ...reader.state, status: "loading" }; reader.observe(148); });
    expect(host.querySelector('input[aria-label="PDF password"]')).toBeNull();
    await act(() => { reader.state = { ...reader.state, status: "password", passwordRetry: true }; reader.observe(147); });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("PDF password");
  } finally { await act(() => { reader.state = before; reader.observe(149); }); }
});

it("heads the page view with the document's title", () => {
  expect(host.querySelector("main h1")?.textContent).toBe(session().state.title);
});

it.each(["submit", "cancel"] as const)("retires the old Reader password form when another PDF opens (%s)", async action => {
  const reader = session(), before = reader.state;
  const submit = vi.spyOn(reader, "submitPassword").mockResolvedValue(before);
  const close = vi.spyOn(reader, "close").mockResolvedValue(undefined);
  const field = () => must(host.querySelector<HTMLInputElement>('input[aria-label="PDF password"]'));
  const cancel = (input: HTMLInputElement) => [...input.form!.querySelectorAll("button")].find(button => button.textContent?.trim() === "Cancel")!;
  const send = (input: HTMLInputElement) => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  try {
    await act(() => {
      reader.state = { ...before, status:"password", name:"old-fixture.pdf" };
      reader.observe(149);
    });
    const old = field();
    const oldCancel = cancel(old);
    old.value = "example for the old fixture";
    await act(() => {
      reader.state = { ...reader.state, status:"password", name:"next-fixture.pdf", generation:before.generation + 1 };
      reader.observe(148);
      if (action === "submit") send(old);
      else oldCancel.click();
    });
    expect(submit).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(host.textContent).toContain("next-fixture.pdf is password protected.");
    const next = field();
    expect(next).not.toBe(old);
    expect(next.value).toBe("");
    await act(() => {
      if (action === "submit") { next.value = "example for the next fixture"; send(next); }
      else cancel(next).click();
    });
    if (action === "submit") expect(submit).toHaveBeenCalledExactlyOnceWith("example for the next fixture");
    else expect(close).toHaveBeenCalledTimes(1);
  } finally {
    submit.mockRestore();
    close.mockRestore();
    await act(() => { reader.state = before; reader.observe(149); });
  }
});

it("flushes reading progress when the Shell parks the view or the document hides", async () => {
  const flush = vi.spyOn(session(), "flushSave");
  const hidden = vi.spyOn(document, "hidden", "get");
  try {
    const notify = h.lifecycle;
    if (!notify) throw new Error("Reader did not subscribe to the frame lifecycle");
    notify({ state: "active" });
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(flush).not.toHaveBeenCalled();

    notify({ state: "hidden" });
    expect(flush).toHaveBeenCalledTimes(1);
    notify({ state: "discarding" });
    expect(flush).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(flush).toHaveBeenCalledTimes(3);

    await act(async () => { render(null, host); });
    expect(h.lifecycle).toBeUndefined();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(flush).toHaveBeenCalledTimes(3);
  } finally {
    hidden.mockRestore();
    flush.mockRestore();
  }
});

it("persists pending Reader preferences before a frame is discarded", async () => {
  const notify = h.lifecycle;
  if (!notify) throw new Error("Reader did not subscribe to the frame lifecycle");
  await pressAll("r");
  notify({ state: "active" });
  expect(h.saved).toEqual([]);
  notify({ state: "discarding" });
  expect(h.saved).toEqual([{ view: "reflow" }]);
  notify({ state: "hidden" });
  await settle(450);
  expect(h.saved).toEqual([{ view: "reflow" }]);
});

it.each([false, true])("keeps an early Reader shortcut and unrelated saved preferences (after save=%s)", async afterSave => {
  await pressAll("r");
  expect(view()).toBe("reflow");
  if (afterSave) await settle();
  const finish = h.finishPrefs;
  if (!finish) throw new Error("missing pending Reader preferences");
  await act(async () => {
    finish({ prefs: { ...DEFAULT_PREFS, view: "page", mode: "sepia", zoom: 2 } });
  });
  expect(view()).toBe("reflow");
  expect(host.querySelector(".reader")?.getAttribute("data-reading")).toBe("sepia");
  if (!afterSave) await settle();
  expect(h.saved.at(-1)).toEqual({ view: "reflow" });
});

it("stops looking like it is still reading pages after PDF extraction failed", async () => {
  const preview = buildModel([{ pageNumber: 1, label: "1", width: 612, height: 792, items: [] }]);
  preview.partial = true;
  preview.pages.push({ pageNumber: 2, label: "2", blocks: [], text: "", pending: true, hasImages: false });
  const previous = session().state;
  session().state = { ...previous, preview, textless: true, textFailed: true, extracted: 300 };
  try {
    await pressAll("r");
    expect(host.textContent).not.toContain("Reading this page");
    expect(host.textContent).toContain("Text couldn't be prepared for this page");
    const back = [...host.querySelectorAll("button")].find(button => button.textContent === "Show the pages");
    if (!back) throw new Error("missing fallback to PDF pages");
    await act(() => back.click());
    expect(view()).toBe("page");
  } finally { session().state = previous; }
});

describe("App keys act on the state the previous key left", () => {
  it("r pressed twice with no render in between ends in the starting view", async () => {
    expect(view()).toBe("page");
    await pressAll("r", "r");
    expect(view()).toBe("page");
    await pressAll("r", "r", "r");
    expect(view()).toBe("reflow");
  });

  it("N next-page presses move N pages, and stop at the last page", async () => {
    await pressAll("n", "n", "n", "n", "n");
    expect(session().state.page).toBe(155);
    await pressAll("ArrowLeft", "ArrowLeft");
    expect(session().state.page).toBe(153);
    session().goto(298);
    await pressAll("]", "]", "]", "]", "]");
    expect(session().state.page).toBe(300);
  });

  it("N zoom-in presses apply N zoom steps", async () => {
    await pressAll("+", "+", "+");
    await settle();
    let zoom = DEFAULT_PREFS.zoom;
    for (let i = 0; i < 3; i++) zoom = cleanPrefs({ zoom: zoom * 1.15 }, DEFAULT_PREFS).zoom; // one step at a time, as stored
    expect(h.saved.at(-1)?.zoom).toBe(zoom);
  });

  it("a size key right after r acts on the view r switched to", async () => {
    await pressAll("r", "+");
    await settle();
    expect(view()).toBe("reflow");
    expect(h.saved.at(-1)).toEqual({ view: "reflow", fontPx: DEFAULT_PREFS.fontPx + FONT_STEP });
  });

  it("uses arrows, Home and End to move between sidebar tabs without moving the PDF", async () => {
    await pressAll("s");
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('.side [role="tab"]')];
    // With no query the Results tab is not offered, so the arrows run through Contents and Pages.
    const [contents, pages, results] = tabs;
    if (!contents || !pages || results) throw new Error(`Expected the tabs Contents and Pages only, got ${tabs.map((t) => t.textContent).join(", ")}`);
    contents.focus();
    const initialPage = session().state.page;
    const press = (k: string) => {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    };
    await act(() => { press("ArrowRight"); });
    expect(session().state.page).toBe(initialPage);
    const isOnlyStop = (selected: HTMLButtonElement) => {
      expect(document.activeElement).toBe(selected);
      expect(selected.getAttribute("aria-selected")).toBe("true");
      expect(tabs.filter((tab) => tab.tabIndex === 0)).toEqual([selected]);
    };
    isOnlyStop(pages);
    await act(() => { press("Home"); });
    isOnlyStop(contents);
    await act(() => { press("End"); });
    isOnlyStop(pages);
    await act(() => { press("ArrowRight"); });
    isOnlyStop(contents);
    await act(() => { press("ArrowLeft"); });
    isOnlyStop(pages);
    await act(() => { press("Home"); });
    isOnlyStop(contents);
    expect(session().state.page).toBe(initialPage);
  });

  it("closes only the focused sidebar on Escape, keeping Find open", async () => {
    await act(() => { key("f", { ctrlKey: true }); });
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]');
    if (!field) throw new Error("Find did not open");
    // The PDF's Find field does not need focus to stay open while browsing sidebar tabs.
    field.blur();
    if (!host.querySelector(".side")) await pressAll("s");
    const tab = host.querySelector<HTMLButtonElement>('.side [role="tab"]');
    if (!tab) throw new Error("Sidebar did not open");
    tab.focus();
    const dispatchEscape = (isComposing = false) => tab.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", bubbles: true, cancelable: true, isComposing,
    }));
    await act(() => { dispatchEscape(true); });
    expect(host.querySelector(".side")).not.toBeNull();
    await act(() => { dispatchEscape(); });
    expect(host.querySelector(".side")).toBeNull();
    expect(host.querySelector('input[aria-label="Find in PDF"]')).toBe(field);
  });

  it("takes the results panel away with Find when Find brought it, and leaves one the person opened", async () => {
    // A wide pane, which Find shares with its results. The test DOM lays nothing out, so the size is told by hand.
    const real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(private cb: ResizeObserverCallback) {}
      observe() { this.cb([{ contentRect: { width: 1000, height: 700 } } as ResizeObserverEntry], this); }
      unobserve() {}
      disconnect() {}
    };
    try {
      await act(() => { render(null, host); render(<App />, host); });
      await settle();
      const close = () => act(() => { must(host.querySelector<HTMLButtonElement>('button[aria-label="Close find"]')).click(); });
      await act(() => { key("f", { ctrlKey: true }); });
      expect(host.querySelector(".side")).not.toBeNull();
      await close();
      expect(host.querySelector(".side")).toBeNull();
      // Opened again, or never closed, the panel shows what it did before: the results of no search are an empty tab.
      const front = () => host.querySelector('.side [role="tab"][aria-selected="true"]')?.textContent;
      await pressAll("s");
      expect(front()).toBe("Contents");
      await act(() => { must([...host.querySelectorAll<HTMLButtonElement>('.side [role="tab"]')].find((t) => t.textContent === "Pages")).click(); });
      await act(() => { key("f", { ctrlKey: true }); });
      expect(front()).toBe("Results");
      await close();
      expect(front()).toBe("Pages");
    } finally { globalThis.ResizeObserver = real; }
  });

  it("opens Find with the field and Close alone; the steps and options come with text", async () => {
    await act(() => { key("f", { ctrlKey: true }); });
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]');
    if (!field) throw new Error("Find did not open");
    const shown = () => [...host.querySelectorAll<HTMLElement>(".findbar button, .findbar [role=switch]")].map((b) => b.getAttribute("aria-label"));
    expect(shown()).toEqual(["Close find"]);
    await act(() => { field.value = "x"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(shown()).toEqual(["Previous match", "Next match", "Close find", "Match case", "Whole words"]);
    // An option left on keeps the options in view with the field empty; turning it off hands focus back to the field.
    const matchCase = host.querySelector<HTMLButtonElement>('.findbar [role=switch][aria-label="Match case"]');
    if (!matchCase) throw new Error("Expected the Match case switch");
    await act(() => { matchCase.click(); });
    await act(() => { field.value = ""; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(shown()).toEqual(["Close find", "Match case", "Whole words"]);
    const again = host.querySelector<HTMLButtonElement>('.findbar [role=switch][aria-label="Match case"]');
    if (!again) throw new Error("Expected the Match case switch");
    again.focus();
    await act(() => { again.click(); });
    expect(shown()).toEqual(["Close find"]);
    expect(document.activeElement).toBe(field);
  });

  it("does not cascade through panels when Escape is held", async () => {
    await pressAll("s");
    await act(() => { key("f", {ctrlKey:true}); });
    expect(host.querySelector('[role="search"]')).not.toBeNull();
    const tab = must(host.querySelector<HTMLButtonElement>('.side [role="tab"]'));
    expect(tab).toBeTruthy();
    await act(() => { key("Escape"); });
    expect(host.querySelector('[role="search"]')).toBeNull();
    expect(host.querySelector(".side")).not.toBeNull();
    await act(() => { key("Escape", {repeat:true}); });
    expect(host.querySelector(".side")).not.toBeNull();
    tab.focus();
    await act(() => { tab.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", repeat:true, bubbles:true, cancelable:true})); });
    expect(host.querySelector(".side")).not.toBeNull();
    await act(() => { tab.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true})); });
    expect(host.querySelector(".side")).toBeNull();
  });

  it("Escape right after s closes the sidebar s opened", async () => {
    await pressAll("s", "Escape");
    expect(host.querySelector(".side")).toBeNull();
  });

  it("Escape right after Ctrl+F closes the find bar Ctrl+F opened", async () => {
    await act(async () => { key("f", { ctrlKey: true }); key("Escape"); });
    expect(host.querySelector('[role="search"]')).toBeNull();
    await act(async () => { key("f", { ctrlKey: true }); });
    expect(host.querySelector('[role="search"]')).toBeTruthy();
  });

  it("typing in a field still suppresses the shortcuts", async () => {
    const field = document.createElement("input");
    document.body.append(field);
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true })); });
    field.remove();
    expect(session().state.page).toBe(150);
  });

  it("listens once while mounted and not at all after unmount", async () => {
    await pressAll("n");
    expect(session().state.page).toBe(151);
    await act(async () => { render(null, host); });
    key("n");
    expect(session().state.page).toBe(151);
  });
});

describe("the hand tool shortcut", () => {
  const announced = () => must(host.querySelector('.sr[role="status"]')).textContent;
  const shiftH = () => key("H", { shiftKey: true });

  it("Shift+H turns the hand tool on and off, and says so", async () => {
    await act(async () => { shiftH(); });
    await settle();
    expect(h.saved.at(-1)?.tool).toBe("hand");
    expect(announced()).toBe("Hand tool on");
    await act(async () => { shiftH(); });
    await settle();
    expect(h.saved.at(-1)?.tool).toBe("select");
    expect(announced()).toBe("Hand tool off");
  });

  it("two presses with no render in between end in the starting tool", async () => {
    await act(async () => { shiftH(); shiftH(); });
    await settle();
    expect(h.saved.at(-1)?.tool ?? DEFAULT_PREFS.tool).toBe("select");
  });

  it("plain h does not touch the tool", async () => {
    await pressAll("h");
    await settle();
    expect(h.saved.at(-1)).toEqual({ hdr: true });
  });
});

it.each(["page", "reflow"] as const)("keeps a scanned PDF's pages reachable through Reader shortcuts from %s", async start => {
  if (start === "reflow") await pressAll("r");
  const reader = session(), before = reader.state;
  try {
    await act(() => {
      reader.state = { ...before, model: null, preview: null, textless: true, textFailed: false, extracted: before.pages };
      reader.observe(151);
    });
    expect(view()).toBe(start);
    const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="Reading view"]');
    // Not offered from the pages of a scan; from the reading view it is still the way back.
    expect(!!toggle).toBe(start === "reflow");
    await pressAll("r");
    expect(view()).toBe("page");
    expect(reader.state.page).toBe(151);
    if (start === "page") {
      await vi.waitFor(() => expect(host.querySelector('.sr[role="status"]')?.textContent).toBe("No selectable text in this PDF."));
      expect(h.saved).toEqual([]);
    }
  } finally { reader.state = before; }
});

it("leaves what needs words out of More for a scan, and keeps what works on its pages", async () => {
  const reader = session(), before = reader.state;
  const rows = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  const row = (words: string) => rows().find((b) => b.textContent === words);
  try {
    // Still reading: they are there and wait, since the words may come.
    await act(() => { reader.state = { ...before, path: "scan.pdf", model: null, preview: null, textless: false }; reader.observe(151); });
    await act(() => more().click());
    expect(row("Save page to Notes")?.disabled).toBe(true);
    await act(() => { reader.state = { ...reader.state, textless: true, extracted: before.pages }; reader.observe(152); });
    expect(row("Save page to Notes")).toBeUndefined();
    expect(row("Ask the Agent about this page")).toBeUndefined();
    expect(row("Copy citation")?.disabled).toBe(false);
    await act(() => row("More…")?.click());
    expect(row("Save PDF to Notes")).toBeDefined();
    expect(rows().filter((b) => b.disabled)).toEqual([]);
  } finally { await act(() => { reader.state = before; reader.observe(149); }); }
});

describe("switching views keeps the page", () => {
  it("leaving the reading view lands on the page it was on, not where the pane was scrolled", async () => {
    await pressAll("r");
    await settle(200);
    expect(view()).toBe("reflow");
    h.jumps.length = 0; h.reports.length = 0;
    key("r"); // not in `act`: renders, layout effects, frames and effects run as they do in the browser
    await settle(300);
    expect(view()).toBe("page");
    expect(h.reports).toEqual([]);
    expect(h.jumps.at(-1)).toBe(150);
    expect(session().state.page).toBe(150);
  });

  it("entering the reading view keeps the reported page", async () => {
    key("r");
    await settle(300);
    expect(view()).toBe("reflow");
    expect(session().state.page).toBe(150);
  });
});

describe("a link to a destination", () => {
  /** A 300-page document whose named destinations answer when the test says. Its pages cannot be read, so a
   *  destination lands on its page with no point. */
  const linkDoc = (names: Record<string, Promise<unknown[] | null>> = {}) =>
    ({ numPages: 300, getDestination: (id: string) => names[id] ?? Promise.resolve(null), getPage: () => Promise.reject(new Error("unread")) }) as unknown as PdfDocument;
  const follow = (dest: unknown) => act(async () => { h.onLink!({ kind: "dest", dest }); });

  it("goes to the page and reports it", async () => {
    session().doc = linkDoc();
    await follow([9, { name: "Fit" }]); // 0-based: page 10
    await settle(50);
    expect(h.jumps).toEqual([10]);
    expect(session().state.page).toBe(10);
  });

  it("neither scrolls nor reports when it resolves after another document has opened", async () => {
    let give!: (d: unknown[]) => void;
    session().doc = linkDoc({ chap: new Promise((r) => { give = r; }) });
    await follow("chap");
    session().doc = linkDoc(); // another document opens while the name is still being looked up
    await act(async () => { give([9, { name: "Fit" }]); });
    await settle(50);
    expect(h.jumps).toEqual([]);
    expect(session().state.page).toBe(150);
  });

  it("is followed in the document open now, not the one a link was first followed in", async () => {
    session().doc = linkDoc();
    await follow([9, { name: "Fit" }]);
    await settle(50);
    session().doc = linkDoc({ inB: Promise.resolve([19, { name: "Fit" }]) }); // only B knows this name
    await follow("inB");
    await settle(50);
    expect(h.jumps).toEqual([10, 20]);
    expect(session().state.page).toBe(20);
    expect(h.toasts).toEqual([]);
  });

  it("places the point for the rotation at each follow, not the rotation at the first", async () => {
    // A 612 x 792 page, as pdf.js shows it: at 0 (x, y) is at (x, 792 - y) of 612 x 792; at 90 at (y, x) of 792 x 612.
    const getViewport = ({ rotation }: { rotation: number }) => {
      const side = rotation === 90;
      return {
        width: side ? 792 : 612, height: side ? 612 : 792,
        convertToViewportRectangle: ([x, y]: number[]) => (side ? [y, x, y, x] : [x, 792 - y, x, 792 - y]),
      };
    };
    const doc = { numPages: 300, getDestination: async () => null, getPage: async () => ({ rotate: 0, getViewport }) };
    session().doc = doc as unknown as PdfDocument;
    const xyz = [0, { name: "XYZ" }, 100, 700, null];
    await follow(xyz);
    await settle(50);
    await act(async () => { session().setRotation(90); });
    await follow(xyz);
    await settle(50);
    expect(h.jumps).toEqual([1, 1]);
    expect(h.points).toEqual([{ x: 100 / 612, y: 92 / 792 }, { x: 700 / 792, y: 100 / 612 }]);
  });
});

const prepareNotesPage = async () => {
  const model = buildModel([{ pageNumber: 1, width: 612, height: 792, items: [
    { str: "A synthetic passage", width: 90, transform: [12, 0, 0, 12, 20, 700] },
  ] }]);
  await act(() => {
    session().state = { ...session().state, model, title: "Long" };
    session().goto(1);
  });
};
const more = () => must(host.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
const saveToNotes = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.includes("to Notes"))!;

it("does not download a PDF from a just-dismissed Reader Save a copy control", async () => {
  const copied = new Uint8Array([37, 80, 68, 70, 45, 49]);
  const bytes = vi.spyOn(session(), "bytes").mockResolvedValue(copied);
  const copy = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Save a copy")!;
  try {
    await act(() => more().click());
    const old = copy();
    expect(old).toBeDefined();
    await act(() => { key("Escape"); old.click(); });
    expect(copy()).toBeUndefined();
    expect(bytes).not.toHaveBeenCalled();
    expect(h.download).not.toHaveBeenCalled();

    await act(() => more().click());
    const current = copy();
    expect(current).toBeDefined();
    await act(() => { old.click(); current.click(); current.click(); });
    expect(bytes).toHaveBeenCalledTimes(1);
    expect(h.download).toHaveBeenCalledExactlyOnceWith(copied, "long.pdf");
    expect(h.toasts).toEqual(["Download started: long.pdf"]);
  } finally { bytes.mockRestore(); }
});

it.each(["successful retry", "another refusal", "same text from another action"] as const)(
  "shows the current Save a copy outcome after %s",
  async (outcome) => {
    const warning = "Could not save a copy.";
    const copied = new Uint8Array([37, 80, 68, 70, 45, 49]);
    let finish!: (value: Uint8Array) => void;
    const retry = new Promise<Uint8Array>(resolve => { finish = resolve; });
    const reader = session();
    const bytes = vi.spyOn(reader, "bytes")
      .mockRejectedValueOnce(new Error("Fixture read refused"))
      .mockReturnValueOnce(retry);
    const save = async () => {
      await act(() => more().click());
      const item = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Save a copy");
      if (!item) throw new Error("Missing Save a copy");
      await act(() => item.click());
    };
    const alert = () => host.querySelector('.notice[role="alert"]')?.textContent;
    try {
      await save();
      expect(bytes).toHaveBeenCalledTimes(1);
      expect(alert()).toBe(warning);
      expect(h.download).not.toHaveBeenCalled();
      expect(h.toasts).toEqual([]);

      await save();
      expect(bytes).toHaveBeenCalledTimes(2);
      expect(alert()).toBe(warning);
      expect(h.download).not.toHaveBeenCalled();
      if (outcome === "another refusal") h.download.mockReturnValueOnce(false);
      if (outcome === "same text from another action") {
        const open = vi.spyOn(reader, "openPath").mockRejectedValueOnce(new Error(warning));
        try {
          await act(async () => {
            for (const listener of h.commands) listener({ name: "view.params", args: { path: "another-fixture.pdf" } });
          });
          expect(open).toHaveBeenCalledExactlyOnceWith("another-fixture.pdf", undefined);
          expect(alert()).toBe(warning);
        } finally { open.mockRestore(); }
      }

      await act(async () => { finish(copied); await retry; });
      expect(h.download).toHaveBeenCalledExactlyOnceWith(copied, "long.pdf");
      expect(bytes).toHaveBeenCalledTimes(2);
      expect(h.toasts).toEqual(outcome === "another refusal" ? [] : ["Download started: long.pdf"]);
      expect(alert()).toBe(outcome === "successful retry" ? undefined : warning);
      expect(host.querySelector("main")?.getAttribute("aria-label")).toContain("Long");
    } finally {
      finish(copied);
      bytes.mockRestore();
    }
  },
);

it.each(["same page", "next page", "different PDF"])("keeps the reopened menu after clipboard refusal (%s)", async (destination) => {
  await prepareNotesPage();
  let refuse!: (reason: Error) => void;
  const pending = new Promise<never>((_, reject) => { refuse = reject; });
  void pending.catch(() => {});
  const write = vi.spyOn(navigator.clipboard, "writeText").mockReturnValueOnce(pending);
  const copyItem = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.includes("Copy citation"));
  try {
    await act(() => more().click());
    await act(() => { copyItem()!.click(); });
    expect(write).toHaveBeenCalledExactlyOnceWith("Long. (n.d.).");
    if (destination !== "same page") await act(() => {
      if (destination === "different PDF") {
        session().state = { ...session().state, title: "Replacement PDF", generation: session().state.generation + 1 };
      }
      session().goto(2);
    });
    if (!copyItem()) await act(() => more().click());
    expect(copyItem()).toBeDefined();
    await act(async () => { refuse(new Error("Clipboard not available")); await pending.catch(() => {}); });
    expect(copyItem()).toBeDefined();
    if (destination === "same page") expect(host.textContent).toContain("Long. (n.d.).");
    else expect(host.textContent).not.toContain("Long. (n.d.).");
    expect(h.toasts).toEqual([]);
  } finally {
    refuse(new Error("Fixture cleanup"));
    write.mockRestore();
  }
});

it.each(["current page", "previous page", "outside stage", "moved outside while open"] as const)(
  "uses only current-page Reader selection for the Notes handoff (%s)", async route => {
    const reader = session(), original = reader.state;
    const selection = window.getSelection()!;
    const path = "docs/fixture.pdf", currentText = "Current page text", quote = "Exact current quotation";
    const model = buildModel(["Previous page text", currentText].map((str, index) => ({
      pageNumber:index + 1, width:612, height:792, items:[{ str, width:90, transform:[12, 0, 0, 12, 20, 700] }],
    })));
    const page = (number: number, text: string) => {
      const pane = document.createElement("div");
      pane.className = "page";
      pane.dataset.page = String(number);
      pane.textContent = text;
      return pane;
    };
    const prior = page(1, "Previous page quotation");
    const current = page(2, quote);
    // Even a similarly marked fragment outside the stage is not the open PDF.
    const outside = page(2, "Text outside the PDF");
    const select = (node: HTMLElement) => {
      const range = document.createRange();
      const text = node.firstChild!;
      range.setStart(text, 0);
      range.setEnd(text, text.textContent!.length);
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    };
    h.send = vi.fn(async () => ({ ok:true }));
    try {
      await act(() => { reader.state = { ...original, title:"Long", path, model, pages:2 }; reader.goto(1); });
      host.querySelector("main .pages")!.append(prior, current);
      host.append(outside);
      if (route === "previous page") await act(() => select(prior));
      await act(() => { reader.goto(2); });
      if (route !== "previous page") await act(() => select(route === "outside stage" ? outside : current));
      await act(() => more().click());
      if (route === "moved outside while open") {
        expect(saveToNotes().textContent).toContain("Save selection to Notes");
        await act(() => select(outside));
      }
      const wanted = route === "current page" ? quote : currentText;
      const label = route === "current page" ? "Save selection to Notes" : "Save page to Notes";
      await vi.waitFor(() => expect(saveToNotes().textContent).toContain(label), { timeout:400 });
      await act(() => saveToNotes().click());
      expect(h.send).toHaveBeenCalledExactlyOnceWith({
        intent:"share.text", to:"dev.mini.notes", data:{ title:"Long", sourceTitle:"Long", app:"Reader", path, page:2, text:wanted },
      });
    } finally {
      selection.removeAllRanges();
      prior.remove(); current.remove(); outside.remove();
      await act(() => { reader.state = original; reader.observe(149); });
    }
  },
);

it("sends the passage selected on the pages with Send to…, which is there only while one is", async () => {
  const reader = session(), original = reader.state, selection = window.getSelection() as Selection;
  const page = document.createElement("div");
  page.className = "page"; page.dataset.page = "2"; page.textContent = "Exact quotation";
  const select = (node: Element) => { const r = document.createRange(); r.selectNodeContents(node); selection.removeAllRanges(); selection.addRange(r); document.dispatchEvent(new Event("selectionchange")); };
  const row = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Send to…");
  h.send = vi.fn(async () => ({ ok: false, handler: null, status: "cancelled" }));
  try {
    const model = buildModel([1, 2].map((n) => ({ pageNumber: n, width: 612, height: 792, items: [{ str: "PRIVATE rest of the page", width: 90, transform: [12, 0, 0, 12, 20, 700] }] })));
    await act(() => { reader.state = { ...original, title: "Long", path: "docs/long.pdf", model, pages: 2 }; reader.goto(1); });
    host.querySelector("main .pages")?.append(page);
    await act(() => more().click());
    expect(saveToNotes()).toBeDefined();
    expect(row()).toBeUndefined();
    // The page the words are on, not the one being read.
    await act(() => select(page));
    await vi.waitFor(() => expect(row()).toBeDefined());
    // "Send to…" on the shell's card beside the selection gets the same words.
    expect(await h.handled["selection.words"]?.({})).toEqual({ text: "> Exact quotation\n\n[Long, p. 2]", title: "Long, p. 2", back: { view: "main", params: { path: "docs/long.pdf", page: 2 } } });
    await act(() => row()?.click());
    expect(h.send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: {
      text: "> Exact quotation\n\n[Long, p. 2]", title: "Long, p. 2", back: { view: "main", params: { path: "docs/long.pdf", page: 2 } } } });
    expect(row()).toBeUndefined();
    expect(document.activeElement).toBe(more());
  } finally {
    selection.removeAllRanges(); page.remove();
    await act(() => { reader.state = original; reader.observe(149); });
  }
});

it("sends Save to Notes once and does not close a reopened menu when it finishes", async () => {
  await prepareNotesPage();
  let finish!: (value: { ok: boolean }) => void;
  const pending = new Promise<{ ok: boolean }>(resolve => { finish = resolve; });
  const send = vi.fn(() => pending);
  h.send = send;
  await act(() => more().click());
  expect(saveToNotes().disabled).toBe(false);
  await act(() => { const item = saveToNotes(); item.click(); item.click(); });
  // Notes' capture sheet opens with the page; a PDF with no workspace path is cited by title and page in the text.
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", to: "dev.mini.notes", data: { text: "[Long, p. 1]\n\nA synthetic passage", title: "Long", sourceTitle: "Long", app: "Reader" } });
  expect(saveToNotes()).toBeUndefined();

  await act(() => more().click());
  expect(saveToNotes().disabled).toBe(true);
  await act(async () => { finish({ ok: true }); await pending; });
  expect(saveToNotes().disabled).toBe(false);
  // Nothing is saved until the person presses Save in Notes' sheet, so the Reader claims no save.
  expect(h.toasts).toEqual([]);
});

it.each([false, true])("does not claim a save or retry when its reply is lost (new document: %s)", async (replace) => {
  await prepareNotesPage();
  let fail!: (e: Error) => void;
  const send = vi.fn(() => new Promise((_, reject) => { fail = reject; }));
  h.send = send;
  await act(() => more().click());
  await act(() => saveToNotes().click());
  if (replace) {
    await act(() => {
      session().state = { ...session().state, title: "Next PDF", generation: session().state.generation + 1 };
      session().goto(2);
    });
  }
  await act(() => more().click());
  await act(async () => { fail(new Error("reply dropped")); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(h.toasts).toEqual([]);
  const warning = "Could not confirm the handoff. Check Notes or the app you chose before trying again.";
  if (replace) expect(host.textContent).not.toContain("Could not confirm");
  else expect(host.textContent).toContain(warning);
  expect(saveToNotes().disabled).toBe(false);
});

it.each([
  ["cancelled", ""],
  ["denied", "The handoff was declined."],
  ["pending", "Saving to Notes is waiting for approval in Requests."],
  ["none", "No Notes app is installed to save this to."],
  ["error", "Could not confirm the handoff. Check Notes or the app you chose before trying again."],
])("uses the Shell's %s outcome without claiming that Notes saved", async (status, message) => {
  await prepareNotesPage();
  const response = Promise.resolve({ ok: false, status });
  const send = vi.fn(() => response);
  h.send = send;
  await act(() => more().click());
  await act(async () => { saveToNotes().click(); await response; });
  await act(async () => {});
  expect(send).toHaveBeenCalledTimes(1);
  expect(h.toasts).toEqual([]);
  if (message) expect(host.textContent).toContain(message);
  if (status !== "none") expect(host.textContent).not.toContain("No Notes app is installed");
  if (status === "cancelled" || status === "denied") expect(host.textContent).not.toContain("Could not confirm");
  if (status !== "denied") expect(host.textContent).not.toContain("The handoff was declined.");
});

const askFromPage = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.includes("Ask the Agent"))!;

it.each([
  ["denied", "The handoff to Agent was declined."],
  ["error", "Could not confirm the handoff. Check Agent before trying again."],
] as const)("distinguishes an Agent handoff result of %s from the other outcome", async (status, message) => {
  await prepareNotesPage();
  const response = Promise.resolve({ ok: false, status });
  h.send = vi.fn(() => response);
  await act(() => more().click());
  await act(async () => { askFromPage().click(); await response; });
  expect(host.textContent).toContain(message);
  expect(host.textContent).not.toContain(status === "denied" ? "Could not confirm the handoff" : "The handoff to Agent was declined.");
  expect(h.send).toHaveBeenCalledTimes(1);
  expect(h.toasts).toEqual([]);
});

it.each([false, true])("hands the original PDF passage to Agent once (new PDF: %s)", async replace => {
  await prepareNotesPage();
  let finish!: (value: { ok: boolean; status: string }) => void;
  const pending = new Promise<{ ok: boolean; status: string }>(resolve => { finish = resolve; });
  const send = vi.fn(() => pending);
  h.send = send;
  await act(() => more().click());
  await act(() => { const item = askFromPage(); item.click(); item.click(); });
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "ask.agent", data: {
    prompt: "Summarize page 1 of “Long”.",
    attachments: [{ kind: "text", title: "Long, p. 1", text: "A synthetic passage" }],
  } });
  if (replace) {
    await act(() => {
      session().state = { ...session().state, title: "Next PDF", generation: session().state.generation + 1 };
      session().goto(2);
    });
  }
  await act(() => more().click());
  expect(askFromPage().disabled).toBe(!replace);
  expect(saveToNotes().disabled).toBe(false);
  await act(async () => { finish({ ok: false, status: "pending" }); await pending; });
  expect(askFromPage().disabled).toBe(false);
  const waiting = "Sending to Agent is waiting for approval in Requests.";
  if (replace) expect(host.textContent).not.toContain(waiting);
  else expect(host.textContent).toContain(waiting);
  expect(host.textContent).not.toContain("No Agent is installed");
});

it.each(["Agent", "Notes"] as const)("lets the new PDF use %s while the earlier handoff is pending", async target => {
  await prepareNotesPage();
  const control = target === "Agent" ? askFromPage : saveToNotes;
  const replies: ((result: { ok: boolean; status: string }) => void)[] = [];
  const send = vi.fn(() => new Promise(resolve => { replies.push(resolve); }));
  h.send = send;
  await act(() => more().click());
  await act(() => control().click());
  await act(() => {
    session().state = { ...session().state, title: "Next PDF", generation: session().state.generation + 1 };
    session().goto(2);
  });
  await act(() => more().click());
  expect(control().disabled).toBe(false);
  await act(() => { const handoff = control(); handoff.click(); handoff.click(); });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ data: target === "Agent"
    ? expect.objectContaining({ prompt: "Summarize page 2 of “Next PDF”." })
    : expect.objectContaining({ title: "Next PDF" }) }));
  await act(() => more().click());
  expect(control().disabled).toBe(true);
  await act(async () => { replies[0]?.({ ok: false, status: "none" }); });
  expect(control().disabled).toBe(true);
  expect(host.textContent).not.toContain(`No ${target}`);
  await act(async () => { replies[1]?.({ ok: true, status: "handled" }); });
  expect(control().disabled).toBe(false);
});

describe("a web link", () => {
  it("whose send fails after another document has opened is neither copied nor toasted", async () => {
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    let fail!: (e: Error) => void;
    h.send = () => new Promise((_, no) => { fail = no; });
    session().doc = {} as PdfDocument;
    await act(async () => { h.onLink!({ kind: "url", url: "https://example.com/a" }); });
    session().doc = {} as PdfDocument; // another document opens while the chooser is up
    await act(async () => { fail(new Error("no shell")); });
    await settle(50);
    expect(write).not.toHaveBeenCalled();
    expect(h.toasts).toEqual([]);
    write.mockRestore();
  });
});

it("reveals Reader controls when keyboard focus enters the auto-hidden toolbar", async () => {
  vi.useFakeTimers();
  const reader = must(host.querySelector<HTMLElement>(".reader"));
  const toolbar = must(host.querySelector<HTMLElement>('[role="toolbar"][aria-label="Reader controls"]'));
  const control = must(toolbar.querySelector<HTMLButtonElement>('[aria-label="Contents and search results"]'));
  const stage = must(reader.querySelector<HTMLElement>("main.stage"));
  try {
    await act(() => {
      stage.focus();
      reader.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientY: 0 }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(3300); });
    expect(reader.dataset.chrome).toBe("away");
    expect(toolbar.classList.contains("away")).toBe(true);
    await act(() => control.focus());
    expect(document.activeElement).toBe(control);
    expect(reader.dataset.chrome).toBe("shown");
    expect(toolbar.classList.contains("away")).toBe(false);

    await act(() => stage.focus());
    await act(async () => { await vi.advanceTimersByTimeAsync(3300); });
    expect(document.activeElement).toBe(stage);
    expect(reader.dataset.chrome).toBe("away");
  } finally {
    await act(() => render(null, host));
    vi.useRealTimers();
  }
});

it.each(["Enter", "Escape"] as const)("returns Reader focus to the document after page entry (%s)", async finish => {
  const stage = must(host.querySelector<HTMLElement>("main.stage"));
  const field = must(host.querySelector<HTMLInputElement>('input[aria-label="Page, of 300"]'));
  const pageKey = (target: HTMLElement, value: string) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
  const before = session().state.page;
  await act(() => { stage.focus(); pageKey(stage, "g"); });
  expect(document.activeElement).toBe(field);
  await act(() => {
    field.value = "-17";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    pageKey(field, "Enter");
  });
  expect(document.activeElement).toBe(field);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(session().state.page).toBe(before);
  await act(() => {
    field.value = "23";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    pageKey(field, finish);
  });
  const expected = finish === "Enter" ? 23 : before;
  expect(session().state.page).toBe(expected);
  expect(document.activeElement).toBe(stage);
  expect(field.value).toBe(String(expected));
  await act(() => { pageKey(stage, "ArrowRight"); });
  expect(session().state.page).toBe(expected + 1);
});

it.each(["original", "newer"] as const)("respects %s focus while Reader Find opens", async route => {
  vi.useFakeTimers();
  const stage = must(host.querySelector<HTMLElement>("main.stage"));
  const newer = must(host.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
  try {
    await act(() => {
      stage.focus();
      key("f", { ctrlKey: true });
      if (route === "newer") newer.focus();
    });
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]');
    expect(field).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(document.activeElement === (route === "newer" ? newer : field)).toBe(true);
    expect(host.contains(field)).toBe(true);
    expect(session().state.page).toBe(150);
  } finally { vi.useRealTimers(); }
});

it.each(["escape", "close button", "elsewhere"] as const)("returns focus only when Reader Find owned it (%s)", async dismissal => {
  const opener = must(host.querySelector<HTMLButtonElement>('button[aria-label="Find in PDF"]'));
  await act(() => { opener.focus(); opener.click(); });
  const find = must(host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]'));
  await vi.waitFor(() => expect(document.activeElement).toBe(find));
  const elsewhere = must(host.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
  const close = must(host.querySelector<HTMLButtonElement>('button[aria-label="Close find"]'));
  await act(() => {
    if (dismissal === "close button") {
      close.focus();
      close.click();
    } else {
      const target = dismissal === "elsewhere" ? elsewhere : find;
      target.focus();
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    }
  });
  expect(host.contains(find)).toBe(false);
  expect(document.activeElement === (dismissal === "elsewhere" ? elsewhere : opener)).toBe(true);
  expect(opener.getAttribute("aria-pressed")).toBe("false");
});

it("keeps Reader Find open and on the same match for composition or held Enter", async () => {
  const search = vi.spyOn(h.sessions.at(-1)!, "findInPages").mockReturnValue({
    hits: [{ page: 1, ordinal: 0, snippet: "fixture" }, { page: 2, ordinal: 0, snippet: "fixture" }],
    searched: 300, total: 300, truncated: false,
  });
  try {
    await act(() => { key("f", { ctrlKey: true }); });
    const input = must(host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]'));
    await act(() => { input.value = "fixture"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const count = () => host.querySelector(".findbar .count")?.textContent;
    await vi.waitFor(() => expect(count()).toBe("1 of 2"));
    const typeKey = (pressed: string, init: KeyboardEventInit = {}, fallback = false) => {
      const event = new KeyboardEvent("keydown", { key: pressed, bubbles: true, cancelable: true, ...init });
      if (fallback) Object.defineProperty(event, "keyCode", { value: 229 });
      input.dispatchEvent(event);
      return event;
    };
    await act(() => { expect(typeKey("Enter", { isComposing: true }).defaultPrevented).toBe(false); });
    await act(() => { expect(typeKey("Enter", {}, true).defaultPrevented).toBe(false); });
    await act(() => { expect(typeKey("Enter", { repeat: true }).defaultPrevented).toBe(true); });
    expect(count()).toBe("1 of 2");
    await act(() => { expect(typeKey("Escape", {}, true).defaultPrevented).toBe(false); });
    expect(host.contains(input)).toBe(true);
    await act(() => { expect(typeKey("Enter").defaultPrevented).toBe(true); });
    // Stepping to the next match settles after the keydown returns; a loaded machine can take longer than act's flush.
    await vi.waitFor(() => expect(count()).toBe("2 of 2"));
    await vi.waitFor(() => expect(host.querySelector('.sr[role="status"]')?.textContent).toBe("Match 2 of 2, page 2"));
    await act(() => { typeKey("Escape"); });
    expect(host.contains(input)).toBe(false);
  } finally { search.mockRestore(); }
});

it("does not search or jump to interim IME candidates while the person is composing in Find", async () => {
  const search = vi.spyOn(session(), "findInPages").mockImplementation((q) => ({
    hits: [{ page: q === "candidate" ? 3 : 5, ordinal: 0, snippet: q }],
    searched: 300, total: 300, truncated: false,
  }));
  try {
    await act(() => { key("f", { ctrlKey: true }); });
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]');
    if (!input) throw new Error("Expected the PDF Find field before starting composition");
    await act(() => {
      input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      input.value = "candidate";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle(250);
    expect(input.value).toBe("candidate");
    expect(search).not.toHaveBeenCalled();
    await act(() => {
      input.value = "committed";
      input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    await vi.waitFor(() => expect(search.mock.calls.map(([q]) => q)).toEqual(["committed"]));
    await vi.waitFor(() => expect(session().state.page).toBe(5));
  } finally { search.mockRestore(); }
});

it.each(["Next button", "Enter key"] as const)("does not step a retired Reader Find with its old %s", async trigger => {
  const reader = session(), previous = reader.state;
  const search = vi.spyOn(reader, "findInPages");
  const model = buildModel([1, 2].map(pageNumber => ({ pageNumber, width: 612, height: 792, items: [
    { str: "Distinct fixture passage", width: 180, transform: [12, 0, 0, 12, 20, 700] },
  ] })));
  const openFind = async () => {
    await act(() => { key("f", { ctrlKey: true }); });
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]')!;
    await act(() => { field.value = "fixture"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(() => expect(host.querySelector(".findbar .count")?.textContent).toBe("1 of 2"));
    return field;
  };
  const next = () => host.querySelector<HTMLButtonElement>('button[aria-label="Next match"]')!;
  const announcement = () => host.querySelector('.sr[role="status"]')?.textContent ?? "";
  const enter = (field: HTMLInputElement) => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  try {
    await act(() => {
      reader.state = { ...previous, model, pages: 2 };
      reader.goto(1);
      key("r");
    });
    expect(view()).toBe("reflow");
    const field = await openFind();
    const close = host.querySelector<HTMLButtonElement>('button[aria-label="Close find"]')!;
    const retiredNext = next();
    const reads = search.mock.calls.length, jumpCount = h.jumps.length;
    await act(() => {
      close.click();
      if (trigger === "Next button") retiredNext.click();
      else enter(field);
    });
    expect(host.querySelector(".findbar")).toBeNull();
    expect(announcement()).not.toContain("Match 2 of 2");
    expect(reader.state.page).toBe(1);
    expect(h.jumps).toHaveLength(jumpCount);
    expect(search).toHaveBeenCalledTimes(reads);

    const fresh = await openFind();
    await act(() => {
      if (trigger === "Next button") next().click();
      else enter(fresh);
    });
    expect(host.querySelector(".findbar .count")?.textContent).toBe("2 of 2");
    expect(reader.state.page).toBe(2);
  } finally {
    search.mockRestore();
    await act(() => { reader.state = previous; reader.observe(149); });
  }
});

it("does not show or step through the previous Find results while newer text debounces", async () => {
  const search = vi.spyOn(h.sessions.at(-1)!, "findInPages").mockImplementation((q) => ({
    hits: [{ page: 1, ordinal: 0, snippet: q }, ...(q === "first" ? [{ page: 2, ordinal: 0, snippet: q }] : [])],
    searched: 300, total: 300, truncated: false,
  }));
  try {
    await act(() => { key("f", { ctrlKey: true }); });
    const input = must(host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]'));
    const type = (text: string) => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); };
    const count = () => host.querySelector(".findbar .count")?.textContent;
    const next = () => must(host.querySelector<HTMLButtonElement>('button[aria-label="Next match"]'));
    await act(() => { type("first"); });
    await vi.waitFor(() => expect(count()).toBe("1 of 2"));
    await act(() => {
      type("second");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(count()).toBe("");
    expect(next().disabled).toBe(true);
    expect(host.querySelector(".findbar")?.textContent).toContain("Searching");
    await vi.waitFor(() => expect(count()).toBe("1 of 1"));
    expect(next().disabled).toBe(false);
    expect(search.mock.calls.map(([query]) => query)).toEqual(["first", "second"]);
  } finally { search.mockRestore(); }
});

it.each([
  { label: "no pages searched", searched: 0, hits: false, status: "No pages could be searched", panel: "No pages could be searched", tab: "Results" },
  { label: "some pages searched with no matches", searched: 2, hits: false, status: "No matches in the 2 of 5 pages searched", panel: "No matches in the 2 of 5 pages searched", tab: "Results" },
  { label: "some pages searched with matches", searched: 2, hits: true, status: "1 of 1 · 2 of 5 pages searched", panel: "2 of 5 pages searched", tab: "Results" },
  { label: "a complete search with no matches", searched: 5, hits: false, status: "No matches", panel: "No matches for “fixture”.", tab: "Results" },
] as const)("shows truthful PDF search coverage in the Results sidebar: $label", async ({ searched, hits, status, panel, tab }) => {
  const reader = session(), previous = reader.state;
  const search = vi.spyOn(reader, "findInPages").mockReturnValue({
    hits: hits ? [{ page: 2, ordinal: 0, snippet: "fixture match" }] : [],
    searched, total: 5, truncated: false,
  });
  try {
    await act(() => {
      reader.state = { ...reader.state, page: 1, pages: 5, extracted: hits ? searched : 5 };
      reader.goto(2);
      key("f", { ctrlKey: true });
    });
    if (!host.querySelector(".side")) await pressAll("s");
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]');
    if (!input) throw new Error("Expected the Find field");
    const results = () => host.querySelector('.side [role="tabpanel"]');
    const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => { type("fixture"); });
    // The Results tab is offered once there is a query.
    const resultsTab = await vi.waitFor(() => {
      const tab = [...host.querySelectorAll<HTMLButtonElement>('.side [role="tab"]')].find(button => button.textContent?.startsWith("Results"));
      if (!tab) throw new Error("Expected the Results tab once there is a query");
      return tab;
    });
    await act(() => { resultsTab.click(); });
    if (hits) {
      await vi.waitFor(() => expect(results()?.textContent).toContain("Searching 2 of 5 pages"));
      expect(results()?.querySelector("button")?.textContent).toContain("fixture match");
      await act(() => {
        reader.state = { ...reader.state, extracted: 5 };
        reader.goto(3);
      });
    }
    await vi.waitFor(() => expect(host.querySelector(".findbar .count")?.textContent).toBe(status));
    expect(results()?.textContent).toContain(panel);
    expect(resultsTab.textContent).toBe(tab);
    if (hits) expect(results()?.querySelector("button")?.textContent).toContain("fixture match");
    if (searched < 5) expect(results()?.textContent).not.toContain("No matches for");
    await act(() => { type(""); });
    expect(results()?.textContent).toContain("Search the PDF with Find");
    expect(resultsTab.textContent).toBe("Results");
  } finally {
    reader.state = previous;
    search.mockRestore();
  }
});

it.each(["page", "reflow"] as const)("does not activate a Reader result from an older query (%s)", async mode => {
  const reader = session(), original = reader.state;
  const search = vi.spyOn(reader, "findInPages").mockImplementation(query => ({
    hits: [query === "oldmatch" ? 2 : 3, 4].map(page => ({ page, ordinal:0, snippet:query })),
    searched:4, total:4, truncated:false,
  }));
  const model = buildModel(["Beginning", "oldmatch", "newmatch", "oldmatch newmatch"].map((str, i) => ({
    pageNumber:i + 1, width:612, height:792, items:[{ str, width:110, transform:[12, 0, 0, 12, 20, 700] }],
  })));
  const sidebar = () => host.querySelector('aside[aria-label="Document navigation"]');
  const hit = (page: number) => [...(sidebar()?.querySelectorAll<HTMLButtonElement>(".results button") ?? [])]
    .find(button => button.querySelector(".pg")?.textContent === `p. ${page}`);
  try {
    await act(() => {
      reader.state = { ...original, model, pages:4, extracted:4 };
      reader.goto(4);
      if (mode === "reflow") key("r");
    });
    expect(view()).toBe(mode);
    await act(() => { key("f", { ctrlKey:true }); });
    if (!sidebar()) await pressAll("s");
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]')!;
    const type = (value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles:true }));
    };
    await act(() => type("oldmatch"));
    // The Results tab is offered once there is a query.
    const results = await vi.waitFor(() => {
      const tab = [...(sidebar()?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])].find(button => button.textContent?.startsWith("Results"));
      if (!tab) throw new Error("Missing Reader Results tab once there is a query");
      return tab;
    });
    await act(() => results.click());
    await vi.waitFor(() => expect(hit(2)?.textContent).toContain("oldmatch"));
    await act(() => { reader.goto(4); });
    const retired = hit(2)!;
    await act(() => { type("newmatch"); retired.click(); });
    expect(sidebar()).not.toBeNull();
    expect(reader.state.page).toBe(4);

    await vi.waitFor(() => expect(hit(3)?.textContent).toContain("newmatch"));
    expect(hit(2)).toBeUndefined();
    await act(() => hit(3)?.click());
    await vi.waitFor(() => expect(reader.state.page).toBe(3));
    expect(sidebar()).toBeNull();
  } finally {
    search.mockRestore();
    await act(() => { reader.state = original; reader.observe(149); });
  }
});

it.each(["Contents", "Pages", "outside"] as const)("keeps focus usable when narrow Reader navigation closes after a choice (%s)", async choice => {
  const reader = session(), original = reader.state;
  const stage = must(host.querySelector<HTMLElement>("main.stage"));
  const outside = must(host.querySelector<HTMLButtonElement>('button[aria-label="More"]'));
  const sidebar = () => host.querySelector<HTMLElement>('aside[aria-label="Document navigation"]');
  try {
    await act(() => {
      reader.state = { ...original, pages: 2, outline: [{ title: "Exact fixture chapter", page: 2, level: 1, source: "pdf" }] };
      reader.goto(1);
      key("s");
    });
    let target: HTMLElement | null | undefined;
    if (choice === "Contents") target = sidebar()?.querySelector<HTMLButtonElement>(".outline button");
    else {
      const pages = [...(sidebar()?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])]
        .find(tab => tab.textContent === "Pages");
      if (!pages) throw new Error("Missing Pages tab");
      await act(() => pages.click());
      target = sidebar()?.querySelector<HTMLElement>('.thumbs [role="option"][aria-label="Page 2"]');
    }
    if (!target) throw new Error("Missing page navigation control");
    const focused = choice === "outside" ? outside : target;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    await act(() => target.click());
    expect(reader.state.page).toBe(2);
    expect(sidebar()).toBeNull();
    expect(document.activeElement).toBe(choice === "outside" ? outside : stage);
  } finally {
    await act(() => { reader.state = original; reader.observe(149); });
  }
});

it.each(["Contents", "Pages"] as const)("ignores a Reader sidebar page choice from the retired PDF (%s)", async choice => {
  const reader = session(), original = reader.state;
  const sidebar = () => host.querySelector<HTMLElement>('aside[aria-label="Document navigation"]');
  const control = (page: number) => choice === "Contents"
    ? sidebar()?.querySelector<HTMLButtonElement>(".outline button")
    : sidebar()?.querySelector<HTMLButtonElement>(`.thumbs [role="option"][aria-label="Page ${page}"]`);
  try {
    await act(() => {
      reader.state = { ...original, pages:5, outline:[{ title:"Previous chapter", page:2, level:1, source:"pdf" }] };
      reader.goto(1);
      key("s");
    });
    if (choice === "Pages") {
      const tab = [...(sidebar()?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])].find(button => button.textContent === "Pages");
      if (!tab) throw new Error("Missing Pages tab");
      await act(() => tab.click());
    }
    const retired = control(2);
    if (!retired) throw new Error("Missing original Reader sidebar control");
    const before = reader.gotoSeq;
    await act(() => {
      reader.state = { ...reader.state, generation:original.generation + 1, title:"Replacement PDF",
        outline:[{ title:"Replacement chapter", page:3, level:1, source:"pdf" }] };
      reader.observe(4);
      retired.click();
    });
    expect(reader.state.page).toBe(4);
    expect(reader.gotoSeq).toBe(before);
    expect(sidebar()).not.toBeNull();
    const current = control(3);
    if (!current) throw new Error("Missing current Reader sidebar control");
    if (choice === "Contents") expect(current.textContent).toContain("Replacement chapter");
    await act(() => current.click());
    expect(reader.state.page).toBe(3);
    expect(reader.gotoSeq).toBe(before + 1);
    expect(sidebar()).toBeNull();
  } finally {
    await act(() => { reader.state = original; reader.observe(149); });
  }
});

it("uses PDF page labels in the Pages panel without changing the physical jump target", async () => {
  const model = buildModel([1, 2].map(pageNumber => ({
    pageNumber, label: pageNumber === 1 ? "i" : "ii", width: 612, height: 792, items: [],
  })));
  const previousState = session().state;
  try {
    await act(() => {
      session().state = { ...session().state, model, pages: 2 };
      session().goto(1);
      key("s");
    });
    const pagesTab = [...host.querySelectorAll<HTMLButtonElement>('.side [role="tab"]')].find((tab) => tab.textContent === "Pages");
    if (!pagesTab) throw new Error("Missing Pages tab");
    await act(() => { pagesTab.click(); });
    const options = [...host.querySelectorAll<HTMLElement>('.thumbs [role="option"]')];
    expect(options.map((option) => option.getAttribute("aria-label"))).toEqual(["Page i", "Page ii"]);
    const second = options[1];
    if (!second) throw new Error("Missing second thumbnail");
    await act(() => { second.click(); });
    expect(session().state.page).toBe(2);
  } finally {
    session().state = previousState;
  }
});

it("steps through every quick Reader Find action in reflow", async () => {
  const model = buildModel([1, 2, 3].map(pageNumber => ({ pageNumber, width: 612, height: 792, items: [
    { str: "Distinct fixture passage", width: 180, transform: [12, 0, 0, 12, 20, 700] },
  ] })));
  await act(() => {
    session().state = { ...session().state, model };
    session().goto(1);
    key("r");
  });
  expect(view()).toBe("reflow");
  await act(() => { key("f", { ctrlKey: true }); });
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]');
  if (!field) throw new Error("Missing Find field");
  await act(() => {
    field.value = "fixture";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const count = () => host.querySelector(".findbar .count")?.textContent;
  await vi.waitFor(() => expect(count()).toBe("1 of 3"));
  const step = (previous = false) => field.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Enter", bubbles: true, cancelable: true, shiftKey: previous,
  }));
  await act(() => { step(); step(); });
  expect(count()).toBe("3 of 3");
  expect(session().state.page).toBe(3);
  await act(() => { step(true); step(true); });
  expect(count()).toBe("1 of 3");
  expect(session().state.page).toBe(1);
});

it("continues Reader Reading view Find from the chosen sidebar result", async () => {
  const reader = session(), original = reader.state;
  const model = buildModel([1, 2, 3, 4, 5].map(pageNumber => ({ pageNumber, width: 612, height: 792, items: [
    { str: "Distinct fixture passage", width: 180, transform: [12, 0, 0, 12, 20, 700] },
  ] })));
  const sidebar = () => host.querySelector('aside[aria-label="Document navigation"]');
  const count = () => host.querySelector(".findbar .count")?.textContent;
  const hit = (page: number) => [...(sidebar()?.querySelectorAll<HTMLButtonElement>(".results button") ?? [])]
    .find(button => button.querySelector(".pg")?.textContent === `p. ${page}`);
  try {
    await act(() => {
      reader.state = { ...original, model, pages: 5 };
      reader.goto(1);
      key("r");
    });
    expect(view()).toBe("reflow");
    await act(() => { key("f", { ctrlKey: true }); });
    if (!sidebar()) await pressAll("s");
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]');
    if (!field) throw new Error("Missing Find field");
    await act(() => {
      field.value = "fixture";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // The Results tab is offered once there is a query.
    const results = await vi.waitFor(() => {
      const tab = [...(sidebar()?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])].find(button => button.textContent?.startsWith("Results"));
      if (!tab) throw new Error("Missing Reader Results tab once there is a query");
      return tab;
    });
    await act(() => results.click());
    await vi.waitFor(() => expect(hit(4)).toBeDefined());
    const fourth = hit(4)!;
    await act(() => fourth.click());
    expect(reader.state.page).toBe(4);
    expect(count()).toBe("4 of 5");
    expect(sidebar()).toBeNull();

    const step = (previous = false) => field.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true, shiftKey: previous,
    }));
    await act(() => { step(); });
    expect(reader.state.page).toBe(5);
    expect(count()).toBe("5 of 5");
    await act(() => { step(); });
    expect(reader.state.page).toBe(1);
    expect(count()).toBe("1 of 5");
    await act(() => { step(true); step(true); });
    expect(reader.state.page).toBe(4);
    expect(count()).toBe("4 of 5");
  } finally {
    await act(() => { reader.state = original; reader.observe(149); });
  }
});

it("discloses the limit when Reader Find can only step through the first matches in reflow", async () => {
  const model = buildModel(Array.from({ length: 201 }, (_, i) => ({
    pageNumber: i + 1, width: 612, height: 792, items: [
      { str: Array(10).fill("fixture").join(" "), width: 480, transform: [12, 0, 0, 12, 20, 700] },
    ],
  })));
  await act(() => {
    session().state = { ...session().state, model };
    session().goto(1);
    key("r");
    key("f", { ctrlKey: true });
  });
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]');
  if (!field) throw new Error("Missing Find field");
  await act(() => {
    field.value = "fixture";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const count = () => host.querySelector(".findbar .count")?.textContent;
  await vi.waitFor(() => expect(count()).toBe("1 of 2000 shown"));
  // The count shows a moment before the effect that starts a new search at its first match; a step must come after both.
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  const step = (shiftKey: boolean) => field.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Enter", bubbles: true, cancelable: true, shiftKey,
  }));
  await act(() => { step(true); });
  expect(count()).toBe("2000 of 2000 shown");
  expect(session().state.page).toBe(200);
  await act(() => { step(false); });
  expect(count()).toBe("1 of 2000 shown");
  expect(session().state.page).toBe(1);
});

it("takes whole words as a selection drawn with the pointer is let go, and leaves one drawn with keys", async () => {
  const model = buildModel([{ pageNumber: 1, width: 612, height: 792, items: [{ str: "Worms turn the soil at night", width: 200, transform: [12, 0, 0, 12, 20, 700] }] }]);
  const reader = session(), before = reader.state;
  try {
    await act(() => { reader.state = { ...reader.state, model, pages: 1 }; reader.goto(1); key("r"); });
    const text = must(must(host.querySelector(".reflow p, .reflow [data-block-id]")).firstChild), selection = must(window.getSelection());
    selection.setBaseAndExtent(text, 1, text, 17);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", shiftKey: true, bubbles: true }));
    expect(String(selection)).toBe("orms turn the so");
    document.dispatchEvent(new MouseEvent("mouseup", { button: 0, bubbles: true }));
    expect(String(selection)).toBe("Worms turn the soil");
  } finally { window.getSelection()?.removeAllRanges(); await act(() => { reader.state = before; reader.observe(149); }); }
});

it("starts Find in the reading view at the page being read, and goes round to the start from the last match", async () => {
  const model = buildModel(Array.from({ length: 6 }, (_, i) => ({
    pageNumber: i + 1, width: 612, height: 792, items: [{ str: i === 3 ? "Nothing of it here" : "A fixture passage", width: 110, transform: [12, 0, 0, 12, 20, 700] }],
  })));
  const reader = session(), before = reader.state;
  try {
    await act(() => { reader.state = { ...reader.state, model }; reader.goto(4); key("r"); key("f", { ctrlKey: true }); });
    const field = must(host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]')), count = () => host.querySelector(".findbar .count")?.textContent;
    const type = (text: string) => act(() => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await type("fixture");
    await vi.waitFor(() => expect(count()).toBe("4 of 5"));
    await vi.waitFor(() => expect(reader.state.page).toBe(5));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    const enter = () => act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await enter(); expect([count(), reader.state.page]).toEqual(["5 of 5", 6]);
    await enter(); expect([count(), reader.state.page]).toEqual(["1 of 5", 1]);
  } finally { await act(() => { reader.state = before; reader.observe(149); }); }
});

it("shows how far through the document the reader is, in words and as a bar", async () => {
  const s = session().state;
  if (s.pages < 2) return;
  expect(host.querySelector(".readleft")?.textContent).toMatch(new RegExp(`^${Math.round((s.page / s.pages) * 100)}% read`));
  expect(host.querySelector(".readbar")).not.toBeNull();
});

it("opens Find in PDF on / and shows its keycap while the field is empty", async () => {
  await act(() => { key("/"); });
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]');
  if (!field) throw new Error("Find did not open on /");
  expect(host.querySelector(".findbar .find-key kbd, .findbar .find-key")?.textContent).toBe("/");
  await act(() => {
    field.value = "fixture";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelector(".findbar .find-key")).toBeNull();
});

describe("the Keyboard shortcuts sheet in the App (APP-READER-12)", () => {
  const SHEET = '[role="dialog"][aria-label="Keyboard shortcuts"]';
  const sheet = () => document.querySelector<HTMLElement>(SHEET);
  /** The element `sel` names, or a failure that says which was missing. */
  const one = <T extends Element>(sel: string, root: ParentNode = document): T => {
    const el = root.querySelector<T>(sel);
    if (!el) throw new Error(`no ${sel}`);
    return el;
  };
  const field = () => one<HTMLInputElement>(`${SHEET} input[aria-label="Find a shortcut"]`);
  /** The sheet is loaded on first open: wait for it, and for its focus scope to place focus. */
  const opened = async () => {
    for (let i = 0; i < 50 && !sheet(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    return sheet();
  };
  const press = async (target: EventTarget, k: string, over: KeyboardEventInit = {}) => {
    await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over })); });
  };
  const more = () => one<HTMLButtonElement>('button[aria-label="More"]', host);

  it("? opens it with focus in Find a shortcut; Escape closes it and gives focus back", async () => {
    more().focus();
    await press(window, "?", { shiftKey: true });
    expect(await opened()).toBeTruthy();
    expect(document.activeElement).toBe(field());
    await press(field(), "Escape");
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it("keys typed into Find a shortcut find rows and do nothing in the Reader, ? included", async () => {
    await press(window, "?", { shiftKey: true });
    await opened();
    for (const k of ["n", "r", "?", "]", "s"]) await press(field(), k, k === "?" ? { shiftKey: true } : {});
    expect(sheet()).toBeTruthy();
    expect(session().state.page).toBe(150);
    expect(view()).toBe("page");
    expect(host.querySelector(".side")).toBeNull();
    await act(async () => { field().value = "pres"; field().dispatchEvent(new Event("input", { bubbles: true })); });
    expect([...one(SHEET).querySelectorAll("dl > div > dt")].map((d) => d.textContent)).toEqual(["Present Page view"]);
  });

  it("? typed into another field does not open it", async () => {
    const other = document.createElement("input");
    document.body.append(other);
    try {
      await press(other, "?", { shiftKey: true });
      await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
      expect(sheet()).toBeNull();
    } finally { other.remove(); }
  });

  it("More → More… → Keyboard shortcuts opens it, and the query starts empty each time it opens", async () => {
    await act(async () => { more().click(); });
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
    // At rest the sheet's row is folded behind More…, which shows it in place and moves focus to the first revealed row.
    expect(rows().some((b) => b.textContent === "Keyboard shortcuts")).toBe(false);
    // Eight, "Read aloud from the start", which is Voice's (#1585), and "Draw on the pages": as many as a menu shows (SIMPLE_FIRST.md).
    expect(rows().length).toBeLessThanOrEqual(10);
    expect(rows().at(0)?.textContent).toBe("Open file…");
    expect(rows().at(-1)?.textContent).toBe("Close PDF");
    const fold = rows().find((b) => b.textContent === "More…");
    expect(fold?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { fold?.click(); });
    expect(document.activeElement?.textContent).toBe("Print");
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')].find((b) => b.textContent === "Keyboard shortcuts");
    expect(item?.getAttribute("aria-keyshortcuts")).toBe("?");
    await act(async () => { item?.click(); });
    expect(await opened()).toBeTruthy();
    await act(async () => { field().value = "zoom"; field().dispatchEvent(new Event("input", { bubbles: true })); });
    // Escape empties the box first (the kit's search box), and then closes the sheet.
    await press(field(), "Escape");
    expect(field().value).toBe("");
    await press(field(), "Escape");
    expect(sheet()).toBeNull();
    await press(window, "?", { shiftKey: true });
    await opened();
    expect(field().value).toBe("");
  });
});

it("does not capture a dragged PDF passage or link as a file drop", async () => {
  const pane = host.querySelector(".reader main");
  if (!pane) throw new Error("Missing Reader page surface");
  const reader = session();
  const open = vi.spyOn(reader, "openFile").mockResolvedValue(reader.state);
  const send = async (type: "dragover" | "drop", types: string[], files: File[] = []) => {
    // Preact uses the prop's casing when the DOM fixture does not expose the native drag event handler.
    const eventType = `on${type}` in pane ? type : type === "dragover" ? "DragOver" : "Drop";
    const event = new Event(eventType, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { types, files } });
    await act(() => { pane.dispatchEvent(event); });
    return event;
  };
  try {
    const overlay = () => host.querySelector(".drop");
    for (const drag of [["text/plain", "text/html"], ["text/uri-list"]] as const) {
      expect((await send("dragover", [...drag])).defaultPrevented).toBe(false);
      expect(overlay()).toBeNull();
      expect((await send("drop", [...drag])).defaultPrevented).toBe(false);
    }
    expect(open).not.toHaveBeenCalled();
    const pdf = new File(["fixture not parsed"], "paper.pdf", { type: "application/pdf" });
    expect((await send("dragover", ["Files"])).defaultPrevented).toBe(true);
    expect(overlay()?.textContent).toBe("Drop a PDF to open it");
    expect((await send("drop", ["Files"], [pdf])).defaultPrevented).toBe(true);
    expect(overlay()).toBeNull();
    expect(open).toHaveBeenCalledExactlyOnceWith(pdf);
  } finally { open.mockRestore(); }
});

describe("Find brings the words back", () => {
  const field = () => must(host.querySelector<HTMLInputElement>('input[aria-label="Find in PDF"]'));
  const count = () => host.querySelector(".findbar .count")?.textContent;
  const type = (text: string) => act(() => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });
  const open = async () => { await act(() => { key("f", { ctrlKey: true }); }); await vi.waitFor(() => expect(document.activeElement).toBe(field())); };
  const close = () => act(() => { must(host.querySelector<HTMLButtonElement>('button[aria-label="Close find"]')).click(); });
  const finds = () => vi.spyOn(session(), "findInPages").mockImplementation((q) => ({
    hits: [{ page: 160, ordinal: 0, snippet: q }, { page: 170, ordinal: 0, snippet: q }], searched: 300, total: 300, truncated: false,
  }));

  it("opened again, it has the last words, selected, and leaves the page where it is until Enter or F3", async () => {
    const search = finds();
    try {
      await open(); await type("harbour");
      await vi.waitFor(() => expect(session().state.page).toBe(160));
      await close();
      await act(() => { session().observe(150); });
      const jumps = h.jumps.length;
      await open();
      expect(field().value).toBe("harbour");
      expect([field().selectionStart, field().selectionEnd]).toEqual([0, 7]);
      await vi.waitFor(() => expect(count()).toBe("1 of 2"));
      expect(session().state.page).toBe(150);
      expect(h.jumps).toHaveLength(jumps);
      await act(() => { key("F3"); });
      expect(count()).toBe("1 of 2"); expect(session().state.page).toBe(160);
      await act(() => { key("F3"); });
      expect(count()).toBe("2 of 2"); expect(session().state.page).toBe(170);
      await act(() => { key("F3", { shiftKey: true }); });
      expect(count()).toBe("1 of 2");
    } finally { search.mockRestore(); }
  });

  it("F3 with Find closed opens it at the last words, and an emptied field is forgotten", async () => {
    const search = finds();
    try {
      await open(); await type("harbour"); await close();
      await act(() => { key("F3"); });
      expect(field().value).toBe("harbour");
      await type(""); await close(); await open();
      expect(field().value).toBe("");
    } finally { search.mockRestore(); }
  });

  it("looks for the words selected on the page", async () => {
    const search = finds(), stage = must(host.querySelector<HTMLElement>("main.stage"));
    const page = stage.appendChild(document.createElement("div"));
    page.className = "page"; page.dataset.page = "150"; page.textContent = "the old harbour wall";
    try {
      window.getSelection()?.setBaseAndExtent(must(page.firstChild), 4, must(page.firstChild), 15);
      await act(() => { key("f", { ctrlKey: true }); });
      expect(field().value).toBe("old harbour");
      await vi.waitFor(() => expect(count()).toBe("1 of 2"));
      expect(session().state.page).toBe(150);
    } finally { page.remove(); window.getSelection()?.removeAllRanges(); search.mockRestore(); }
  });
});
