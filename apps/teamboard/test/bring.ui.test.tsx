// @vitest-environment happy-dom
// Import and export on a personal board, through Board's More menu: a file is shown first, then added in one press, taken back
// from the toast or later, and never adds the same task twice.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import type { Ctx } from "../src/core";
import { type PersonalState, personalKey } from "../src/personal";
import { trelloBoard } from "./bring-files";

const h = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), save: vi.fn((_name: string, _text: string) => true), kv: new Map<string, unknown>(), command: new Set<(c: unknown) => void>(), handled: {} as Record<string, (input: unknown) => unknown> }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  handle: (name: string, fn: (input: unknown) => unknown) => { h.handled[name] = fn; return () => {}; },
  call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (type: string, fn: (c: unknown) => void) => { if (type === "command") h.command.add(fn); return () => { h.command.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: async () => ({}) }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("@mini/bring/save", () => ({ saveCsv: h.save }));

import { Board } from "../src/Board";

const WS = "local:ws_1";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const root = document.createElement("div");
document.body.append(root);
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const press = async (el: HTMLElement | null | undefined) => { const b = must(el); await act(async () => { b.focus(); b.click(); }); await settle(); };
const stored = () => h.kv.get(personalKey(WS)) as PersonalState;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Import tasks"]');
const button = (words: string | RegExp, inside: ParentNode = document) => [...inside.querySelectorAll<HTMLButtonElement>("button")].find((b) => { const t = b.textContent?.trim() ?? ""; return typeof words === "string" ? t === words : words.test(t); });
const more = async (words: string) => { await press(root.querySelector<HTMLElement>('button[aria-label="More"]')); await press([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.trim() === words)); };
const open = async () => { await more("Import tasks"); await vi.waitFor(() => expect(dialog()).toBeTruthy(), { timeout: 5000 }); await settle(); };
const give = async (name: string, text: string) => {
  const input = must(dialog()?.querySelector<HTMLInputElement>('input[type="file"]'));
  Object.defineProperty(input, "files", { configurable: true, value: [new File([text], name)] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};
const pick = async (label: string, value: string) => { const s = must(document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)); await act(async () => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const pressToast = async (action: string) => { await act(async () => { for (const fn of [...h.command]) fn({ name: "toast.action", args: { action } }); }); await settle(); };

beforeEach(async () => { h.kv.clear(); await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); });
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); h.toast.mockReset(); h.toastError.mockReset(); h.save.mockClear(); });

it("opens the window with a file brought in from Mini, and adds nothing by itself", async () => {
  const before = stored().tasks.length;
  let said: unknown;
  await act(async () => { said = h.handled["file.bring"]?.({ id: "1", file: new File([JSON.stringify(trelloBoard())], "trip.json") }); });
  expect(said).toEqual({ taken: true });
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("6 tasks to add from “Trip to Lisbon” in Trello."), { timeout: 5000 });
  expect(stored().tasks).toHaveLength(before);
});
it("shows what a Trello board would add, adds it in one press, and the toast takes it back", async () => {
  await open();
  await give("trip.json", JSON.stringify(trelloBoard()));
  const text = must(dialog()?.textContent);
  expect(text).toContain("6 tasks to add from “Trip to Lisbon” in Trello. 3 go to To do, 1 to Doing and 2 to Done.");
  expect(text).toContain("Does not come along: 3 comments, 2 attached files and the time of day of due dates.");
  expect(text).toContain("2 tasks left out2 are archived.");
  expect(stored().tasks).toHaveLength(3);
  // a list whose name says nothing about how far a task is stands open, to be looked at
  await pick("Where “Food places” goes", "doing");
  expect(dialog()?.textContent).toContain("2 go to To do, 2 to Doing and 2 to Done.");
  await press(button("Add 6 tasks", must(dialog())));
  expect(dialog()).toBeNull();
  expect(stored().tasks).toHaveLength(9);
  expect(stored().tasks.find((t) => t.title === "Tram 28")).toMatchObject({ column: "doing", labels: ["Food places"] });
  await vi.waitFor(() => expect(root.textContent).toContain("Tram 28"));
  expect(h.toast).toHaveBeenLastCalledWith("Added 6 tasks from “Trip to Lisbon” in Trello.", "Take them back");
  await pressToast("Undo"); // on another message, such as the one after "Bring up in a meeting"
  expect(stored().tasks).toHaveLength(9);
  await pressToast("Take them back");
  expect(stored().tasks).toHaveLength(3);
  expect(h.toast).toHaveBeenLastCalledWith("Took back 6 tasks from “Trip to Lisbon” in Trello.");
  await pressToast("Take them back"); // pressed again: there is nothing left to take back
  expect(h.toast).toHaveBeenCalledTimes(2);
});

