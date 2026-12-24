// @vitest-environment happy-dom
// The look of the launcher's rows and foot: one line with the name first, a plain word for the kind of thing at the end, and
// a foot that stays short.
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KIND_ORDER, KIND_TITLE, type PaletteItem } from "../../state/rank";
import { apps, contexts, layout, paletteOpen, paletteSeed, toasts } from "../../state/store";
import { labBar, labCopyCall, labReel } from "../../state/labSignals";
import { must } from "../../testSupport";
import { kindWord } from "./kind";

vi.mock("../../api/client", async (load) => {
  const m = await load<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, iconUrl: () => "", coreSettings: async () => ({}), actions: async () => [
    { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note with a name long enough to fill the row by itself", sideEffect: "local", input: { type: "object", properties: { title: { type: "string" } } } },
  ] } };
});
const { Palette } = await import("../Palette");

let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const one = (selector: string) => must(root.querySelector<HTMLElement>(selector), selector);
const input = () => one('input[aria-label="Search, open or ask"]') as HTMLInputElement;
const type = async (text: string) => { input().value = text; await act(async () => { input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const rows = () => [...root.querySelectorAll<HTMLElement>('.pal-root [role="option"]')];

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root)); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; vi.unstubAllGlobals(); });

describe("the word for a row's kind", () => {
  const item = (over: Partial<PaletteItem>): PaletteItem => ({ id: "x", kind: "note", title: "Plan", ...over });
  it("is one plain word or two for every kind", () => {
    for (const kind of KIND_ORDER) expect(kindWord(item({ kind, id: "view:a/b" })), kind).toMatch(/^[A-Z][a-z]+( [a-z]+)?$/);
    expect(kindWord(item({ kind: "view", id: "snippet:1" }))).toBe("Snippet");
    expect(kindWord(item({ kind: "view", id: "command:split" }))).toBe("Command");
  });
  it("is left out where it says nothing new", () => {
    expect(kindWord(item({}), KIND_TITLE.note, false)).toBeNull();
    expect(kindWord(item({}), KIND_TITLE.note, true)).toBe("Note");
    expect(kindWord(item({}), "Suggested", false)).toBe("Note");
    expect(kindWord(item({ sub: "Note" }), "Suggested")).toBeNull();
    expect(kindWord(item({ kind: "view", id: "answer:1" }))).toBeNull();
  });
});

describe("a row", () => {
  it("has its whole name first, its detail after it on the same line, and its kind last", async () => {
    await type("create a note");
    const row = must(rows().find((r) => r.id.includes("notes.create")), "the action's row");
    const [name, detail] = [...must(row.querySelector(".tl")).children];
    expect(name?.className).toBe("a");
    expect(name?.textContent).toBe("Create a note with a name long enough to fill the row by itself");
    expect(detail?.className).toMatch(/^b\b/);
    expect(row.lastElementChild?.className).toBe("pal-kind");
    expect(row.lastElementChild?.textContent).toBe("Action");
  });
  it("cuts the detail before the name", () => {
    const css = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
    expect(css).toMatch(/\.pal-item \.tl \.a \{ flex: 0 1 auto; min-width: 0;/);
    expect(css).toMatch(/\.pal-item \.tl \.b \{ flex: 1 1 0; min-width: 0;/);
  });
});

describe("the foot", () => {
  const foot = () => one(".pal-root .pal-foot");
  const hints = () => foot().querySelectorAll(":scope > :is(.pal-tip, .pal-tip-esc, button)");
  it("leads with where the row is from, then at most five hints that end with Return and Actions", async () => {
    for (const lab of [labBar, labCopyCall, labReel]) lab.value = true;
    try {
      for (const text of ["", "create a note", "settings"]) {
        await type(text);
        expect(foot().firstElementChild?.className).toBe("lp-foot-name");
        expect(foot().firstElementChild?.textContent).toBeTruthy();
        expect(hints().length, text).toBeLessThanOrEqual(5);
        const buttons = [...foot().querySelectorAll(":scope > button")].slice(-2);
        expect(buttons[0]?.className).toBe("pal-foot-main");
        expect(buttons[1]?.textContent).toMatch(/^Actions /);
      }
    } finally { for (const lab of [labBar, labCopyCall, labReel]) lab.value = false; }
  });
  it("offers nothing to run where there are no rows", async () => {
    await act(async () => { one('.scopes [role="tab"]:nth-of-type(2)').click(); }); await flush();
    await type("zzzz nothing is called this");
    expect(rows()).toHaveLength(0);
    expect(foot().querySelectorAll("button")).toHaveLength(0);
    expect(foot().textContent).toContain("Actions"); // the scope that is on
  });
});

describe("the scopes", () => {
  const strip = () => one(".scopes");
  const tab = (name: string) => must([...strip().querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === name), name);
  const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(); };
  it("show five and More; More brings out the rest", async () => {
    expect(strip().hasAttribute("data-few")).toBe(true);
    expect(readFileSync(`${process.cwd()}/src/frame/palette.css`, "utf8")).toContain('.scopes[data-few] [role="tab"]:nth-of-type(n + 6) { display: none; }');
    await press(one(".pal-scopes-more"));
    expect(strip().hasAttribute("data-few")).toBe(false);
    expect(strip().querySelector(".pal-scopes-more")).toBeNull();
    expect(strip().querySelectorAll('[role="tab"]')).toHaveLength(9);
  });
  it("never hide the one that is on: the arrow keys reach the rest without More", async () => {
    await press(tab("Settings"));
    expect(strip().hasAttribute("data-few")).toBe(true);
    await act(async () => { tab("Settings").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); }); await flush();
    expect(tab("Clipboard").getAttribute("aria-selected")).toBe("true");
    expect(strip().hasAttribute("data-few")).toBe(false);
  });
});
