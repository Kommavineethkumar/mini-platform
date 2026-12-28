// @vitest-environment happy-dom
// Ready-made apps on Start and after (docs/design/builder-ready.md): a starter asks "use it" or "describe my own", the app opens at
// once as version 1 with no model, and what needs a model says so without being in the way.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostModel } from "../src/core/app/model";
import type { AppHeader } from "../src/core/app/format";
import { draftOf } from "../src/core/blueprints";
import { HOME_STARTERS, WORK_STARTERS } from "../src/core/examples";
import { Store } from "../src/core/persist";
import { READY, readyAsk } from "../src/core/ready";
import { App, type Host } from "../src/ui/App";
import { StartScreen, type StartScreenProps } from "../src/ui/StartScreen";
import trackerThen from "./fixtures/ready-tracker-dec24.txt?raw";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (name: string) => { const b = button(name); if (!b) throw new Error(`No "${name}" button`); await act(async () => { b.click(); }); };
const card = (i: number) => root.querySelectorAll<HTMLButtonElement>(".bd-start-card")[i] as HTMLButtonElement;
const press = (el: HTMLElement) => act(async () => { el.click(); });
const box = () => root.querySelector('textarea[aria-label="Describe your app"]') as HTMLTextAreaElement;
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(check: () => boolean, what: string) { for (let i = 0; i < 100; i++) { if (check()) return; await wait(20); } throw new Error(`Timed out waiting for ${what}`); }

function start(over: Partial<StartScreenProps> = {}) {
  const props: StartScreenProps = { model: { access: "ready", model: "Qwen" }, onSend: vi.fn(), onContinue: vi.fn(), onUseReady: vi.fn(async () => {}), ...over };
  render(h(StartScreen, props), root);
  return props;
}

describe("a starter on Start", () => {
  it("opens the choice in place: one main button, with the keyboard on it", async () => {
    let props!: StartScreenProps;
    await act(async () => { props = start(); });
    expect(card(2).getAttribute("aria-expanded")).toBe("false");
    await press(card(2));
    const choice = root.querySelector(".bd-ready") as HTMLElement;
    expect(choice.querySelector("h3")?.textContent).toBe("Team leave");
    expect(card(2).getAttribute("aria-expanded")).toBe("true");
    expect(card(2).getAttribute("aria-controls")).toBe(choice.id);
    expect([...choice.querySelectorAll("li")].map((l) => l.textContent)).toEqual([...(READY.find((r) => r.id === "leave")?.has ?? [])]);
    expect(choice.querySelectorAll(".btn.pri, .btn.primary")).toHaveLength(1);
    expect(document.activeElement).toBe(button("Use this app"));
    expect(box().value).toBe("");
    await click("Use this app");
    expect(props.onUseReady).toHaveBeenCalledWith("leave");
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it("Describe my own version puts its words in the box, as before", async () => {
    let props!: StartScreenProps;
    await act(async () => { props = start(); });
    await press(card(0));
    await click("Describe my own version");
    expect(box().value).toBe(WORK_STARTERS[0].text);
    expect(document.activeElement).toBe(box());
    expect(root.querySelector(".bd-ready")).toBeNull();
    expect(props.onUseReady).not.toHaveBeenCalled();
  });

  it("Escape, Close and a second press close it and give the keyboard back", async () => {
    await act(async () => { start(); });
    await press(card(1));
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".bd-ready")).toBeNull();
    expect(document.activeElement).toBe(card(1));
    await press(card(1));
    await press(card(1));
    expect(root.querySelector(".bd-ready")).toBeNull();
    // Another starter takes the place of the one that is open.
    await press(card(1));
    await press(card(3));
    expect(root.querySelectorAll(".bd-ready")).toHaveLength(1);
    expect(root.querySelector(".bd-ready h3")?.textContent).toBe("Meeting follow-ups");
  });

  it("a chip that is a finished app asks too; one that is not fills the box", async () => {
    await act(async () => { start(); });
    await click("More ideas");
    await click("Monthly budget");
    expect(root.querySelector(".bd-ready h3")?.textContent).toBe("Monthly budget");
    await click("Recipe box");
    expect(root.querySelector(".bd-ready")).toBeNull();
    expect(box().value).toBe(HOME_STARTERS.find((s) => s.label === "Recipe box")?.text);
  });

  it("without a model a press makes the app at once, and all the others are one press away", async () => {
    let props!: StartScreenProps;
    await act(async () => { props = start({ model: { access: "none" }, onChooseModel: vi.fn() }); });
    expect(root.textContent).toContain("Start with one that is ready to use");
    // Saying it in a sentence is the one way that cannot work yet.
    expect(root.querySelector(".bd-start-sub")?.textContent).toBe("Pick a way to start. You get an app you can try straight away.");
    expect(button("Connect a model")).toBeTruthy();
    expect(root.querySelector(".bd-start-chips")).toBeNull();
    expect(button("See all ready-made apps")).toBeTruthy();
    await press(card(0));
    await press(card(4));
    expect(root.querySelector(".bd-ready")).toBeNull();
    expect(vi.mocked(props.onUseReady as (id: string) => Promise<void>).mock.calls).toEqual([["tracker"], ["customers"]]);
  });
});

