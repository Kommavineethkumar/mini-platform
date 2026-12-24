// @vitest-environment happy-dom
// The chat column keeps the width the person gave it: after Builder is closed and opened again, from the first frame, and never
// so wide that the app beside it has no room.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { STAGE_MIN, THREAD_WIDTH, chatRoom, fitChatWidth, readChatWidth } from "../src/core/chatWidth";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const header: AppHeader = { name: "Tally", description: "", icon: "check", permissions: [] };
const page = '<!doctype html><html lang="en"><head><title>Tally</title></head><body><h1>Tally</h1></body></html>';
const appDraft = async (): Promise<Draft> =>
  ({ ...withApp(draftOf("focus"), await commit(undefined, { html: page, header, ask: "A tally", status: "done", at: 1 })), name: "Tally" });

let root: HTMLElement;
const wide = window.innerWidth;
const resize = (w: number) => act(async () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
});
beforeEach(async () => { root = document.createElement("div"); document.body.appendChild(root); await resize(1200); });
afterEach(async () => { act(() => render(null, root)); root.remove(); await resize(wide); });

const width = () => root.querySelector<HTMLElement>(".bd-working")?.style.getPropertyValue("--bd-thread-w");
const split = () => {
  const el = root.querySelector<HTMLElement>('[role="separator"]');
  if (!el) throw new Error("No divider");
  return el;
};
const key = (k: string) => act(async () => { split().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const pointer = (type: string, clientX: number, button = 0) =>
  act(async () => { split().dispatchEvent(new PointerEvent(type, { clientX, button, pointerId: 1, bubbles: true })); });
const drag = async (by: number) => { await pointer("pointerdown", 400); await pointer("pointermove", 400 + by); await pointer("pointerup", 400 + by); };

/** Builder opened on an app, with what storage held then. `mem` is what it writes to. */
async function open(mem: { width: unknown; writes: number }) {
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
    chatWidth: { kept: mem.width, set: async (w) => { mem.width = w; mem.writes += 1; } },
  };
  const initial = await appDraft();
  act(() => { render(null, root); render(h(App, { initial, host }), root); });
}

describe("the chat's width", () => {
  it("is the one it was dragged to, from the first frame after Builder is opened again", async () => {
    const mem = { width: undefined as unknown, writes: 0 };
    await open(mem);
    expect(width()).toBe(`${THREAD_WIDTH.start}px`);
    await drag(60);
    expect(width()).toBe("420px");
    // One write when the pointer is let go, not one for each step of the drag.
    expect(mem).toEqual({ width: 420, writes: 1 });
    await open(mem);
    expect(width()).toBe("420px");
  });

  it("goes back to the usual one on a double-click or Enter, and stays so", async () => {
    const mem = { width: 440 as unknown, writes: 0 };
    await open(mem);
    await act(async () => { split().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(width()).toBe(`${THREAD_WIDTH.start}px`);
    expect(mem.width).toBeNull();
    await key("End");
    expect(mem.width).toBe(THREAD_WIDTH.max);
    await key("Enter");
    expect(mem.width).toBeNull();
    await open(mem);
    expect(width()).toBe(`${THREAD_WIDTH.start}px`);
  });

  it("a press with no drag, or with another button, changes and keeps nothing", async () => {
    const mem = { width: 440 as unknown, writes: 0 };
    await open(mem);
    await drag(0);
    await pointer("pointerdown", 400, 2);
    await pointer("pointermove", 300, 2);
    expect(width()).toBe("440px");
    expect(mem.writes).toBe(0);
  });

  it("gives way in a small window, and comes back in a large one", async () => {
    const mem = { width: 480 as unknown, writes: 0 };
    await open(mem);
    await resize(740);
    expect(width()).toBe(`${740 - STAGE_MIN}px`);
    expect(split().getAttribute("aria-valuemax")).toBe(String(740 - STAGE_MIN));
    await resize(1200);
    expect(width()).toBe("480px");
    expect(mem.writes).toBe(0);
  });

  it("reads anything else in storage as none chosen, and holds an old width to the limits", () => {
    for (const raw of [undefined, null, "420", Number.NaN, Number.POSITIVE_INFINITY, {}]) expect(readChatWidth(raw)).toBeNull();
    expect(readChatWidth(9000)).toBe(THREAD_WIDTH.max);
    expect(readChatWidth(12)).toBe(THREAD_WIDTH.min);
    expect(chatRoom(200)).toBe(THREAD_WIDTH.min);
    expect(fitChatWidth(480, chatRoom(720))).toBe(400);
  });
});
