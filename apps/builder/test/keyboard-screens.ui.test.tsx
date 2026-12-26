// @vitest-environment happy-dom
// Builder's screens with the keyboard alone: Your apps, the list of screens and the map are one Tab stop with arrow keys, and a
// part that makes way for another (Start, the map, the Publish panel's pages, a notice) hands the keyboard on.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { type ProjectInfo, Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { useScreenFocus } from "../src/ui/keepFocus";
import { PublishMenu } from "../src/ui/PublishMenu";
import "../src/ui/PreviewPane"; // loaded on its own by App: here first, so a busy computer does not outlast the wait for it
import { ScreenMap, ScreenRail } from "../src/ui/ScreenPictures";
import { StartScreen } from "../src/ui/StartScreen";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const must = <T,>(v: T | null | undefined, what = "element"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const settle = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const name = (b: Element | null) => b?.getAttribute("aria-label") ?? b?.textContent?.trim();
const button = (n: string) => must([...document.querySelectorAll<HTMLElement>("button, [role^=menuitem]")].find((b) => name(b) === n), n);
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = async (k: string) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const at = () => document.activeElement as HTMLElement;
const stops = (box: Element) => [...box.querySelectorAll<HTMLElement>("button")].filter((b) => b.tabIndex === 0).map(name);
/** Everything in one column, 40 px each, so the arrow keys have rows to go by. */
const oneColumn = (cell: string) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
  const i = Math.max(0, [...document.querySelectorAll(cell)].indexOf(this));
  return new DOMRect(0, i * 40, 100, 30);
});

it("Your apps is one Tab stop: the arrows move between cards, also from a card's More, and Tab reaches only that card's own", async () => {
  oneColumn(".bd-app");
  const apps = ["Alpha", "Beta", "Gamma"].map((n, i) => ({ id: n, name: n, updatedAt: 10 - i }) as ProjectInfo);
  await act(async () => { render(<StartScreen model={{ access: "ready", model: "Qwen" }} onSend={() => {}} onContinue={() => {}} apps={apps} onOpenApp={() => {}} onNameApp={() => {}} />, root); });
  await settle();
  const grid = must(root.querySelector(".bd-apps-grid"));
  expect(stops(grid)).toHaveLength(2);
  expect(stops(grid)[1]).toBe("More for Alpha");
  await act(async () => button("More for Alpha").focus());
  await key("ArrowDown");
  expect(at().textContent).toContain("Beta");
  expect(stops(grid)[1]).toBe("More for Beta");
  expect(stops(grid)).toHaveLength(2);
});

it("the list of screens and the map are one Tab stop each, with arrow keys", async () => {
  oneColumn("[data-grid-cell]");
  await act(async () => { render(<ScreenRail names={["Home", "Contacts", "Notes"]} at={0} pictures={[]} onOpen={() => {}} onAdd={() => {}} />, root); });
  expect(stops(must(root.querySelector(".bd-rail-list")))).toEqual(["Home"]);
  await act(async () => must(root.querySelector<HTMLElement>(".bd-rail-item")).focus());
  await key("ArrowDown");
  expect(at().textContent).toBe("Contacts");
  await key("ArrowDown");
  expect(at().textContent).toBe("Notes");
  await act(async () => render(null, root));
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 300 });
  try {
    await act(async () => { render(<ScreenMap screens={[{ name: "Home", about: "" }, { name: "Notes", about: "" }]} at={0} pictures={[]} links={[]} keeps={[]} onOpen={() => {}} onChange={() => {}} onAdd={() => {}} onKeep={() => {}} />, root); });
    const list = must(root.querySelector(".bd-map-list"));
    expect(stops(list)).toEqual(["Open Home", "Change Home"]);
    await act(async () => button("Open Home").focus());
    await key("ArrowDown");
    expect(name(at())).toBe("Open Notes");
    expect(stops(list)).toEqual(["Open Notes", "Change Notes"]);
    await key("ArrowDown");
    expect(at().textContent).toBe("Add a screen");
  } finally { delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; }
});

const page = (t: string) => `<!doctype html><html lang="en"><head><title>Tally</title></head><body><h1>${t}</h1></body></html>`;
async function tally(): Promise<Draft> {
  const app = await commit(undefined, { html: page("One"), header: { name: "Tally", description: "Count.", icon: "check", permissions: [] }, ask: "A tally", status: "done", at: 1 });
  return { ...withApp(draftOf("focus"), await commit(app, { html: page("Two"), ask: "Call it two", status: "done", at: 2 })), name: "Tally", surfaces: ["main"] };
}

it("opening an app from Start puts the keyboard in the chat, and Esc in Edit leaves it on Try it", async () => {
  const open = async (labs: Record<string, unknown>) => {
    const host: Host = {
      store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
      model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) }, settings: () => labs, onSettings: () => {},
    };
    const initial = await tally();
    await act(async () => { render(h(App, { initial, host, key: JSON.stringify(labs) }), root); });
    await settle(60);
    if (!root.querySelector(".bd-start-continue")) await press(button("Apps"));
    await settle(60);
    await press(must(root.querySelector<HTMLElement>(".bd-start-continue"), "the open app on Start"));
    for (let i = 0; i < 50 && at() === document.body; i++) await settle();
  };
  await open({});
  expect(at().closest(".bd-thread-composer")).toBeTruthy();
  await open({ labsNoCode: true });
  expect(name(at())).toBe("Try it");
  await press(button("Edit"));
  await act(async () => button("Select a part").focus());
  await act(async () => { button("Select a part").click(); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  await settle();
  expect(name(at())).toBe("Try it");
});

it("a screen opened from the map has the keyboard in the list beside the app", async () => {
  const ref = { current: null as HTMLDivElement | null };
  const Host = ({ map }: { map: boolean }) => (
    <div ref={useScreenFocus(ref)}>{map ? <section class="bd-map"><button type="button" aria-label="Open Notes">x</button></section>
      : <ScreenRail names={["Home", "Notes"]} at={0} pictures={[]} onOpen={() => {}} onAdd={() => {}} />}</div>
  );
  await act(async () => { render(<Host map />, root); });
  button("Open Notes").focus();
  await act(async () => { render(<Host map={false} />, root); });
  await settle();
  expect(at().className).toBe("bd-rail-item");
  expect(at().textContent).toBe("Notes");
});

it("Publish: Earlier versions, Back and Show problems keep the keyboard in the panel", async () => {
  const base = await tally();
  const [a, b] = must(base.app).turns;
  const draft = { ...base, version: "0.1.1", sent: [{ version: "0.1.1", sha: must(b).sha, at: 2, out: ["mini"] }, { version: "0.1.0", sha: must(a).sha, at: 1, out: ["mini"] }] } as unknown as Draft;
  const check = async () => ({ problems: [{ severity: "error", message: "It broke." }], run: { passed: false } }) as never;
  await act(async () => { render(<PublishMenu draft={draft} busy={false} check={check} keep={() => {}} install={() => {}} installed={async () => [{ id: draft.id, version: "0.1.1", name: "Tally" }]} onFix={() => {}} onPutBack={() => {}} />, root); });
  await press(button("Publish"));
  await press(button("Earlier versions"));
  expect(at().closest(".bd-pub-rows, .bd-pub-act")).toBeTruthy();
  await press(button("Back"));
  expect(name(at())).toBe("Earlier versions");
  await press(button("Update in my Mini"));
  await settle(60);
  expect(name(at())).toBe("Show problems");
  await press(button("Show problems"));
  expect(name(at())).toBe("Try to fix it");
});
