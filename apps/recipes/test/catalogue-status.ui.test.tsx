// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { BUILTIN, deviceTzOffset, deviceZone } from "../src/core";
import { App } from "../src/ui/App";

const fixture = vi.hoisted(() => ({
  handlers: new Map<string, Set<(value: unknown) => void>>(),
  call: vi.fn(), catalogue: vi.fn(), put: vi.fn(), open: vi.fn(),
  recipes: [] as unknown[], device: {} as unknown,
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    visible: true, isReady: false, view: { params: undefined }, ui: { setTitle() {}, openView: fixture.open },
    typed: () => ({ call: fixture.call }),
    cap: fixture.catalogue,
    kv: { get: async () => fixture.device, set: fixture.put },
    on: (key: string, fn: (value: unknown) => void) => {
      const group = fixture.handlers.get(key) ?? new Set();
      fixture.handlers.set(key, group); group.add(fn);
      return () => group.delete(fn);
    },
    onActive: (cb: (visible: boolean) => void) => { cb(true); return () => {}; },
  },
}));
const BROWSER="dev.mini.browser";
const template = BUILTIN.find((r) => r.apps.includes(BROWSER));
if (!template) throw new Error("Expected a built-in Browser recipe");
const recipe={...template, id:"catalogue-proof", title:"Browser proof"};
const notes={id:"notes.create.v1",appId:"dev.mini.notes",title:"Create note",sideEffect:"local"};
// The listing identifies action owners only, never app installations or permission to run.
const browser={id:"browser.tabs.list.v1",appId:BROWSER,title:"List tabs",sideEffect:"none"};
const box=document.createElement("div");
fixture.recipes=[recipe];
fixture.device={tzOffsetMinutes:deviceTzOffset(),timeZone:deviceZone()};
function reset() {
  fixture.call.mockReset().mockImplementation((id) => {
    if (id === "recipes.list.v1") return Promise.resolve({recipes:fixture.recipes});
    if (id === "recipes.routines.list.v1") return Promise.resolve({routines:[]});
    throw Error(`Unexpected action ${id}`);
  });
  fixture.catalogue.mockReset().mockImplementation(() => Promise.reject(Error("synthetic action list failure")));
  fixture.put.mockClear(); fixture.open.mockClear();
}
afterEach(async()=>{
  await act(() => render(null,box));
  box.remove(); fixture.handlers.clear();
});
const must = <T,>(a:T|null|undefined):T=>{if(a==null)throw Error("Missing expected renderer element");return a;};
const card=()=>must(box.querySelector<HTMLElement>(".rc-card"));
const info=(where:ParentNode)=>[...where.querySelectorAll<HTMLElement>('.rc-tile[title]')].find(el=>el.title.startsWith("Browser"));
const detail=()=>must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Recipe Browser proof"]'));
const output=()=>{
  const d=detail(), run=[...d.querySelectorAll<HTMLButtonElement>("button")].find(el=>el.textContent?.trim()==="Run");
  return {
    tile: must(info(card())).title, detailTile: must(info(d)).title,
    getButton:[...d.querySelectorAll("button")].some(el=>el.textContent?.trim()==="Get Browser"),
    install:d.textContent?.includes("Install Browser to use this recipe."),
    disabled:must(run).disabled,
  };
};
const start = async () => {
  document.body.append(box); await act(() => render(<App/>,box));
  // A recipe whose app is not listed stands folded under its group.
  await vi.waitFor(() => expect(box.querySelector(".rc-card, .rc-foldb")).toBeTruthy());
  if (!box.querySelector(".rc-card")) await act(async () => { must(box.querySelector<HTMLElement>(".rc-foldb")).click(); });
  await vi.waitFor(() => expect(box.querySelector(".rc-card")).toBeTruthy());
  await act(async () => { card().dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})); });
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"][aria-label="Recipe Browser proof"]')).toBeTruthy());
};
function noOperationalActions(reads:number){
  expect(fixture.catalogue.mock.calls).toEqual(Array.from({length:reads},()=>["actions.invoke","list",{}]));
  expect(fixture.call.mock.calls.map(x=>x[0]).sort()).toEqual(Array.from({length:reads},()=>["recipes.list.v1","recipes.routines.list.v1"]).flat().sort());
  expect(fixture.put).not.toHaveBeenCalled();
  expect(fixture.open).not.toHaveBeenCalled();
}

