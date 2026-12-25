// @vitest-environment happy-dom
// Somebody who may only look at a team's place is not offered what the Portal would refuse them: Board's "Add a task", nor a
// message as the bare action. A note of their own still is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, paletteOpen } from "../state/store";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const text = { type: "object", properties: { text: { type: "string" } }, required: ["text"] }, title = { type: "object", properties: { title: { type: "string" } }, required: ["title"] };
const NOTE = { id: "notes.create.v1", title: "Create a note", sideEffect: "local", input: text }, TASK = { id: "teamboard.task.create.v1", title: "Create a team board task", sideEffect: "external", input: title };
const ACTIONS = [{ ...NOTE, appId: "dev.mini.notes", appName: "Notes" }, { ...TASK, appId: "dev.mini.teamboard", appName: "Board" }];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }) } };
});
const app = (id: string, name: string, action: { id: string }, command: object) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name }], actions: [action], launcher: { commands: [command] } } });
const run = (id: string, name: string, action: string, arg: string) => ({ id, title: name, mode: "run", action, arguments: [{ name: arg, title: "Text", required: true }], fallback: true });
const INSTALLED = [app("dev.mini.notes", "Notes", NOTE, run("quick", "Save a quick note", NOTE.id, "text")), app("dev.mini.teamboard", "Board", TASK, run("add", "Add a task", TASK.id, "title"))] as never;
const as = (role: string) => ({ local: [], accounts: [{ id: "acc", user: { id: "u1", name: "Asha", email: "asha@example.com" }, orgs: [{ id: "org", name: "Acme", role, workspaces: [{ id: "ws", name: "Studio", projects: [] }] }] }], active: { account: "acc", org: "org", workspace: "ws" } }) as never;

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const rows = () => [...root.querySelectorAll<HTMLElement>('#pal-list [role="option"]')].map((o) => o.textContent ?? "");
async function typed(words: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the field");
  el.value = words;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush(240);
  return rows();
}
const has = (list: string[], words: string) => list.some((r) => r.includes(words));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  apps.value = INSTALLED; layout.value = { ...layout.value, items: [] }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); contexts.value = null; apps.value = []; paletteOpen.value = false; vi.unstubAllGlobals(); });

describe("the launcher for somebody who may only look", () => {
  it("offers a member both, also with what they typed", async () => {
    contexts.value = as("member");
    const list = await typed("order the banners");
    expect(has(list, "Add a task")).toBe(true);
    expect(has(list, "Save a quick note")).toBe(true);
  });
  it("offers a guest the note and not the task", async () => {
    contexts.value = as("guest");
    const list = await typed("order the banners");
    expect(has(list, "Add a task")).toBe(false);
    expect(has(list, "Save a quick note")).toBe(true);
  });
  it("does not find the task's action by its name either", async () => {
    contexts.value = as("guest");
    const list = await typed("team board task");
    expect(has(list, "Create a team board task")).toBe(false);
    act(() => render(null, root));
    contexts.value = as("member");
    expect(has(await typed("team board task"), "Create a team board task")).toBe(true);
  });
});
