// @vitest-environment happy-dom
// A first version that was stopped or failed leaves a row: it goes by what was asked, opens with those words, and Start clears all
// such rows at once, with Undo.
import type { ModelChunk, SidebarEntry } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { readIcon } from "@mini/draw";
import { briefSystemPrompt } from "../src/core/app/prompt";
import { draftFromRequest } from "../src/core/draftCreate";
import { givenBefore, askTitle, neverBuilt, neverMade, wantedArrival } from "../src/core/neverMade";
import { Store } from "../src/core/persist";
import { buildingIn, rowChanges, rowOf } from "../src/core/sideRows";
import { draftsWidget, projectRows } from "../src/widgets";
import { App, type Host } from "../src/ui/App";

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const button = (words: string | RegExp) => {
  const b = [...document.querySelectorAll<HTMLElement>("button")].find((x) => { const t = x.getAttribute("aria-label") ?? x.textContent?.trim() ?? ""; return typeof words === "string" ? t === words : words.test(t); });
  if (!b) throw new Error(`No ${words}`);
  return b;
};
const press = async (words: string | RegExp) => { await act(async () => { button(words).click(); }); await settle(); };
const type = (text: string) => act(async () => {
  const box = root.querySelector<HTMLTextAreaElement>("textarea");
  if (!box) throw new Error("no box");
  box.value = text; box.dispatchEvent(new Event("input", { bubbles: true }));
});
const names = () => [...root.querySelectorAll(".bd-app-name")].map((n) => n.textContent);

const hostWith = (store: Store, more: Partial<Host> = {}): Host => ({
  store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  model: {
    // Never answers: every first version is stopped by the person.
    complete: async function* (_m: unknown, o: { signal: AbortSignal }): AsyncIterable<ModelChunk> { await new Promise<void>((_r, no) => o.signal.addEventListener("abort", () => no(new Error("aborted")))); },
    catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
  }, ...more,
});
const madeApp = async (store: Store, name: string) => {
  const d = await store.create(name);
  await store.save(withApp(d, await commit(undefined, { html: "<!doctype html><title>x</title>", header: { name, description: "", icon: "box", permissions: [] }, ask: "Make it", status: "done" })));
};
const askAndStop = async (words: string) => {
  await type(words);
  await press("Make it");
  await vi.waitFor(async () => { await settle(); button("Stop"); });
  await press("Stop");
  await press("Apps");
};

describe("what was asked, as a title", () => {
  it("drops how the ask opens, keeps one line and cuts at a word", () => {
    expect(askTitle("Please make me a tool to lend out cameras.\nWith dates")).toBe("Tool to lend out cameras");
    expect(askTitle("I want to plan lunches")).toBe("Plan lunches");
    expect(askTitle("Make it")).toBe("It");
    expect(askTitle("Please")).toBe("Please");
    expect(askTitle("  ")).toBe("");
    const long = askTitle("A tool to lend out cameras to people in the club, with due dates and photos");
    expect(long).toBe("Tool to lend out cameras to people in the club");
    expect(askTitle("A place where everyone on the team can write down what they need")).toBe("Place where everyone on the team can write…");
  });

  it("names the sidebar's row and the widget's, and says that it is not made yet", async () => {
    const store = new Store(null);
    const d = await store.create("");
    await store.save({ ...d, wanted: "A chore list" });
    const list = await store.projects();
    expect(list[0]).toMatchObject({ name: "", ask: "Chore list" });
    expect(rowChanges([], list, { me: "v", building: false, asks: false, news: false }, 1).upsert[0]).toMatchObject({ title: "Chore list", subtitle: "Not made yet" });
    expect(draftsWidget(projectRows(list), { [list[0]?.id ?? ""]: { wanted: "A chore list" } }).items?.[0]).toMatchObject({ title: "Chore list", subtitle: "Ready: press Make it" });
    // With an app, the words are no longer what the row goes by.
    await store.save(withApp({ ...d, wanted: "A chore list", name: "Chores" }, await commit(undefined, { html: "<p>", header: { name: "Chores", description: "", icon: "", permissions: [] }, ask: "x", status: "done" })));
    expect((await store.projects())[0]?.ask).toBeUndefined();
    expect((await store.projects()).some(neverMade)).toBe(false);
  });

  it("a name that was given stays, and one Builder made up from the words does not", () => {
    expect(givenBefore(draftFromRequest({ sentence: "A chore list for the house" }, "p").draft)).toEqual({});
    expect(givenBefore(draftFromRequest({ sentence: "A chore list for the house", name: "Rota" }, "p").draft)).toEqual({ name: "Rota" });
    expect(givenBefore({ ...draftOf("focus"), name: "", wanted: "Chores" })).toEqual({});
    expect(givenBefore({ ...draftOf("focus"), name: "Rota", wanted: "Chores", icon: { glyph: "box" } })).toEqual({ name: "Rota", icon: { glyph: "box" } });
  });
  it("counts only a draft with nothing in it as never built", () => {
    const bare = { ...draftOf("focus"), projectId: "p", id: "com.acme.p", name: "" };
    expect(neverBuilt(bare)).toBe(true);
    expect(neverBuilt({ ...bare, files: { ...bare.files, view: "mine" } })).toBe(false);
    expect(neverBuilt({ ...bare, name: "Mine" })).toBe(false);
    expect(wantedArrival(bare)).toBeNull();
  });

  it("knows what another view is building, and not what a closed one left", () => {
    const row = (id: string, lastActiveAt: number): SidebarEntry => ({ id: rowOf(id), kind: "item", title: "x", state: { loading: true }, lastActiveAt });
    expect([...buildingIn([row("a", 1_000_000), row("b", 1)], 1_000_001)]).toEqual(["a"]);
  });
});

