// @vitest-environment happy-dom
// "Print a note" (labs) in the Notes view: the row and the key with the switch on, off and flipped; what stands on the paper;
// that everything is as it was afterwards; and a window that cannot print.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  text: "", settings: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.cbs.add(cb); return () => mocks.cbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const NOTE = "Sync 22 Dec\n\n- [ ] Maya: send the list";
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const start = async (on = true) => {
  mocks.settings = on ? { labsPrint: true } : {};
  mocks.api.list.mockResolvedValue([{ id: "n_1", text: NOTE, title: "Sync", pinned: false, createdAt: 1, updatedAt: 5 }]);
  await act(async () => { render(<App />, host); }); await tick();
};
const flip = async (on: boolean) => { mocks.settings = { labsPrint: on }; await act(async () => { for (const cb of [...mocks.cbs]) cb(mocks.settings); }); await tick(); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); await tick(); };
const openMore = () => press(host.querySelector('.editor .bar [aria-label="More"]'));
const row = () => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Print or save as PDF"));
const key = async () => { const e = new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true }); await act(async () => { window.dispatchEvent(e); }); await tick(); return e.defaultPrevented; };
const paper = () => document.querySelector(".note-print");
const print = vi.fn();
const says = (what: string) => window.dispatchEvent(new Event(what));
const toasts = async () => (await import("@mini/sdk")).mini.ui as unknown as { toast: ReturnType<typeof vi.fn>; toastError: ReturnType<typeof vi.fn> };

beforeEach(() => { vi.clearAllMocks(); print.mockReset().mockImplementation(() => { says("beforeprint"); }); vi.stubGlobal("print", print); window.print = print; });
afterEach(async () => { says("afterprint"); await act(async () => { render(null, host); }); vi.useRealTimers(); });

describe("Print a note", () => {
  it("off: no row, and the key is left alone; on and off again while open", async () => {
    await start(false);
    await openMore(); expect(row()).toBeUndefined(); await openMore();
    expect(await key()).toBe(false);
    await flip(true);
    await openMore(); expect(row()).toBeTruthy(); await openMore();
    expect(await key()).toBe(true);
    await flip(false);
    expect(paper()).toBeNull();
    expect(await key()).toBe(false);
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("puts the note alone on the paper, and takes it away when the print window has read it", async () => {
    await start();
    const title = document.title;
    await openMore(); await press(row());
    expect(print).toHaveBeenCalledTimes(1);
    expect(paper()?.shadowRoot?.querySelector("h1")?.textContent).toBe("Sync 22 Dec");
    expect(paper()?.shadowRoot?.querySelectorAll("li.task")).toHaveLength(1);
    expect(document.title).toBe("Sync 22 Dec");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    says("afterprint");
    expect(paper()).toBeNull();
    expect(document.title).toBe(title);
    expect(mocks.api.update).not.toHaveBeenCalled();
  });

  it("a second print starts over, and leaves one page only", async () => {
    await start();
    await key(); await key();
    expect(print).toHaveBeenCalledTimes(2);
    expect(document.querySelectorAll(".note-print")).toHaveLength(1);
  });

  it("where no print window opens, the note is saved as a web page, and that is said", async () => {
    print.mockImplementation(() => {});
    const saved: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    await start();
    await key();
    await act(async () => { await new Promise((r) => setTimeout(r, 1700)); }); await tick();
    expect(paper()).toBeNull();
    expect(saved).toEqual([expect.stringMatching(/\.html$/)]);
    expect((await toasts()).toast).toHaveBeenCalledWith(expect.stringContaining("The print window can't open here"));
    click.mockRestore();
  });
});
