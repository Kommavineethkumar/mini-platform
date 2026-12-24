// @vitest-environment happy-dom
// Notes and Try another way (Labs): words typed there are still there after Escape or a press outside, until they are used, or
// let go with Cancel.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import { goOnTyping } from "../src/core/appnotes";
import { type KvLike, Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const header: AppHeader = { name: "Tally", description: "", icon: "check", permissions: [] };
const page = '<!doctype html><html lang="en"><head><title>Tally</title></head><body><h1>Tally</h1></body></html>';

let root: HTMLElement;
let store: Store;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.getElementById("mini-overlay-root")?.remove(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`No ${what}`);
  return v;
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const press = async (name: string, within: ParentNode = document) => {
  const b = [...within.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === name);
  await act(async () => { need(b, name).click(); });
  await settle();
};
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 50; i++) {
    if (check()) { await settle(); return; }
    await settle();
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const openName = () => root.querySelector(".bd-work-name .ell")?.textContent;
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const pressEscape = () => act(async () => { need(dialog(), "dialog").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
const outside = () => act(async () => { need(document.querySelector<HTMLElement>(".mini-scrim"), "scrim").click(); });

async function open(notes?: string[], ask = "A tally") {
  const mem = new Map<string, unknown>();
  const kv: KvLike = { get: async (k) => mem.get(k), set: async (k, v) => { mem.set(k, v); } };
  store = new Store(kv);
  const initial: Draft = {
    ...withApp(await store.create("Tally"), await commit(undefined, { html: page, header, ask, status: "done", at: 1 })), name: "Tally", ...(notes ? { notes } : {}),
  };
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
    settings: () => ({ labsAppNotes: true, labsAnother: true }),
  };
  await act(async () => { render(h(App, { initial, host }), root); });
  await settle();
}

describe("Try another way keeps what was typed", () => {
  const box = () => need(dialog()?.querySelector("textarea"), "box");

  it("after Escape and after a press outside, with the direction it came from; Cancel lets it go", async () => {
    await open();
    await press("Try another way");
    await type(box(), "Make it a weekly planner");
    await pressEscape();
    expect(dialog()).toBeNull();
    await press("Try another way");
    expect(box().value).toBe("Make it a weekly planner");
    await press("Bolder", need(dialog(), "dialog"));
    await outside();
    expect(dialog()).toBeNull();
    await press("Try another way");
    expect(dialog()?.textContent).toContain("Tally (bolder)");
    await press("Cancel", need(dialog(), "dialog"));
    await press("Try another way");
    expect(box().value).toBe("");
  });

  it("when the copy could not be made, and no longer once it was", async () => {
    await open();
    await press("Try another way");
    await type(box(), "Make it a weekly planner");
    vi.spyOn(store, "create").mockRejectedValueOnce(new Error("full"));
    await press("Make the copy and ask");
    await until(() => root.textContent?.includes("Builder couldn't make the copy") ?? false, "the notice");
    await press("Try another way");
    expect(box().value).toBe("Make it a weekly planner");
    await press("Make the copy and ask");
    await until(() => openName() === "Tally (another way)", "the copy");
    await until(() => root.querySelector('.bd-turn[aria-busy="true"]') === null, "the ask in the copy to end");
    // Back in the app it came from: its words are used.
    await press("Apps");
    await until(() => root.querySelectorAll(".bd-app-open").length === 2, "both apps on Start");
    await act(async () => { need([...root.querySelectorAll<HTMLElement>(".bd-app-open")].find((b) => b.querySelector(".bd-app-name")?.textContent === "Tally"), "Tally").click(); });
    await until(() => openName() === "Tally", "the app it came from");
    await press("Try another way");
    expect(box().value).toBe("");
  });
});

describe("Notes keep what was typed", () => {
  const openNotes = async () => { await act(async () => { need(root.querySelector<HTMLElement>(".bd-notes-line"), "notes line").click(); }); };
  const note = (n: number) => need(dialog()?.querySelector<HTMLInputElement>(`input[aria-label="Note ${n}"]`), `note ${n}`);
  const LAST_TIME = "These changes are from last time and are not saved yet.";

  it("after Escape, and say that it is not saved; Cancel goes back to the notes as kept", async () => {
    await open(["Never use red"]);
    await openNotes();
    expect(dialog()?.textContent).not.toContain(LAST_TIME);
    await type(note(1), "Never use red or orange");
    await pressEscape();
    expect(root.querySelector(".bd-notes-line")?.textContent).toBe("Keeping in mind: Never use red");
    await openNotes();
    expect(note(1).value).toBe("Never use red or orange");
    expect(dialog()?.textContent).toContain(LAST_TIME);
    await press("Cancel", need(dialog(), "dialog"));
    await openNotes();
    expect(note(1).value).toBe("Never use red");
    expect(dialog()?.textContent).not.toContain(LAST_TIME);
  });

  it("until they are saved, and a look without a change keeps nothing", async () => {
    await open(["Never use red"]);
    await openNotes();
    await press("Add a note", need(dialog(), "dialog"));
    await outside();
    await openNotes();
    expect(dialog()?.textContent).not.toContain(LAST_TIME);
    await type(note(1), "Never use orange");
    await pressEscape();
    await openNotes();
    await press("Save notes");
    expect(root.querySelector(".bd-notes-line")?.textContent).toBe("Keeping in mind: Never use orange");
    await openNotes();
    expect(dialog()?.textContent).not.toContain(LAST_TIME);
  });

  it("and a note kept from the chat meanwhile is not dropped by saving them", async () => {
    await open(undefined, "From now on, keep the words short.");
    await openNotes();
    await type(note(1), "Never use red");
    await pressEscape();
    await press("Keep as a note");
    await openNotes();
    expect([note(1).value, note(2).value]).toEqual(["Keep the words short", "Never use red"]);
  });

  it("a note taken out stays out when the lines are gone on with", () => {
    expect(goOnTyping({ rows: ["B", ""], from: ["A", "B"] }, ["A", "B"])).toEqual(["B", ""]);
    expect(goOnTyping({ rows: ["B", ""], from: ["A", "B"] }, ["A", "B", "C"])).toEqual(["C", "B"]);
  });
});
