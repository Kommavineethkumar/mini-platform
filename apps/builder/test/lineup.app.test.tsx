// @vitest-environment happy-dom
// Line up changes (Labs, `labsLineUp`) in the working screen: changes typed while one runs wait, start by themselves when it
// is kept, each as its own turn; a Stop holds the line until Go on.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { briefSystemPrompt, type PromptMessage } from "../src/core/app/prompt";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { asksForDrawing } from "./drawings";

const page = (label: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tally</title>
</head>
<body>
<main>
<h1>${label}</h1>
<button id="add">Add</button>
</main>
<script>
document.getElementById("add").addEventListener("click", () => localStorage.setItem("app:count", "1"));
</script>
</body>
</html>`;
const reply = (label: string) =>
  `@@SAY Made ${label}.\n@@APP\n{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}\n@@END\n${page(label)}`;

/** A model whose replies wait for `release()`, so changes can be lined up while one runs. */
function gatedModel(replies: readonly string[]) {
  let released = 0;
  const m: HostModel & { calls: number; release: () => void } = {
    calls: 0,
    release: () => { released += 1; },
    complete: async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
      if (asksForDrawing(messages)) { yield { type: "done" }; return; }
      // The planning turn (plan first) gets no plan here, so the scripted replies are the app's own turns.
      if (messages[0]?.content === briefSystemPrompt()) { yield { type: "done" }; return; }
      const n = m.calls++;
      const text = replies[n];
      if (text === undefined) throw new Error("No reply scripted");
      while (released <= n) await new Promise((r) => setTimeout(r, 5));
      yield { type: "text", text };
      yield { type: "done" };
    },
    catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
  };
  return m;
}

const smokePassed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const host = (over: Partial<Host> = {}): Host => ({
  store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  smoke: async () => smokePassed(), settings: () => ({ labsLineUp: true }),
  ...over,
});
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await wait(20);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const button = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const log = () => root.querySelector('[role="log"]')?.textContent ?? "";
const lined = () => [...root.querySelectorAll(".bd-line-said")].map((e) => e.textContent);

async function askFromStart(text: string) {
  const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]');
  if (!box) throw new Error("No describe box");
  await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Make it")?.click(); });
}
async function lineUp(text: string) {
  const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
  if (!box) throw new Error("No composer");
  await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Line up")?.click(); });
}

describe("Line up changes (working screen)", () => {
  it("runs lined-up changes one by one, each its own turn", async () => {
    const model = gatedModel([reply("One"), reply("Two"), reply("Three")]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await askFromStart("A tally counter");
    await until(() => Boolean(root.querySelector('textarea[aria-label="Ask for a change"]')), "the chat");
    await lineUp("Make it blue");
    await lineUp("Add a reset");
    expect(lined()).toEqual(["Make it blue", "Add a reset"]);

    model.release();
    await until(() => log().includes("Made One.") && model.calls === 2, "the second turn to start");
    expect(lined()).toEqual(["Add a reset"]);
    expect(root.querySelector(".bd-turn-lifted")).toBeTruthy();

    model.release();
    await until(() => log().includes("Made Two.") && model.calls === 3, "the third turn to start");
    expect(lined()).toEqual([]);
    model.release();
    await until(() => log().includes("Made Three."), "the third turn");
    expect(root.querySelectorAll(".bd-turn:not([aria-busy])").length).toBe(3);
  });

  it("a Stop holds the line until Go on", async () => {
    const model = gatedModel([reply("One"), reply("Two")]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await askFromStart("A tally counter");
    model.release();
    await until(() => log().includes("Made One."), "the first version");
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]') as HTMLTextAreaElement;
    await act(async () => { box.value = "Make it green"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("Send")?.click(); });
    await until(() => Boolean(button("Stop")), "the change to run");
    await lineUp("Add a reset");
    await act(async () => { button("Stop")?.click(); });
    await until(() => Boolean(root.querySelector(".bd-line-hold")), "the hold line");
    expect(root.querySelector(".bd-line-hold p")?.textContent).toBe("You stopped the change, so 1 change is waiting until you say.");
    expect(lined()).toEqual(["Add a reset"]);

    await act(async () => { button("Go on")?.click(); });
    await until(() => root.querySelector('.bd-turn[aria-busy="true"]')?.textContent?.includes("Add a reset") === true, "the lined-up change to start");
    expect(lined()).toEqual([]);
    expect(root.querySelector(".bd-line-hold")).toBeNull();
  });
});
