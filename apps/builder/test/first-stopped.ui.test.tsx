// @vitest-environment happy-dom
// The first version stopped or failed: the stage says which, once, and the person's words are kept.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { Thread } from "../src/ui/Thread";

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (words: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === words || b.getAttribute("aria-label") === words);

it("stopping the first version says so on the stage, and the words are in the box again", async () => {
  // biome-ignore lint/correctness/useYield: a model that never answers
  const complete = async function* (_m: unknown, o: { signal: AbortSignal }): AsyncIterable<ModelChunk> { await new Promise<void>((_r, no) => o.signal.addEventListener("abort", () => no(new Error("aborted")))); };
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
  };
  await act(async () => { render(h(App, { initial: draftOf("focus"), host }), root); });
  await settle();
  const box = root.querySelector<HTMLTextAreaElement>("textarea");
  if (!box) throw new Error("no box");
  await act(async () => { box.value = "Lend out bikes"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Make it")?.click(); });
  await vi.waitFor(async () => { await settle(); expect(button("Stop")).toBeTruthy(); });
  await settle();
  await act(async () => { button("Stop")?.click(); });
  await settle();
  expect(root.querySelector(".bd-build")?.textContent).toContain("You stopped before there was an app");
  expect(root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea")?.value).toBe("Lend out bikes");
});

it("a first version that failed is told on the stage; the docked box keeps only the words", async () => {
  const show = (docked: boolean) => act(async () => {
    render(h(Thread, { turns: [], head: -1, docked, unsent: { ask: "Lend out bikes", message: "Busy." }, onSend: () => {}, onStop: () => {}, onFix: () => {}, onAllow: () => {}, onNotNow: () => {} } as never), root);
  });
  await show(true);
  expect(root.querySelector(".bd-turn-unsent")?.textContent).toBe("Lend out bikes");
  await show(false);
  expect(root.querySelector(".bd-turn-unsent")?.textContent).toContain("This didn't work, so there is no app yet.");
});