const omit = "Browser — No actions listed here";
const pending = "Browser — Checking the action list…";
const failed = "Browser — Couldn’t check the action list";
function expectPaint(title: string, blocked: boolean) {
  expect(output()).toEqual({tile: title, detailTile: title, getButton: blocked, install: false, disabled: blocked});
}
const send = (type: string, value?: unknown) => act(async () => {
  for (const fn of fixture.handlers.get(type) ?? []) fn(value);
  await Promise.resolve();
});
const handoff = () => send("command", { name: "view.params", args: { recipeId: recipe.id } });
function deferred() {
  let resolve!: (body: unknown) => void, reject!: (error: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
  return { resolve, reject, promise };
}

it("keeps the same Get and Run controls on a normal handoff while a failed lookup changes only the passive status", async () => {
  reset();
  const read = deferred();
  fixture.catalogue.mockResolvedValueOnce({ actions: [notes] }).mockReturnValueOnce(read.promise);
  await start(); // pressing Enter on the real card opens Details without another request
  expectPaint(omit, true);
  expect(detail().textContent).toContain("It needs Browser, which is not ready here.");
  noOperationalActions(1);

  await handoff(); // the existing Open in Recipes route makes exactly its normal refresh
  await vi.waitFor(() => expectPaint(pending, true));
  expect(detail().textContent).toContain("Checking the action list…");
  await act(async () => { read.reject(Error("raw transport detail")); });
  await vi.waitFor(() => expectPaint(failed, true));
  expect(detail().textContent).toContain("Couldn’t check the action list.");
  expect(detail().textContent).not.toMatch(/raw transport detail|which is not ready here/);
  noOperationalActions(2);
});

it.each([
  { name: "explicitly empty", response: {actions: []}, note: omit, copy: "No actions are listed here." },
  { name: "missing actions field", response: {}, note: failed, copy: "Couldn’t check the action list." },
  { name: "null actions field", response: {actions: null}, note: failed, copy: "Couldn’t check the action list." },
  { name: "incomplete action identity", response: {actions: [{ appId: BROWSER }]}, note: failed, copy: "Couldn’t check the action list." },
  { name: "rejected first load", response: null, note: failed, copy: "Couldn’t check the action list." },
])("uses the existing response only for display when $name", async ({ response, note, copy }) => {
  reset(); if (response) fixture.catalogue.mockResolvedValueOnce(response);
  await start();
  expectPaint(note, false);
  expect(detail().textContent).toContain(copy);
  noOperationalActions(1);
});

it("a failed refresh does not discard listed actions or block the existing Run control", async () => {
  reset(); fixture.catalogue.mockResolvedValueOnce({ actions: [notes, browser] });
  await start();
  expectPaint("Browser", false);
  await handoff();
  await vi.waitFor(() => expectPaint(failed, false));
  noOperationalActions(2);
});

it("keeps an in-flight older context's result out of display, and checks the new context with the existing owed refresh", async () => {
  reset();
  const older=deferred(), current=deferred();
  fixture.catalogue.mockResolvedValueOnce({ actions: [notes] }).mockReturnValueOnce(older.promise).mockReturnValueOnce(current.promise);
  await start();
  expectPaint(omit, true);
  await handoff();
  await vi.waitFor(() => expectPaint(pending, true));
  await send("context");
  // Do not add a catalogue read while the old one is running.
  noOperationalActions(2);
  await act(async () => older.resolve({ actions: [notes, browser] }));
  await vi.waitFor(() => expect(fixture.catalogue).toHaveBeenCalledTimes(3));
  expect(output().tile).toBe(pending);
  expect(output().detailTile).toBe(pending);
  await act(async () => current.resolve({ actions: [notes] }));
  await vi.waitFor(() => expectPaint(omit, true));
  noOperationalActions(3);
});
