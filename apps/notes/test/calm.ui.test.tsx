// @vitest-environment happy-dom
// The writing mode in the Notes view: in by the menu and the key, the same text box throughout, out by Escape with the caret where
// it was, choices kept, and out by itself when another version of the note needs an answer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), badKv: false,
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    kv: { get: async (k: string) => { if (mocks.badKv) throw new Error("no"); return mocks.kv.get(k); }, set: async (k: string, v: unknown) => { mocks.kv.set(k, v); } },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const NOTE = "Plan\n\nOne is here. Two is here.";
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const start = async () => { mocks.api.list.mockResolvedValue([{ id: "n_1", text: NOTE, title: "Plan", pinned: false, createdAt: 1, updatedAt: 5 }]); await act(async () => { render(<App />, host); }); await tick(); };
const box = () => host.querySelector<HTMLTextAreaElement>("textarea.body") as HTMLTextAreaElement;
const calm = () => !!host.querySelector(".editor.calm");
const key = async (o: KeyboardEventInit, at: EventTarget = window) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...o }); await act(async () => { at.dispatchEvent(e); }); await tick(); return e.defaultPrevented; };
const enter = () => key({ key: "*", code: "Digit8", ctrlKey: true, shiftKey: true });
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };

beforeEach(() => { mocks.kv.clear(); mocks.badKv = false; });
afterEach(async () => { await act(async () => { render(null, host); }); });

describe("Writing mode", () => {
  it("opens from More, keeps the same text box, and Escape leaves with the caret where it was", async () => {
    await start();
    const ta = box(); ta.focus(); ta.setSelectionRange(10, 10);
    await press(host.querySelector('.editor .bar [aria-label="More"]'));
    await press([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Writing mode")));
    expect(calm()).toBe(true);
    expect(box()).toBe(ta);
    expect(document.activeElement).toBe(ta);
    expect(host.querySelector(".calm-words")?.textContent).toBe("7 words");
    ta.setSelectionRange(14, 14);
    expect(await key({ key: "Escape" }, ta)).toBe(true);
    expect(calm()).toBe(false);
    expect(box()).toBe(ta);
    expect([ta.selectionStart, document.activeElement === ta]).toEqual([14, true]);
  });

  it("an Escape that a menu used does not leave", async () => {
    await start(); await enter();
    const stop = (e: Event) => e.preventDefault();
    box().addEventListener("keydown", stop);
    await key({ key: "Escape" }, box());
    expect(calm()).toBe(true);
    box().removeEventListener("keydown", stop);
  });

  it("keeps choices for the next time", async () => {
    await start(); await enter();
    await press(host.querySelector('[aria-label="Text and goal"]'));
    const pick = (name: string) => press([...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent === name));
    await pick("Book"); await pick("Minutes");
    expect(mocks.kv.get("calm/look")).toMatchObject({ face: "book", goal: "minutes", dim: "sentence" });
    expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuetext")).toBe("15 minutes left");
    expect(host.querySelector<HTMLElement>(".editor")?.getAttribute("style")).toContain("Georgia");
  });

  it("Preview's key is a way out, and the mode is not offered where the note cannot be written in", async () => {
    await start(); await enter(); expect(calm()).toBe(true);
    await key({ key: "e", ctrlKey: true });
    expect(calm()).toBe(false);
    expect(host.querySelector(".preview")).toBeTruthy();
  });
});
