// @vitest-environment happy-dom
// Reading back in the chat while a change is made: the chat stays where the person is reading, and says when there is more below.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Turn } from "../src/core/types";
import { Thread, type ThreadProps } from "../src/ui/Thread";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const turn = (i: number): Turn => ({ id: `t${i}`, at: 0, ask: `Ask ${i}`, say: "Done.", sha: `s${i}`, parent: `s${i - 1}`, status: "done", fixes: 0 } as unknown as Turn);
const show = (over: Partial<ThreadProps>) => act(async () => { render(h(Thread, { turns: [turn(1), turn(2)], head: 1, onSend: vi.fn(), onStop: vi.fn(), ...over }), root); });
const log = () => { const l = root.querySelector<HTMLElement>(".bd-thread-log"); if (!l) throw new Error("No chat"); return l; };
const newest = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Go to the newest message");
/** The page has no layout here: the chat is 1000 tall in a 300 window. */
const sized = () => { Object.defineProperty(log(), "scrollHeight", { value: 1000, configurable: true }); Object.defineProperty(log(), "clientHeight", { value: 300, configurable: true }); };
const scrollTo = (top: number) => act(async () => { log().scrollTop = top; log().dispatchEvent(new Event("scroll")); });

describe("the chat's place", () => {
  it("follows the newest line while the person is at the end", async () => {
    await show({ running: { ask: "Ask 3", progress: "Reading your app" } });
    sized();
    await scrollTo(690);
    await show({ running: { ask: "Ask 3", progress: "Writing" } });
    expect(log().scrollTop).toBe(1000);
    expect(newest()).toBeUndefined();
  });

  it("stays put while they read further up, through the progress and the end of the change, and offers the way down", async () => {
    await show({ running: { ask: "Ask 3", progress: "Reading your app" } });
    sized();
    await scrollTo(120);
    expect(newest()).toBeUndefined();
    await show({ running: { ask: "Ask 3", progress: "Writing" } });
    expect(log().scrollTop).toBe(120);
    await show({ turns: [turn(1), turn(2), turn(3)], head: 2 });
    expect(log().scrollTop).toBe(120);
    await act(async () => { newest()?.click(); });
    expect(log().scrollTop).toBe(1000);
    expect(newest()).toBeUndefined();
    expect(document.activeElement).toBe(root.querySelector("textarea"));
  });

  it("goes to what the person just sent, and to a question only they can answer", async () => {
    await show({});
    sized();
    await scrollTo(120);
    await show({ running: { ask: "Ask 3" } });
    expect(log().scrollTop).toBe(1000);
    await scrollTo(120);
    await show({ running: { ask: "Ask 3", approval: ["storage.kv"] } });
    expect(log().scrollTop).toBe(1000);
  });

  it("scrolling back to the end takes the offer away", async () => {
    await show({ running: { ask: "Ask 3", progress: "Reading your app" } });
    sized();
    await scrollTo(120);
    await show({ running: { ask: "Ask 3", progress: "Writing" } });
    expect(newest()).toBeTruthy();
    await scrollTo(700);
    expect(newest()).toBeUndefined();
  });

  it("goes to the end when the chat opens beside the app or folds under it, with no way down left over from before", async () => {
    await show({ running: { ask: "Ask 3", progress: "Reading your app" } });
    sized();
    await scrollTo(120);
    await show({ running: { ask: "Ask 3", progress: "Reading your app" }, docked: true });
    expect(log().scrollTop).toBe(1000);
    await show({ turns: [turn(1), turn(2), turn(3)], head: 2, docked: true });
    expect(newest()).toBeUndefined();
    await scrollTo(120);
    await show({ turns: [turn(1), turn(2), turn(3)], head: 2 });
    expect(log().scrollTop).toBe(1000);
  });
});
