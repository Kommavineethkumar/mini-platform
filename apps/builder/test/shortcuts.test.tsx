// @vitest-environment happy-dom
// Working screen shortcuts (build plan §2 Shortcuts, phase U5): ⌘S saves, ⌘Z undoes a turn, ⇧⌘Z redoes, ⌘Enter sends from the
// composer. None of them fire from a text field or the code editor, and undo puts the previous app back on the stage.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { ownedByField, shortcutOf } from "../src/ui/useShortcuts";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = (label: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>${label}</h1></main></body></html>`;

/** A draft with an html app and two turns, at the second. */
async function appDraft(): Promise<Draft> {
  let app = await commit(undefined, { html: page("One"), header, ask: "A tally", status: "done", reply: "@@SAY first reply", at: 1 });
  app = await commit(app, { html: page("Two"), ask: "Call it two", status: "done", reply: "@@SAY second reply", at: 2 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"] };
}

const smokePassed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
/** A model that writes a "Three" app for any ask. */
const model: HostModel = {
  complete: async function* () {
    yield { type: "text" as const, text: `@@SAY Done.\n@@APP\n{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}\n@@END\n${page("Three")}` };
    yield { type: "done" as const };
  },
  catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
};

let root: HTMLElement;
let store: Store;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); store = new Store(null); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await settle();
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const srcdoc = () => root.querySelector('iframe[title="Your app"]')?.getAttribute("srcdoc") ?? "";
const button = (label: string) =>
  [...root.querySelectorAll<HTMLButtonElement>(".bd-work-head button")].find((b) => b.getAttribute("aria-label") === label);
const composer = () => root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea");

/** Presses a key with ⌘ (plus `extra`) on `target`, bubbling up to the window as a real key press does. */
const press = (key: string, target: EventTarget = document.body, extra: KeyboardEventInit = {}) =>
  act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true, ...extra })); });

async function mount() {
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke: async () => smokePassed(),
  };
  await act(async () => { render(h(App, { initial: await appDraft(), host }), root); });
  await until(() => srcdoc().includes("<h1>Two</h1>"), "the app on the stage");
}

describe("shortcutOf", () => {
  const key = (k: string, init: KeyboardEventInit = {}) => shortcutOf(new KeyboardEvent("keydown", { key: k, ...init }));
  it("reads ⌘S, ⌘Z and ⇧⌘Z, with Ctrl as well as ⌘", () => {
    expect(key("s", { metaKey: true })).toBe("save");
    expect(key("z", { metaKey: true })).toBe("undo");
    expect(key("Z", { metaKey: true, shiftKey: true })).toBe("redo");
    expect(key("z", { ctrlKey: true })).toBe("undo");
  });
  it("ignores plain keys, Alt combinations and ⇧⌘S", () => {
    expect(key("z")).toBeNull();
    expect(key("z", { metaKey: true, altKey: true })).toBeNull();
    expect(key("S", { metaKey: true, shiftKey: true })).toBeNull();
    expect(key("Enter", { metaKey: true })).toBeNull();
  });
});

describe("ownedByField", () => {
  it("is true in inputs, textareas, editable text and anywhere in the code editor", () => {
    const editor = document.createElement("div");
    editor.className = "editor";
    editor.innerHTML = '<button type="button">Reset</button>';
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    document.body.append(editor, editable);
    expect(ownedByField(document.createElement("input"))).toBe(true);
    expect(ownedByField(document.createElement("textarea"))).toBe(true);
    expect(ownedByField(editor.querySelector("button"))).toBe(true);
    expect(ownedByField(editable)).toBe(true);
    expect(ownedByField(document.createElement("button"))).toBe(false);
    expect(ownedByField(document.body)).toBe(false);
    editor.remove();
    editable.remove();
  });
});

describe("Working screen shortcuts", () => {
  it("⌘Z puts the previous app back on the stage, and ⇧⌘Z brings the newer one back", async () => {
    await mount();
    await press("z");
    await until(() => srcdoc().includes("<h1>One</h1>"), "the undone app");
    expect(button("Undo")?.disabled).toBe(true);
    // At the start of the history ⌘Z does nothing more.
    await press("z");
    await settle();
    expect(srcdoc()).toContain("<h1>One</h1>");
    await press("Z", document.body, { shiftKey: true });
    await until(() => srcdoc().includes("<h1>Two</h1>"), "the redone app");
    expect(button("Redo")?.disabled).toBe(true);
  });

  it("⌘S saves the draft", async () => {
    await mount();
    const save = vi.spyOn(store, "save");
    await press("s");
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].name).toBe("Tally");
  });

  it("leaves ⌘Z and ⌘S to a textarea that has the focus", async () => {
    await mount();
    const save = vi.spyOn(store, "save");
    const area = composer();
    expect(area).toBeTruthy();
    if (!area) return;
    await press("z", area);
    await press("s", area);
    await settle();
    expect(srcdoc()).toContain("<h1>Two</h1>");
    expect(save).not.toHaveBeenCalled();
  });

  it("⌘Enter sends from the composer, once, and does nothing elsewhere", async () => {
    await mount();
    await press("Enter");
    await settle();
    expect(root.querySelectorAll(".bd-turn")).toHaveLength(2);
    const area = composer();
    if (!area) throw new Error("no composer");
    await act(async () => { area.value = "Call it three"; area.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Enter", area);
    await until(() => srcdoc().includes("<h1>Three</h1>"), "the new app");
    expect([...root.querySelectorAll(".bd-turn-ask")].map((p) => p.textContent)).toEqual(["A tally", "Call it two", "Call it three"]);
  });
});
