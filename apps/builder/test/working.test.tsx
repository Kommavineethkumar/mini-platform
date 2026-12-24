// @vitest-environment happy-dom
// Working screen (build plan §2, phase U3): an ask from Start runs the engine with the person's model, the app shows on the
// stage, the stage switches between empty and sample data and between phone and wide, and the screen is one column when narrow.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { briefSystemPrompt, type PromptMessage } from "../src/core/app/prompt";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { THREAD_WIDTH } from "../src/core/chatWidth";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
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
  `@@SAY Made a tally.\n@@APP\n{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}\n@@END\n${page(label)}`;

/** A fake model: each call streams the next scripted reply. */
function fakeModel(replies: readonly string[]): HostModel & { calls: number } {
  const m = {
    calls: 0,
    complete: async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
      if (asksForDrawing(messages)) { yield { type: "done" }; return; }
      // The planning turn (plan first) gets no plan here, so the scripted replies are the app's own turns.
      if (messages[0]?.content === briefSystemPrompt()) { yield { type: "done" }; return; }
      const text = replies[m.calls++];
      if (text === undefined) throw new Error("No reply scripted");
      for (let i = 0; i < text.length; i += 200) yield { type: "text", text: text.slice(i, i + 200) };
      yield { type: "done" };
    },
    catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
  };
  return m;
}

const SAMPLE = { "app:items": '["Milk","Eggs"]' };
const smokePassed = (sample: Record<string, string> = SAMPLE): SmokeResult => ({
  run: { fixture: "Smoke run", passed: true, steps: [] },
  problems: [],
  sample,
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const host = (over: Partial<Host> = {}): Host => ({
  store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  smoke: async () => smokePassed(),
  ...over,
});
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Waits (in act) until `check` holds, failing plainly after a second. */
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await wait(20);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const frame = () => root.querySelector<HTMLIFrameElement>('iframe[title="Your app"]');
const srcdoc = () => frame()?.getAttribute("srcdoc") ?? "";
const tab = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === name);
const choice = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.trim() === name);
const button = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);

async function askFromStart(text: string) {
  const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]');
  if (!box) throw new Error("No describe box");
  await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Make it")?.click(); });
}

async function sendFromThread(text: string) {
  const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
  if (!box) throw new Error("No composer");
  await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Send")?.click(); });
}