describe("Use this app", () => {
  const noModel = (): HostModel => ({ complete: vi.fn(() => { throw new Error("no model"); }) as unknown as HostModel["complete"], catalog: async () => ({ access: "none" as const }) });
  const host = (over: Partial<Host> = {}): Host => ({
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    smoke: async () => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} }), ...over,
  });
  const srcdoc = () => root.querySelector('iframe[title="Your app"]')?.getAttribute("srcdoc") ?? "";
  const open = async (i: number) => { await until(() => root.querySelector("#bd-start-ready-h") !== null, "Start to know there is no model"); await press(card(i)); await until(() => srcdoc() !== "", "the app"); };

  it("opens the finished app as version 1 of a new app, with no model asked, kept with its plan", async () => {
    const model = noModel();
    const store = new Store(null);
    const openView = vi.fn();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model, store, openView }) }), root); });
    await open(0);
    expect(srcdoc()).toContain("<h1>Project tracker</h1>");
    expect(model.complete).not.toHaveBeenCalled();
    expect(root.querySelector(".bd-work-name")?.textContent).toBe("Project tracker");
    const kept = (await store.projects()).find((p) => p.name === "Project tracker") as { id: string };
    const draft = await store.project(kept.id);
    expect(draft.app?.turns).toHaveLength(1);
    expect(draft.app?.turns[0]).toMatchObject({ ask: readyAsk("Project tracker"), status: "done" });
    expect(draft.app?.turns[0].plan).toContain("APP: Project tracker");
    // Nothing on the screen is held back; one line says what asking needs.
    expect(root.textContent).toContain("Changing this app in words needs a model.");
    expect(button("Publish")?.disabled).toBeFalsy();
  });

  it("opens Start the way it was last time when there was no model, and forgets that once there is one", async () => {
    let answer: (st: { access: "none" | "ready" }) => void = () => {};
    const model = { ...noModel(), catalog: () => new Promise((r) => { answer = r; }) } as unknown as HostModel;
    const noModelKept = { kept: null as unknown, set: async (none: boolean) => { noModelKept.kept = none; } };
    const show = async () => { await act(async () => { render(null, root); }); await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model, noModel: noModelKept }) }), root); }); };
    const without = () => root.querySelector("#bd-start-ready-h") !== null;
    await show();
    expect(without()).toBe(false);
    await act(async () => { answer({ access: "none" }); });
    expect(without()).toBe(true);
    await show();
    expect(without()).toBe(true); // before the answer: nothing jumps
    await act(async () => { answer({ access: "ready" }); });
    expect(without()).toBe(false);
    await show();
    expect(without()).toBe(false);
  });

  it("an ask with no model keeps the words and offers the setting; the app stays", async () => {
    const model = noModel();
    const openView = vi.fn();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model, openView }) }), root); });
    await open(5);
    const area = root.querySelector('textarea[aria-label="Ask for a change"]') as HTMLTextAreaElement;
    await act(async () => { area.value = "Add who disagreed"; area.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Send");
    await until(() => (root.textContent ?? "").includes("Asking for a change needs an AI model"), "the reason");
    expect(root.textContent).toContain("Add who disagreed");
    expect(model.complete).not.toHaveBeenCalled();
    await click("Connect a model");
    expect(openView).toHaveBeenCalledWith(expect.objectContaining({ app: "core", view: "settings", params: expect.objectContaining({ section: "models" }) }));
    expect(srcdoc()).toContain("<h1>Decision log</h1>");
  });

  it("a second one gets a name of its own, in the list and on its page", async () => {
    const store = new Store(null);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: noModel(), store }) }), root); });
    await open(4);
    await act(async () => { render(null, root); });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: noModel(), store }) }), root); });
    await until(() => root.querySelectorAll(".bd-app-name").length > 0, "Your apps");
    await open(4);
    expect(srcdoc()).toContain("<h1>Customer list 2</h1>");
    expect((await store.projects()).map((p) => p.name)).toEqual(expect.arrayContaining(["Customer list", "Customer list 2"]));
  });

  it("an app kept as a starter is in the list, and a new app starts from it", async () => {
    const m = new Map<string, unknown>(), starters = { get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => { m.set(k, v); } };
    const any = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button, [role="menuitem"]')].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
    const go = async (name: string) => { await until(() => any(name) !== undefined, name); await act(async () => { any(name)?.click(); }); };
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 900 });
    const store = new Store(null);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host({ model: noModel(), store, starters }) }), root); });
    await open(4);
    await go("More");
    await go("Keep as a starter…");
    const said = async (label: string, words: string) => {
      await until(() => document.querySelector(".bd-keep input") !== null, "the window");
      const input = [...document.querySelectorAll<HTMLInputElement>(".bd-keep input")][label === "Name" ? 0 : 1];
      await act(async () => { input.value = words; input.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await said("Name", "Client list");
    await said("What it is for", "One for each country");
    await go("Keep starter");
    await go("See it");
    await until(() => document.querySelector(".bd-starter-about") !== null, "the starter");
    expect(document.querySelector(".bd-starter-about")?.textContent).toBe("One for each country");
    await until(() => document.querySelector(".bd-try iframe") !== null, "the app to try");
    expect(document.querySelector(".bd-try iframe")?.getAttribute("srcdoc")).toContain("<h1>Client list</h1>");
    await go("Start from this");
    await until(() => srcdoc().includes("<h1>Client list</h1>"), "the new app");
    const names = (await store.projects()).map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(["Customer list", "Client list"]));
    // Back on Start the list does not open by itself. Kept again, the starter there is offered an update.
    await go("Apps");
    await wait(50);
    expect(document.querySelector(".bd-shelf")).toBeNull();
    await go("See all ready-made apps");
    await until(() => document.querySelector(".bd-shelf-group") !== null, "the list");
    expect(document.querySelector(".bd-shelf-group")?.textContent).toBe("Yours");
    await act(async () => { document.querySelector<HTMLButtonElement>(".bd-shelf-card")?.click(); });
    await go("Remove starter");
    await until(() => document.querySelector(".bd-shelf-gone") !== null, "what was removed");
    expect(document.querySelector(".bd-shelf-group")?.textContent).toBe("Work");
    await go("Undo");
    await until(() => document.querySelector(".bd-shelf-group")?.textContent === "Yours", "it back");
  });
});

