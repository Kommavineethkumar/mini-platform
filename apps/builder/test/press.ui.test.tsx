// @vitest-environment happy-dom
// Steps made for each build (Labs, `labsPlanSteps`): the press on the stage and over a live app, and the lab in the working
// screen, where the model's own steps print out while it writes and nothing of them reaches the app.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { briefSystemPrompt, type PromptMessage } from "../src/core/app/prompt";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { NO_STEPS, readSteps } from "../src/core/planSteps";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { BuildStage, StageBusy } from "../src/ui/BuildProgress";
import { asksForDrawing } from "./drawings";

const PLAN = '@@STEPS {"name":"Grocery list","for":"Plan the week","icon":"list","steps":["Lay out the list","Add and tick items"]}';

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const rows = () => [...root.querySelectorAll<HTMLLIElement>(".bd-press-row")];
const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";

describe("the press", () => {
  it("is not shown without the lab: the stage and the busy line are as they were", async () => {
    await act(async () => { render(h("div", null, h(BuildStage, { step: "writing" }), h(StageBusy, { step: "checking" })), root); });
    expect(root.querySelector(".bd-press")).toBeNull();
    expect(words(root.querySelector(".bd-build-card"))).toContain("Making your app");
    expect(root.querySelector(".bd-stage-busy")?.textContent).toContain("Trying out the change. The app below is the last version");
  });

  it("falls back to the three steps until the model gives a plan", async () => {
    await act(async () => { render(h(BuildStage, { step: "reading", press: NO_STEPS }), root); });
    expect(rows().map((r) => r.dataset.state)).toEqual(["now", "todo", "todo"]);
    expect(rows()[0].getAttribute("aria-current")).toBe("step");
    expect(words(rows()[0])).toBe("Read your request, in progress");
    expect(words(root.querySelector(".bd-press-name"))).toBe("Making your app");
    expect(words(root.querySelector('[role="status"]'))).toBe("Making your app. Step 1 of 3: Read your request.");
  });

  it("prints the model's steps, its name, and Mini's own last step", async () => {
    const read = readSteps(`${PLAN}\n@@STEP 1\n<p>a</p>\n@@STEP 2\n${"x".repeat(1300)}\n`);
    await act(async () => { render(h(BuildStage, { step: "writing", press: read }), root); });
    expect(words(root.querySelector(".bd-press-name"))).toBe("Grocery list");
    expect(words(root.querySelector(".bd-press-for"))).toBe("Plan the week");
    expect(words(root.querySelector(".bd-press-count"))).toBe("2 of 3");
    expect(rows().map((r) => [r.dataset.state, r.hasAttribute("data-mine")])).toEqual([["done", false], ["now", false], ["todo", true]]);
    expect(words(rows()[0])).toBe("Lay out the list, done");
    expect(words(rows()[2])).toBe("Try it out, not started");
    expect(words(root.querySelector(".bd-press-sheet .bd-press-label"))).toBe("Add and tick items");
    // 1301 characters since the marker: three printed lines.
    expect(root.querySelectorAll(".bd-press-line[data-on]")).toHaveLength(3);
    expect(words(root.querySelector('[role="status"]'))).toBe("Making Grocery list. Step 2 of 3: Add and tick items.");
  });

  it("shows the steps written together before the first marker, and the engine's detail while fixing", async () => {
    await act(async () => { render(h(BuildStage, { step: "writing", press: readSteps(`${PLAN}\n<html>\n`) }), root); });
    expect(rows().map((r) => r.dataset.state)).toEqual(["together", "together", "todo"]);
    expect(root.querySelector('[aria-current="step"]')).toBeNull();
    expect(words(rows()[0])).toBe("Lay out the list, being written with the others");
    await act(async () => { render(h(BuildStage, { step: "fixing", detail: "Fixing a problem: the button does nothing", press: readSteps(`${PLAN}\n`) }), root); });
    expect(words(rows()[2])).toContain("Try it out, in progress");
    expect(words(rows()[2].querySelector(".bd-press-detail"))).toBe("Fixing a problem: the button does nothing");
  });

  it("over a live app, says the change's step in one pill", async () => {
    const read = readSteps('@@STEPS {"steps":["Add a total row","Sort by date","Tidy the list"]}\n@@STEP 2\n');
    await act(async () => { render(h(StageBusy, { step: "writing", press: read }), root); });
    const pill = root.querySelector('[role="status"]');
    expect(words(pill?.querySelector(".bd-press-pill-words"))).toBe("Step 2 of 4: Sort by date");
    expect(words(pill)).toContain("The app below is the last version until the change is ready.");
    expect([...root.querySelectorAll<HTMLElement>(".bd-press-tick")].map((t) => t.dataset.state)).toEqual(["done", "now", "todo", "todo"]);
    await act(async () => { render(h(StageBusy, { step: "writing", press: NO_STEPS }), root); });
    expect(words(root.querySelector(".bd-press-pill-words"))).toBe("Writing the change");
    expect(root.querySelector(".bd-press-ticks")).toBeNull();
  });
});