describe("Working screen", () => {
  it("an ask from Start runs the engine with the model, and the app shows on the stage", async () => {
    const model = fakeModel([reply("Tally")]);
    const smoke = vi.fn(async (_html: string, _signal: AbortSignal) => smokePassed());
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model, smoke }) }), root); });
    await askFromStart("A tally counter");

    expect(root.querySelector(".bd-start")).toBeNull();
    expect(root.querySelector('[role="log"]')?.textContent).toContain("A tally counter");
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app in the preview");

    expect(model.calls).toBe(1);
    expect(smoke).toHaveBeenCalledTimes(1);
    expect(smoke.mock.calls[0][0]).toContain("<h1>Tally</h1>");
    expect(root.querySelector('[role="log"]')?.textContent).toContain("Made a tally.");
    expect(root.querySelector(".bd-work-name")?.textContent).toBe("Tally");
    expect(frame()?.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-modals allow-downloads");
    // The composer is back to Send once the turn is done, and the old studio is not shown.
    expect(button("Send")).toBeTruthy();
    expect(root.querySelector(".bd-side")).toBeNull();
  });

  it("a second ask edits the same app, and Undo goes back to the first", async () => {
    const model = fakeModel([reply("Tally"), reply("Score")]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await askFromStart("A tally counter");
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the first app");
    await sendFromThread("Call it Score");
    await until(() => srcdoc().includes("<h1>Score</h1>"), "the second app");
    expect(root.querySelectorAll(".bd-turn")).toHaveLength(2);
    await act(async () => { button("Undo")?.click(); });
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the undone app");
  });

  it("toggling to sample data rebuilds the app with the smoke run's records, and back to Empty without them", async () => {
    const model = fakeModel([reply("Tally")]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await askFromStart("A tally counter");
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app");
    const empty = srcdoc();
    expect(empty).not.toContain("Milk");

    await act(async () => { choice("With sample data")?.click(); });
    await until(() => srcdoc().includes("Milk"), "the sample records");
    expect(choice("With sample data")?.getAttribute("aria-checked")).toBe("true");

    await act(async () => { choice("Empty")?.click(); });
    await until(() => !srcdoc().includes("Milk"), "the empty app");
  });

  it("an app opened from storage runs a smoke run for its sample data only when asked", async () => {
    const model = fakeModel([reply("Tally")]);
    const made = vi.fn(async (_html: string, _signal: AbortSignal) => smokePassed());
    const first = host({ model, smoke: made });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: first }), root); });
    await askFromStart("A tally counter");
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app");
    await wait(500); // the draft is kept after a pause, as when typing
    const saved = (await first.store.projects()).find((p) => p.name === "Tally");
    if (!saved) throw new Error("The app was not kept");
    const draft: Draft = await first.store.project(saved.id);
    render(null, root);

    const smoke = vi.fn(async () => smokePassed({ "app:items": '["Bread"]' }));
    await act(async () => { render(h(App, { initial: draft, host: host({ model: fakeModel([]), smoke }) }), root); });
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the stored app");
    expect(smoke).not.toHaveBeenCalled();
    await act(async () => { choice("With sample data")?.click(); });
    await until(() => srcdoc().includes("Bread"), "the sample records");
    expect(smoke).toHaveBeenCalledTimes(1);
  });

  it("Phone narrows the app; Wide gives it the whole stage", async () => {
    const model = fakeModel([reply("Tally")]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
    await askFromStart("A tally counter");
    await until(() => frame() !== null, "the stage");
    const view = () => root.querySelector(".bd-stage-view");
    expect(view()?.classList.contains("phone")).toBe(false);
    await act(async () => { choice("Phone")?.click(); });
    expect(view()?.classList.contains("phone")).toBe(true);
    await act(async () => { choice("Wide")?.click(); });
    expect(view()?.classList.contains("phone")).toBe(false);
  });

  describe("width", () => {
    const wide = window.innerWidth;
    const resize = (w: number) => act(async () => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
      window.dispatchEvent(new Event("resize"));
    });
    afterEach(() => { Object.defineProperty(window, "innerWidth", { configurable: true, value: wide }); });

    it("the narrow class applies at 600 px, with no split to drag, and goes at 1024 px", async () => {
      await resize(1024);
      await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: fakeModel([reply("Tally")]) }) }), root); });
      await askFromStart("A tally counter");
      const screen = () => root.querySelector(".bd-working");
      expect(screen()?.classList.contains("bd-narrow")).toBe(false);
      expect(root.querySelector('[role="separator"]')).toBeTruthy();
      await resize(600);
      expect(screen()?.classList.contains("bd-narrow")).toBe(true);
      expect(root.querySelector('[role="separator"]')).toBeNull();
      await resize(1024);
      expect(screen()?.classList.contains("bd-narrow")).toBe(false);
    });

    it("a narrow window shows the app or the chat, turning to the chat when only the person can go on", async () => {
      await resize(600);
      let calls = 0;
      const model: HostModel = {
        complete: async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
          if (asksForDrawing(messages)) { yield { type: "done" }; return; }
          if (messages[0]?.content === briefSystemPrompt()) { yield { type: "done" }; return; }
          // The first version is written; the change after it comes back as something that is no app and no edit.
          yield { type: "text", text: ++calls === 1 ? reply("Tally") : "I am sorry, I cannot." };
          yield { type: "done" };
        },
        catalog: async () => ({ access: "ready" }),
      };
      await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model }) }), root); });
      await askFromStart("A tally counter");
      const side = () => root.querySelector(".bd-working")?.getAttribute("data-side");
      await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app");
      expect(side()).toBe("app");
      await act(async () => { tab("Chat")?.click(); });
      expect(side()).toBe("chat");
      // The app stays loaded behind the chat, so it keeps what was typed into it.
      expect(srcdoc()).toContain("<h1>Tally</h1>");
      await sendFromThread("Call it Score");
      await until(() => root.textContent?.includes("That change didn't go through.") ?? false, "the failed change");
      expect(side()).toBe("chat");
    });

    it("the chat column is resized with the arrow keys, within 300–480 px", async () => {
      await resize(1024);
      await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: fakeModel([reply("Tally")]) }) }), root); });
      await askFromStart("A tally counter");
      const split = () => root.querySelector<HTMLElement>('[role="separator"]');
      const width = () => root.querySelector<HTMLElement>(".bd-working")?.style.getPropertyValue("--bd-thread-w");
      expect(width()).toBe(`${THREAD_WIDTH.start}px`);
      for (let i = 0; i < 20; i++) await act(async () => { split()?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
      expect(width()).toBe(`${THREAD_WIDTH.max}px`);
      expect(split()?.getAttribute("aria-valuenow")).toBe(String(THREAD_WIDTH.max));
      for (let i = 0; i < 20; i++) await act(async () => { split()?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
      expect(width()).toBe(`${THREAD_WIDTH.min}px`);
    });
  });

  it("a model refusal shows the permissions banner and keeps the ask for Try again", async () => {
    const refused: HostModel = {
      complete: async function* (): AsyncIterable<ModelChunk> {
        yield { type: "error", error: { code: "capability_not_granted", message: "Builder may not use models." } };
      },
      catalog: async () => ({ access: "ready" }),
    };
    const openView = vi.fn();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: refused, openView }) }), root); });
    await askFromStart("A tally counter");
    await until(() => root.textContent?.includes("Builder isn't allowed to use a model yet.") ?? false, "the banner");
    await act(async () => { button("Open permissions")?.click(); });
    expect(openView).toHaveBeenCalledWith(expect.objectContaining({ app: "core", view: "library" }));
  });

  it("an ask that fails without a model error offers Try again, which sends it again", async () => {
    let calls = 0;
    const flaky: HostModel = {
      complete: async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
        if (asksForDrawing(messages)) { yield { type: "done" }; return; }
        // The planning turn (plan first) gets no plan here, so the first writing turn is the one that fails.
        if (messages[0]?.content === briefSystemPrompt()) { yield { type: "done" }; return; }
        calls++;
        if (calls === 1) {
          yield { type: "error", error: { code: "upstream_error", message: "The provider is down." } };
          return;
        }
        yield { type: "text", text: reply("Tally") };
        yield { type: "done" };
      },
      catalog: async () => ({ access: "ready" }),
    };
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: flaky }) }), root); });
    await askFromStart("A tally counter");
    await until(() => button("Try again") !== undefined, "Try again");
    // With no app yet, the stage says so and holds the one Try again; the banner is for a change to an app that exists.
    expect(root.textContent).toContain("Builder couldn't make your app");
    expect(root.textContent).toContain("The provider is down.");
    expect(root.textContent).not.toContain("That change didn't go through.");
    // What was asked is still in the chat, and one press puts it back in the box to say another way.
    expect(root.querySelector('[role="log"] .bd-turn-ask')?.textContent).toBe("A tally counter");
    await act(async () => { button("Change what I asked")?.click(); });
    expect(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]')?.value).toBe("A tally counter");
    await act(async () => { button("Try again")?.click(); });
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app");
    expect(button("Try again")).toBeUndefined();
  });

  it("a deep link opens the studio, not the working screen, for an html app", async () => {
    const model = fakeModel([reply("Tally")]);
    const first = host({ model });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: first }), root); });
    await askFromStart("A tally counter");
    await until(() => srcdoc().includes("<h1>Tally</h1>"), "the app");
    await wait(500); // the draft is kept after a pause, as when typing
    const saved = (await first.store.projects()).find((p) => p.name === "Tally");
    if (!saved) throw new Error("The app was not kept");
    const draft = await first.store.project(saved.id);
    render(null, root);
    await act(async () => { render(h(App, { initial: draft, host: host({ model }), forceOpen: "compose" }), root); });
    expect(draft.app).toBeTruthy();
    expect(root.querySelector(".bd-working")).toBeNull();
    expect(root.querySelector(".bd-side")).toBeTruthy();
  });
});
