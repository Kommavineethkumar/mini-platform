// @vitest-environment happy-dom
// Choosing and changing things in Recipes without a mouse: a set of choices is one Tab stop that the arrow keys walk, and a
// button that goes away, or turns itself off while it works, never leaves the keyboard on the bare page.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KNOWN_EVENTS, type Recipe } from "../src/core";
import { Editor } from "../src/ui/Editor";
import { PracticeButton, PracticePanel, type PracticeApi } from "../src/ui/Practice";
import { RoutineSheet } from "../src/ui/RoutineSheet";
import { NoteField } from "../src/ui/ThingField";
import { type RoutineRow, api } from "../src/ui/api";
import { EventTrigger } from "../src/ui/parts";

const need = <T,>(value: T | null | undefined, what: string): T => { if (value == null) throw new Error(`no ${what}`); return value; };
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 5)); });
const focused = () => document.activeElement as HTMLElement;
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const named = (name: string) => need(all("button,input").find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), name);
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = async (name: string) => { await act(async () => { focused().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(); };
const RECIPE: Recipe = { id: "fixture", title: "Fixture", description: "", icon: "note", category: "other", mode: "ask", prompt: "Go", apps: [], steps: [], actions: ["gone.*"],
  inputs: [{ name: "one", label: "One", type: "text" }, { name: "two", label: "Two", type: "text" }] };
const draw = async (node: preact.ComponentChildren) => { await act(() => render(node, root)); await settle(); };

let root: HTMLElement;
let watch: MutationObserver;
beforeEach(() => {
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast() {}, toastError() {} } as never);
  vi.spyOn(mini, "on").mockImplementation((() => () => {}) as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  // As browsers do: a control has a box, and one that is turned off loses the keyboard (happy-dom does neither).
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as never);
  watch = new MutationObserver(() => {
    const at = focused() as HTMLButtonElement;
    if (!at.disabled) return;
    Object.defineProperty(at, "disabled", { value: false, configurable: true });
    at.blur();
    Reflect.deleteProperty(at, "disabled");
  });
  watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled"] });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { watch.disconnect(); await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const editor = () => draw(<Editor recipe={RECIPE} actions={[]} onClose={() => {}} onSaved={() => {}} />);

it("makes the icons one Tab stop whose arrow keys choose", async () => {
  await editor();
  const icons = () => all('[role="radiogroup"][aria-label="Icon"] [role="radio"]');
  expect(icons()).toHaveLength(14);
  expect(icons().filter((b) => b.tabIndex === 0).map((b) => b.getAttribute("aria-label"))).toEqual(["Note"]);
  named("Note").focus();
  await key("ArrowRight");
  expect(focused()).toBe(named("Globe"));
  expect(icons().filter((b) => b.getAttribute("aria-checked") === "true")).toEqual([named("Globe")]);
  expect(icons().filter((b) => b.tabIndex === 0)).toEqual([named("Globe")]);
  await key("ArrowUp"); await key("ArrowUp"); await key("ArrowUp");
  expect(focused().getAttribute("aria-label")).toBe("Search"); // round past the first
});

it("moves on from an input that is removed, and from an action that leaves the list when it is unticked", async () => {
  await editor();
  await press(named("Remove the question “Two”"));
  expect(focused()).toBe(named("Remove the question “One”"));
  await press(focused());
  expect(focused()).toBe(named("Add a question"));
  const pattern = need(all(".rc-checks > div").find((d) => d.title === "gone.*")?.querySelector("input"), "pattern");
  await press(pattern);
  expect(pattern.isConnected).toBe(false);
  expect(focused().closest(".rc-checks")).not.toBeNull();
});

it("goes back to the button that was pressed when saving fails", async () => {
  let fail = () => {};
  vi.spyOn(api, "save").mockImplementation(() => new Promise((_, no) => { fail = () => no(new Error("Not now")); }));
  await editor();
  await press(named("Save"));
  await vi.waitFor(() => expect(focused()).toBe(document.body));
  fail();
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("Not now"));
  await vi.waitFor(() => expect(focused()).toBe(named("Save")));
});

it("stays in the routine: on Run now after the run, and in the field that Use a custom schedule opens", async () => {
  vi.spyOn(api, "saveRoutine").mockResolvedValue(undefined as never);
  let ran = () => {};
  vi.spyOn(api, "runNow").mockImplementation(() => new Promise((done) => { ran = () => done({ started: true } as never); }));
  const routine = { id: "r", recipeId: "fixture", label: "Fixture", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [] } as unknown as RoutineRow;
  await draw(<RoutineSheet recipe={RECIPE} routine={routine} actions={[]} installed={new Set()} onClose={() => {}} onSaved={() => {}} />);
  await press(named("Run now"));
  await vi.waitFor(() => expect(focused()).toBe(document.body));
  ran();
  await vi.waitFor(() => expect(focused()).toBe(named("Run now")));
  await press(named("Use a custom schedule"));
  expect((focused() as HTMLInputElement).value).toBe("0 9 * * 1-5");
});

it("goes back to Preview when the preview is closed", async () => {
  const p = (practice: unknown): PracticeApi => ({ on: true, running: false, practice: practice as PracticeApi["practice"], stale: false, ready: false, start() {}, stop() {}, clear: () => void draw(both(p(null))) });
  const both = (x: PracticeApi) => <><PracticePanel p={x} /><PracticeButton p={x} disabled={false} /></>;
  await draw(both(p({ inputs: {}, recipe: "", actions: [], steps: [], error: null, result: null })));
  await press(named("Close the preview"));
  await settle();
  expect(focused()).toBe(named("Preview"));
});

it("walks the notes to choose from with the arrow keys, from the search and back to it", async () => {
  vi.spyOn(mini, "call").mockResolvedValue({ notes: ["A", "B", "C"].map((id) => ({ id, title: `Note ${id}` })) } as never);
  await draw(<NoteField label="Note" value="B" onChange={() => {}} />);
  await press(need(all(".tf .mini-listbox")[0], "field"));
  const rows = () => all(".tf-row");
  expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1]); // the one chosen now
  need(document.querySelector<HTMLElement>(".tf-pop input"), "search").focus();
  await key("ArrowDown");
  expect(focused()).toBe(rows()[0]);
  await key("End");
  expect(focused()).toBe(rows()[2]);
  expect(rows().map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
  await key("Home"); await key("ArrowUp");
  expect(focused().tagName).toBe("INPUT");
});

it("makes the events of every app one Tab stop", async () => {
  await draw(<EventTrigger main value="" onChange={() => {}} />);
  const rows = all(".rc-evt-opt");
  expect(rows).toHaveLength(KNOWN_EVENTS.length);
  expect(rows.filter((r) => r.tabIndex === 0)).toEqual([rows[0]]);
  rows[0]?.focus();
  await key("ArrowDown");
  expect(focused()).toBe(rows[1]);
});