it("does not add the same file twice, and takes it back later but for what was changed", async () => {
  await open();
  await give("trip.json", JSON.stringify(trelloBoard()));
  await press(document.querySelector<HTMLInputElement>('.brg-extras label:nth-child(2) input'));
  await press(button("Add 6 tasks", must(dialog())));
  expect(stored().milestones).toMatchObject([{ title: "Trip to Lisbon" }]);
  await open();
  await give("trip.json", JSON.stringify(trelloBoard()));
  expect(dialog()?.textContent).toContain("Nothing to add. 6 tasks are already here, so they are not added again.");
  expect(button(/^Add /, must(dialog()))).toBeUndefined();
  await press(button("Close", must(dialog())));
  const s = stored(), pack = must(s.tasks.find((t) => t.title === "Pack"));
  pack.updatedAt += 5000;
  h.kv.set(personalKey(WS), s);
  await open();
  expect(dialog()?.textContent).toContain("Last import: 6 tasks from “Trip to Lisbon” in Trello");
  await press(button("Take them back", must(dialog())));
  expect(h.toast).toHaveBeenLastCalledWith("Took back 5 tasks from “Trip to Lisbon” in Trello. 1 task was changed or linked to something since, so it stays.");
  expect(stored().tasks).toHaveLength(4);
});

it("does not let a file that is dropped beside the box take the place of the app", async () => {
  const drop = (on: EventTarget) => { const e = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"], files: [new File(["Task\nPack"], "list.csv")], items: [], dropEffect: "copy" } }); on.dispatchEvent(e); return e; };
  expect(drop(document.body).defaultPrevented).toBe(false);
  await open();
  await act(async () => { expect(drop(document.body).defaultPrevented).toBe(true); });
  await settle();
  expect(button(/^Add /, must(dialog()))).toBeUndefined();
});

it("lets the person say which column of a table is what, and which way its dates go", async () => {
  await open();
  await give("list.csv", "Was,Phase,Bis\nFenster,Erledigt,03/04/2027\nKeller,Offen,\n");
  expect(dialog()?.textContent).toContain("2 tasks to add from “list”. 2 go to To do.");
  const disclosure = must(button(/^Change what goes where/, must(dialog())));
  if (disclosure.getAttribute("aria-expanded") === "false") await press(disclosure);
  const field = (label: string) => must([...must(dialog()).querySelectorAll("label")].find((l) => l.textContent === label)?.parentElement?.querySelector("select"));
  for (const [label, value] of [["List or status", "1"], ["Due date", "2"]] as const) await act(async () => { const el = field(label); el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(dialog()?.textContent).toContain("1 goes to To do and 1 to Done.");
  expect(dialog()?.textContent).toContain("03/04/2027 could be two dates.");
  await press([...must(dialog()).querySelectorAll<HTMLElement>("[role=radio]")].find((r) => r.textContent === "Day first"));
  await press(button("Add 2 tasks", must(dialog())));
  expect(stored().tasks.find((t) => t.title === "Fenster")).toMatchObject({ column: "done", due: "2027-04-03" });
});

it("says in words what is wrong with a file, and takes another", async () => {
  await open();
  await give("broken.json", '{"cards":[');
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("This file is damaged or cut off");
  await give("photo.png", "\u0089PNG\u0000\u0000");
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("This is not a text file.");
  await give("ok.csv", "Task\nWalk <b>the</b> dog\n");
  expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
  expect(dialog()?.querySelector(".brg-sample td")?.innerHTML).toBe("Walk &lt;b&gt;the&lt;/b&gt; dog");
});

it("exports the whole board from the menu", async () => {
  await more("Export tasks");
  const [name, csv] = must(h.save.mock.calls[0]);
  expect(name).toMatch(/^My board \d{4}-\d\d-\d\d\.csv$/);
  expect(csv).toContain("Move this card to Doing,To do,");
  expect(h.toast).toHaveBeenCalledWith(`Exported 3 tasks to ${name}`);
});
