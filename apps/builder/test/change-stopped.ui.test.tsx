// @vitest-environment happy-dom
// Stopping a change to an app says so in one line, gives the words back, and leaves the app as it was.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const LINE = "You stopped this change. Your app is as it was";
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); vi.unstubAllGlobals(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const button = (words: string) => {
  const b = [...root.querySelectorAll<HTMLElement>("button")].find((x) => x.getAttribute("aria-label") === words || x.textContent?.trim() === words);
  if (!b) throw new Error(`No ${words}`);
  return b;
};
const box = () => {
  const b = root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea");
  if (!b) throw new Error("no box");
  return b;
};
const ask = async (words: string) => {
  await act(async () => { box().value = words; box().dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Send").click(); });
  await vi.waitFor(async () => { await settle(); button("Stop"); });
};
const open = async (): Promise<Draft> => {
  const html = "<!doctype html><html lang=\"en\"><head><title>Tally</title></head><body><h1>Tally</h1></body></html>";
  const app = await commit(undefined, { html, header: { name: "Tally", description: "", icon: "box", permissions: [] }, ask: "Count things", status: "done" });
  const d = withApp({ ...draftOf("focus"), projectId: "p1", name: "Tally" }, app);
  const complete = async function* (_m: unknown, o: { signal: AbortSignal }): AsyncIterable<ModelChunk> { await new Promise<void>((_r, no) => o.signal.addEventListener("abort", () => no(new Error("aborted")))); };
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
  };
  await act(async () => { render(h(App, { initial: d, host }), root); });
  await settle();
  return d;
};

it("says that the change was stopped, once, until the next thing is asked", async () => {
  await open();
  expect(root.textContent).not.toContain(LINE);
  await ask("Add a chart");
  expect(root.textContent).not.toContain(LINE);
  await act(async () => { button("Stop").click(); });
  await settle();
  const said = [...root.querySelectorAll("[role=status]")].filter((s) => s.textContent?.includes(LINE));
  expect(said).toHaveLength(1);
  expect(box().value).toBe("Add a chart");
  expect(root.textContent).not.toContain("didn't go through");
  await act(async () => { button("Send").click(); });
  await settle();
  expect(root.textContent).not.toContain(LINE);
});