describe("the lab in the working screen", () => {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Grocery list</title></head>
<body>
<main><h1>Groceries</h1><button id="add">Add</button></main>
<!-- @@STEP 2 -->
<script>
document.getElementById("add").addEventListener("click", () => localStorage.setItem("app:n", "1"));
</script>
</body>
</html>`;
  const head = `${PLAN}\n@@SAY Made a list.\n@@APP\n{"name":"Grocery list","description":"Plan the week.","icon":"list","permissions":[]}\n@@END\n@@STEP 1\n`;

  /** Streams the head of the reply, then waits for `go` before the rest. */
  function heldModel(on: { go?: () => void; asked: string[] }): HostModel {
    return {
      complete: async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
        if (asksForDrawing(messages)) { yield { type: "done" }; return; }
        if (messages[0]?.content === briefSystemPrompt()) { yield { type: "done" }; return; }
        on.asked.push(messages.at(-1)?.content ?? "");
        yield { type: "text", text: head };
        await new Promise<void>((resolve) => { on.go = resolve; });
        yield { type: "text", text: html };
        yield { type: "done" };
      },
      catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
    };
  }
  const smokePassed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
  const host = (model: HostModel, on: boolean): Host => ({
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    smoke: async () => smokePassed(), model, settings: () => ({ labsPlanSteps: on }),
  });
  const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  async function until(check: () => boolean, what: string) {
    for (let i = 0; i < 50; i++) {
      if (check()) return;
      await wait(20);
    }
    throw new Error(`Timed out waiting for ${what}`);
  }
  async function ask(text: string) {
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]');
    if (!box) throw new Error("No describe box");
    await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Make it")?.click(); });
  }
  const srcdoc = () => root.querySelector<HTMLIFrameElement>('iframe[title="Your app"]')?.getAttribute("srcdoc") ?? "";

  it("prints the planned steps while the app is written, and the app has none of the step lines", async () => {
    const on: { go?: () => void; asked: string[] } = { asked: [] };
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(heldModel(on), true) }), root); });
    await ask("A grocery list");
    await until(() => root.querySelector(".bd-press-name")?.textContent === "Grocery list", "the planned name on the press");
    expect(on.asked[0]).toContain("@@STEPS");
    expect(rows().map((r) => r.dataset.state)).toEqual(["now", "todo", "todo"]);
    expect(root.querySelector(".bd-work-name")?.textContent).toBe("Grocery list");
    expect(root.querySelector(".bd-turn-progress")?.textContent).toBe("Step 1 of 3: Lay out the list");
    await act(async () => { on.go?.(); });
    await until(() => srcdoc().includes("<h1>Groceries</h1>"), "the app on the stage");
    expect(srcdoc()).not.toContain("@@STEP");
    expect(root.querySelector(".bd-press")).toBeNull();
  });

  it("asks for nothing new with the lab off", async () => {
    const on: { go?: () => void; asked: string[] } = { asked: [] };
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(heldModel(on), false) }), root); });
    await ask("A grocery list");
    await until(() => on.go !== undefined, "the reply to start");
    expect(on.asked[0]).not.toContain("@@STEPS");
    expect(root.querySelector(".bd-press")).toBeNull();
    expect(root.querySelector(".bd-build-card")).toBeTruthy();
    await act(async () => { on.go?.(); });
    await until(() => srcdoc().includes("<h1>Groceries</h1>"), "the app on the stage");
  });
});

describe("press.css", () => {
  const css = readFileSync(resolve(__dirname, "../src/press.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("moves only transform and opacity, on kit tokens", () => {
    for (const [, body] of css.matchAll(/@keyframes [\w-]+ \{(.*)\}\n/g)) {
      for (const [, prop] of body.matchAll(/([a-z-]+)\s*:/g)) expect(["opacity", "transform"]).toContain(prop);
    }
    for (const [, value] of css.matchAll(/(?:transition|animation)\s*:\s*([^;]+);/g)) expect(value, value).not.toMatch(/\d(ms|s)\b/);
  });
  it("stops travel and loops under reduced motion, either way it is asked for, and in a hidden frame", () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\] :is\(\.bd-press-sheet, [^)]*\) \{ animation-name: mini-fade; \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) :is\(\.bd-press-sheet/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.bd-press-glyph-sheet \{ animation: none; \}/);
    expect(css).toMatch(/:root\[data-frame-hidden\] \.bd-press-glyph-sheet \{ animation: none; \}/);
  });
});