describe("on Start", () => {
  it("each stopped first version has its own row, and opens with its words to be made in the same place", async () => {
    const store = new Store(null);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: hostWith(store) }), root); });
    await settle();
    await askAndStop("A chore list");
    await askAndStop("Please make me a lunch planner");
    expect(names().sort()).toEqual(["Chore list", "Lunch planner"]);
    expect(root.textContent).toContain("Not made yet");
    expect(root.textContent).not.toContain("Continue");
    await act(async () => { [...root.querySelectorAll<HTMLElement>(".bd-app-open")].find((b) => b.textContent?.includes("Chore list"))?.click(); });
    await settle();
    expect(root.querySelector("textarea")?.value).toBe("A chore list");
    expect(root.textContent).not.toContain("An agent wrote this");
    await press("Make it");
    await press("Stop");
    expect(await store.projects()).toHaveLength(2);
    // Opened a second time, the words are still there.
    await press("Apps");
    await act(async () => { [...root.querySelectorAll<HTMLElement>(".bd-app-open")].find((b) => b.textContent?.includes("Chore list"))?.click(); });
    await settle();
    expect(root.querySelector("textarea")?.value).toBe("A chore list");
  });

  it("made a second time and stopped again, the words are still the person's and not an agent's", async () => {
    const mem = new Map<string, unknown>();
    const store = new Store({ get: async (k) => mem.get(k), set: async (k, v) => { mem.set(k, structuredClone(v)); } });
    await act(async () => { render(h(App, { initial: await store.open(), host: hostWith(store) }), root); });
    await settle();
    await askAndStop("A list of boats");
    for (let again = 0; again < 2; again++) {
      await act(async () => { root.querySelector<HTMLElement>(".bd-app-open")?.click(); });
      await settle();
      expect(root.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("A list of boats");
      expect(root.textContent).not.toContain("An agent wrote this");
      await askAndStop("A list of boats");
    }
  });

  it("the name and the icon it was given before it was made are on the app that is made", async () => {
    const store = new Store(null), art = { hue: 200, layers: [{ role: "back", shapes: '<rect x="6" y="16" width="38" height="42" rx="12" fill="deep"/>' }, { role: "body", shapes: '<rect x="16" y="6" width="42" height="42" rx="12" fill="lit"/>' }] };
    const read = readIcon(art);
    if (!read.ok) throw new Error(read.problems.join());
    const { draft } = draftFromRequest({ sentence: "A chore list for the house", name: "Rota", icon: art }, "p1");
    await store.save(draft);
    const page = "<!doctype html><html><head><title>Chores</title></head><body><h1>Chores</h1><button>Add</button></body></html>";
    const host = hostWith(store, { smoke: async () => ({ run: { fixture: "", passed: true, steps: [] }, problems: [], sample: {} }) });
    host.model = { ...host.model as NonNullable<Host["model"]>, complete: async function* (m: { content: string }[]): AsyncIterable<ModelChunk> {
      if (m[0]?.content !== briefSystemPrompt()) yield { type: "text", text: `@@SAY Made it.\n@@APP\n${JSON.stringify({ name: "Chores", description: "Chores.", icon: "check", permissions: [] })}\n@@END\n${page}` };
      yield { type: "done" };
    } };
    await act(async () => { render(h(App, { initial: await store.project("p1"), host }), root); });
    await settle();
    await press("Make it");
    await vi.waitFor(async () => { await settle(); expect((await store.project("p1")).app).toBeTruthy(); }, { timeout: 8000 });
    const made = await store.project("p1");
    expect(made).toMatchObject({ name: "Rota", app: { header: { name: "Rota" } } });
    expect(made.app?.html).toContain("<h1>Rota</h1>");
    expect(made.app?.header.drawn).toEqual(read.art);
  });

  it("clears them at once, keeps the apps and what another view is building, and Undo brings them back", async () => {
    const store = new Store(null);
    await madeApp(store, "Tally");
    for (const w of ["A chore list", "A lunch planner", "A bike log"]) await store.save({ ...(await store.create("")), wanted: w });
    const busy = (await store.projects()).find((p) => p.ask === "Bike log");
    const side = { api: { list: async () => [{ id: rowOf(busy?.id ?? ""), kind: "item", title: "Bike log", ownerInstance: "other", state: { loading: true }, lastActiveAt: Date.now() }], upsert: async () => {}, remove: async () => {}, on: () => () => {} }, me: "me", shown: () => true } as unknown as Host["side"];
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: hostWith(store, { side }) }), root); });
    await settle();
    expect(names()).toHaveLength(4);
    await press(/^Clear \d not made$/);
    expect(names().sort()).toEqual(["Bike log", "Tally"]);
    expect(document.body.textContent).toContain("Cleared 2 that were never made");
    await press("Undo");
    expect(names().sort()).toEqual(["Bike log", "Chore list", "Lunch planner", "Tally"]);
  });

  it("offers nothing to clear when every row is an app", async () => {
    const store = new Store(null);
    await madeApp(store, "Tally");
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: hostWith(store) }), root); });
    await settle();
    expect(names()).toEqual(["Tally"]);
    expect([...root.querySelectorAll("button")].some((b) => /not made/.test(b.textContent ?? ""))).toBe(false);
  });
});
