// @vitest-environment happy-dom
// A part of Builder that does not load (Mini was updated while Builder was open) ends the turn with the words kept, not a wait without end.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

vi.mock("../src/core/app/engine", () => { throw new Error("Failed to fetch dynamically imported module"); });

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

it("says so, lets go of the wait and offers the same words again", async () => {
  const html = "<!doctype html>\n<html><head><title>Bikes</title></head><body><h1>Bikes</h1></body></html>";
  const app = await commit(undefined, { html, header: { name: "Bikes", description: "", icon: "box", permissions: [] }, ask: "Lend out bikes", status: "done" });
  const host: Host = {
    store: new Store({ get: async () => null, set: async () => {} }), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete: (async function* () { yield { type: "done" }; }) as never, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
  };
  await act(async () => { render(h(App, { initial: withApp({ ...draftOf("focus"), projectId: "p1", name: "Bikes" }, app), host }), root); });
  await settle();
  const box = root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea") as HTMLTextAreaElement;
  await act(async () => { box.value = "Add a colour"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const buttons = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());
  await vi.waitFor(async () => { await settle(); expect(root.textContent).toContain("Nothing was changed"); });
  expect(root.textContent).toContain("Add a colour");
  expect(buttons()).toContain("Try again");
  expect(buttons()).not.toContain("Stop");
});
