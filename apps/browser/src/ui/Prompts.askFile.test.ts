// @vitest-environment happy-dom
// Labs, Ask from where it asked, round thirty-nine: a page's file request is the same compact card as a permission request, grown
// out of the control that asked, with the page held behind it on the person's own tab. The answers are unchanged: Cancel (Escape)
// and Choose file, which waits out the click guard. With the switch off, or a permission card up in the same view, it is the bar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ComponentChild, h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { FilePrompt } from "../core/prompts";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const wv = { answerPermission: vi.fn(async (..._a: unknown[]) => ({})), answerFileChooser: vi.fn(async (..._a: unknown[]) => ({})) };

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { FileBar } = await import("./Prompts");
const Live = await import("../live");
const { ASK_GUARD_MS } = await import("../core/prompts");

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  wv.answerFileChooser.mockClear();
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async (vnode: ComponentChild) => { await act(() => { render(vnode, root); }); await tick(); await tick(); };
const armed = () => act(async () => { await new Promise((r) => setTimeout(r, ASK_GUARD_MS + 20)); });
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const press = async (label: string) => { await act(async () => { const b = button(label); if (!b) throw new Error(`no ${label} button`); b.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", url: "https://photos.example.com/album", agent: false, ...extra });
const fileAsk = (extra: Record<string, unknown> = {}) => {
  const p = { kind: "file", requestId: "f1", wvId: "wv1", tabId: "t1", multiple: false, accept: ["image/*"], at: Date.now(), ...extra } as FilePrompt;
  Live.queuePrompt(p);
  return p;
};
const element = { kind: "element", box: { x: 380, y: 300, w: 140, h: 36 }, name: "Upload photo", vw: 1000, vh: 580 };
type Args = { arm?: boolean; clear?: boolean; origin?: string; pressedWithin?: number; draw?: boolean; key?: string };

describe("the file request card", () => {
  it("names the control that asked, outlines it with the page held, and clears it when a file is chosen", async () => {
    const calls: Args[] = [];
    const anchorPage = vi.fn(async (a: Args) => { calls.push(a); return a.origin ? { ...element, armed: true } : { cleared: 1 }; });
    const evalPage = vi.fn(async (_s: string) => null);
    await mount(h(FileBar, { prompt: fileAsk(), host: "photos.example.com", anchored: true, tab: tab(), evalPage, anchorPage }));
    const card = root.querySelector(".ask-where.ask-file") as HTMLElement;
    expect(card).toBeTruthy();
    expect(card.getAttribute("aria-label")).toBe("photos.example.com wants a file");
    expect(calls[0]).toMatchObject({ origin: "https://photos.example.com", draw: true, key: "hold:f1" });
    expect(card.querySelector('[data-cell="what"] dd')?.textContent).toBe("A file you pick, for photos.example.com (image/*)");
    expect(card.querySelector(".ask-from")?.textContent).toBe("Asked right after you used “Upload photo”, outlined on the page.");
    expect(card.querySelector("[data-held]")).toBeTruthy();
    expect(card.querySelector('[data-cell="cost"] dd')?.textContent).toContain("gets only what you pick");
    // The click guard: Choose file does nothing at first; Cancel would work at once.
    expect(button("Choose file")?.disabled).toBe(true);
    await armed();
    await press("Choose file");
    expect(wv.answerFileChooser).toHaveBeenCalledWith("wv1", "f1", { pick: true });
    expect(Live.prompts.value).toEqual([]);
    // The request left the queue: its outline (and the hold) go with it.
    expect(calls.at(-1)).toEqual({ clear: true, key: "hold:f1" });
    // The engine answered, so the page script never looked; it only clears anything of its own with the request.
    expect(evalPage.mock.calls.every(([s]) => !String(s).includes("WANT="))).toBe(true);
  });

  it("Escape cancels at once, and a second press does nothing more", async () => {
    await mount(h(FileBar, { prompt: fileAsk(), host: "photos.example.com", anchored: true, tab: tab(), evalPage: vi.fn(async () => element) }));
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); });
    expect(wv.answerFileChooser).toHaveBeenCalledTimes(1);
    expect(wv.answerFileChooser).toHaveBeenCalledWith("wv1", "f1", { cancel: true });
    await press("Cancel");
    expect(wv.answerFileChooser).toHaveBeenCalledTimes(1);
  });

  it("on a tab an agent run drives it says the agent used it, and never holds the page", async () => {
    const calls: Args[] = [];
    const anchorPage = vi.fn(async (a: Args) => { calls.push(a); return { ...element, armed: true }; });
    await mount(h(FileBar, { prompt: fileAsk({ agent: true, waiting: { run: "run1", label: "Sam's task", since: Date.now() } }), host: "photos.example.com", anchored: true, tab: tab({ agent: true }), anchorPage }));
    expect(calls[0]?.key).toBe("f1");
    expect(root.querySelector(".ask-from")?.textContent).toContain("right after the agent used “Upload photo”");
    expect(root.querySelector("[data-held]")).toBeNull();
    expect(root.querySelector(".ask-sub")?.textContent).toBe("Sam's task is waiting for your answer.");
  });

  it("on a page that is not a web page nothing is looked for, and the card says it couldn't tell", async () => {
    const evalPage = vi.fn(async () => element);
    const anchorPage = vi.fn(async () => element);
    await mount(h(FileBar, { prompt: fileAsk({ multiple: true, accept: [] }), host: "", anchored: true, tab: tab({ url: "file:///tmp/form.html" }), evalPage, anchorPage }));
    expect(evalPage).not.toHaveBeenCalled();
    expect(anchorPage).not.toHaveBeenCalled();
    expect(root.querySelector('[data-cell="where"] dd')?.textContent).toBe("This tab. Mini couldn't tell which part of the page asked.");
    expect(button("Choose files")).toBeTruthy();
  });

  it("is the plain bar with the switch off, or when a permission card is up in the same view", async () => {
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    const evalPage = vi.fn(async () => element);
    await mount(h(FileBar, { prompt: fileAsk(), host: "photos.example.com", anchored: true, tab: tab(), evalPage }));
    expect(root.querySelector(".ask-where")).toBeNull();
    expect(root.querySelector(".prompt-bar")?.textContent).toContain("photos.example.com wants a file (image/*)");
    await press("Choose file");
    expect(wv.answerFileChooser).toHaveBeenCalledWith("wv1", "f1", { pick: true });
    render(null, root);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    await mount(h(FileBar, { prompt: fileAsk({ requestId: "f2" }), host: "photos.example.com", anchored: false, tab: tab(), evalPage }));
    expect(root.querySelector(".ask-where")).toBeNull();
    expect(root.querySelector(".prompt-bar")).toBeTruthy();
    expect(evalPage).not.toHaveBeenCalled();
  });
});