describe("an app taken when it was younger, with a page of its own", () => {
  const smoke: NonNullable<Host["smoke"]> = async () => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
  const anywhere = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const go = async (name: string) => { await until(() => { const b = anywhere(name); return b !== undefined && !b.disabled; }, name); await act(async () => { anywhere(name)?.click(); }); };
  /** The Project tracker of the first day, with a heading of the person's own, opened today. */
  async function open(tryOut = smoke) {
    const store = new Store(null), header: AppHeader = { name: "Project tracker", description: "", icon: "kanban", permissions: ["storage.kv"] };
    const mine = trackerThen.replace("<h1>Project tracker</h1>", "<h1>Our projects</h1>");
    const turn = { fixes: 0, added: [], status: "done" as const };
    const draft = await store.create("Project tracker");
    await store.save({ ...draft, app: { html: mine, header, head: 1, snapshots: { a: trackerThen, b: mine }, turns: [
      { ...turn, id: "1", at: 1, sha: "a", header, ask: readyAsk("Project tracker") }, { ...turn, id: "2", at: 2, sha: "b", parent: "a", header, ask: "Call it our projects", mine: true },
    ] } });
    const kept = async () => (await store.project(draft.projectId as string)).app;
    const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, smoke: tryOut, model: { complete: vi.fn() as unknown as HostModel["complete"], catalog: async () => ({ access: "none" as const }) } };
    const initial = await store.project(draft.projectId as string);
    await act(async () => { render(h(App, { initial, host }), root); });
    return { kept, mine };
  }
  const dialog = () => document.querySelector('[role="dialog"]');

  it("shows what would come before anything changes, brings it in as one step, and Undo takes it back", async () => {
    const { kept, mine } = await open();
    await go("See what's new in Project tracker");
    await until(() => dialog()?.textContent?.includes("What comes") === true, "what is new");
    expect(dialog()?.textContent).toContain("The “Hand over…” button");
    expect(dialog()?.textContent).toContain("Everything people put in");
    expect((await kept())?.html).toBe(mine);
    await go("Not now");
    expect(dialog()).toBeNull();
    await go("See what's new in Project tracker");
    await go("Update my app");
    await until(() => root.textContent?.includes("What people put in, and what you changed in it before, stays.") === true, "the new version");
    let app = await kept();
    for (let i = 0; i < 50 && app?.turns.length !== 3; i++) { await wait(20); app = await kept(); }
    expect(app?.turns).toHaveLength(3);
    expect(app?.html).toContain("<h1>Our projects</h1>");
    expect(app?.html).toContain("Hand over");
    expect(anywhere("See what's new in Project tracker")).toBeUndefined();
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); });
    for (let i = 0; i < 50 && app?.html !== mine; i++) { await wait(20); app = await kept(); }
    expect(app?.html).toBe(mine);
    await wait(300);
    expect(anywhere("See what's new in Project tracker")).toBeUndefined(); // taken back: not offered again
  });

  it("cannot be brought in when the joined page does not run, and says so", async () => {
    await open(async (html) => ({ ...await smoke(html, undefined as never), problems: html.includes("Hand over…") ? [{ severity: "error" as const, code: "runtime.error", message: "x is not defined" }] as never : [] }));
    await go("See what's new in Project tracker");
    await until(() => dialog()?.textContent?.includes("This doesn't work together with your app yet") === true, "the reason");
    expect(anywhere("Update my app")?.disabled).toBe(true);
  });
});
