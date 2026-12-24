// @vitest-environment happy-dom
// "A follow-up from meeting notes" (labs) in the Notes view: off, on and flipped while open; the message, its lines and
// formats; copy; saving it as a new note; and that the note it is made from is never written.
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
const writeText = vi.fn(async (_t: string) => {});
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
const NOTE = "# Sync 22 Dec\n\nDecision: open in March\n- [ ] Maya: send the list\nWho brings chairs?";
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); await tick(); };
const start = async (on = true, text = NOTE) => {
  mocks.settings = on ? { labsFollowUp: true } : {};
  mocks.api.list.mockResolvedValue([{ id: "n_1", text, title: "Sync", pinned: false, createdAt: 1, updatedAt: 5 }]);
  await act(async () => { render(<App />, host); }); await tick();
};
const flip = async (on: boolean) => { mocks.settings = { labsFollowUp: on }; await act(async () => { for (const cb of [...mocks.cbs]) cb(mocks.settings); }); await tick(); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const openMore = () => press(host.querySelector('.editor .bar [aria-label="More"]'));
const row = () => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Write a follow-up"));
const sheet = () => document.querySelector<HTMLElement>('.mini-sheet[aria-label="Write a follow-up"]');
const button = (name: string) => [...(sheet()?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const message = (): HTMLTextAreaElement => { const ta = sheet()?.querySelector("textarea"); if (!ta) throw new Error("no message"); return ta; };
const type = async (text: string) => { const ta = message(); ta.value = text; await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); };
const box = (label: string) => [...(sheet()?.querySelectorAll("label") ?? [])].find((l) => l.textContent === label)?.querySelector("input");
const open = async () => { await openMore(); await press(row()); };
const FIRST = "Follow-up from Sync 22 Dec\n\nWhat we decided\n- Open in March\n\nWho does what\nMaya:\n- Send the list\n\nStill open\n- Who brings chairs?";

beforeEach(() => { vi.clearAllMocks(); mocks.api.create.mockImplementation(async (text: string) => ({ id: "n_2", note: { id: "n_2", text, title: "x", pinned: false, createdAt: 9, updatedAt: 9 } })); });
afterEach(() => { render(null, host); });

describe("the switch", () => {
  it("off: nothing new in More; on and off again while open, the row comes and goes", async () => {
    await start(false);
    await openMore(); expect(row()).toBeUndefined(); await openMore();
    await flip(true);
    await openMore(); expect(row()).toBeTruthy(); await openMore();
    await flip(false);
    await openMore(); expect(row()).toBeUndefined();
  });
  it("turned off while the sheet is up: the words written in it stay until it is closed", async () => {
    await start(); await open(); await type("My words");
    await flip(false);
    expect(message().value).toBe("My words");
    await press(button("Close"));
    expect(sheet()).toBeNull();
  });
});

describe("the message", () => {
  it("is made from the note, follows the ticks and the format, and keeps what was typed", async () => {
    await start(); await open();
    expect(message().value).toBe(FIRST);
    expect(button("Undo my changes")).toBeUndefined();
    await press(box("Who brings chairs?"));
    expect(message().value).not.toContain("Still open");
    await type(`Hi both\n${message().value}`);
    await press(button("Markdown"));
    expect(message().value).toContain("Hi both\nFollow-up from Sync 22 Dec\n\n## What we decided");
    await press(button("Close"));
    await open();
    expect(message().value).toContain("Hi both");
    await press(button("Undo my changes"));
    expect(message().value.startsWith("Follow-up from Sync 22 Dec\n\n## What we decided")).toBe(true);
    expect(message().value).not.toContain("Still open");
    expect(mocks.api.update).not.toHaveBeenCalled();
    expect(mocks.api.create).not.toHaveBeenCalled();
  });
  it("Copy copies it as it reads, and says when it could not", async () => {
    await start(); await open(); await type("As I wrote it");
    await press(button("Copy"));
    expect(writeText).toHaveBeenCalledWith("As I wrote it");
    expect(sheet()?.querySelector('[role="status"]')?.textContent).toMatch(/^Copied/);
    writeText.mockRejectedValueOnce(new Error("no"));
    await press(button("Copy"));
    expect(sheet()?.querySelector('[role="status"]')?.textContent).toMatch(/^Could not copy/);
  });
  it("Save as a note makes a new note through the editor; the old one is not written", async () => {
    await start(); await open();
    await press(button("Save as a note")); await wait();
    expect(sheet()).toBeNull();
    const ta = host.querySelector<HTMLTextAreaElement>("textarea.body");
    expect(ta?.value).toBe(FIRST);
    await act(async () => { ta?.dispatchEvent(new Event("blur")); ta?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); await new Promise((r) => setTimeout(r, 1200)); });
    expect(mocks.api.create.mock.calls[0]?.[0]).toBe(FIRST);
    expect(mocks.api.update).not.toHaveBeenCalled();
  });
  it("a save that fails keeps the sheet and its words, and says why", async () => {
    await start();
    const ta = host.querySelector<HTMLTextAreaElement>("textarea.body");
    mocks.api.update.mockRejectedValue(new Error("disk full"));
    await act(async () => { if (ta) { ta.value = `${NOTE}\nmore`; ta.dispatchEvent(new Event("input", { bubbles: true })); } });
    await open(); await type("Kept");
    await press(button("Save as a note")); await wait();
    expect(message().value).toBe("Kept");
    expect(sheet()?.querySelector('[role="status"]')?.textContent).toMatch(/could not be saved first/);
    expect(mocks.api.create).not.toHaveBeenCalled();
  });
  it("a note with nothing to gather says so and shows how to mark lines", async () => {
    await start(true, "# Weather\n\nSunny."); await open();
    expect(sheet()?.textContent).toContain("no decisions, open to-dos or questions yet");
    expect(sheet()?.querySelector("pre")?.textContent).toContain("Decision: ");
    expect(sheet()?.querySelector("textarea")).toBeNull();
  });
});
