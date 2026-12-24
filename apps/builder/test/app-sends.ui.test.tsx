// @vitest-environment happy-dom
// Apps that add to your other apps (Labs): the model hears about `mini.send` from Builder's own chat only with the switch on.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import { SENDS_TEXT } from "../src/core/app/sends";
import { draftOf } from "../src/core/blueprints";
import { type KvLike, Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>One</h1><button>Add</button></main></body></html>`;
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); document.getElementById("mini-overlay-root")?.remove(); });

it.each([[true, true], [false, false], [undefined, false]])("labsSends %s: told is %s", async (on, told) => {
  const app = await commit(undefined, { html: page, header, ask: "A tally", status: "done", at: 1 });
  const complete = vi.fn(async function* (_messages: { role: string; content: string }[]) { yield { type: "done" as const }; });
  const kept = new Map<string, unknown>();
  const kv: KvLike = { get: async (k) => kept.get(k), set: async (k, v) => { kept.set(k, v); } };
  const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
  const host: Host = {
    store: new Store(kv), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model,
    smoke: async () => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} }), settings: () => ({ labsSends: on }),
  };
  await act(async () => { render(h(App, { initial: { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"] }, host }), root); });
  await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
  const box = root.querySelector("textarea") as HTMLTextAreaElement;
  await act(async () => { box.value = "Add a button that adds it to my tasks"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === "Send")?.click(); });
  await vi.waitFor(() => expect(complete).toHaveBeenCalled());
  expect(complete.mock.calls[0]?.[0].at(-1)?.content.includes(SENDS_TEXT)).toBe(told);
});
