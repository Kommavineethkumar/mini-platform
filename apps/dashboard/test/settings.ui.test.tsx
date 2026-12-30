// @vitest-environment happy-dom
// A widget's own settings: the form saves what was changed in it, and nothing else.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Store } from "../src/store";
import { modal } from "../src/ui/ctx";
import { button, decl, labHost, mountLab, press, settle } from "./labKit";

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
afterEach(() => { render(null, root); store?.dispose(); store = undefined; modal.value = null; });

const TODOS = decl("dev.mini.notes", "todos", { input: { type: "object", properties: { limit: { type: "integer", title: "How many", minimum: 1, maximum: 20 }, done: { type: "boolean", title: "Done ones too" } } } });
async function openSettings(input: Record<string, unknown>): Promise<Store> {
  const m = await mountLab(root, { host: labHost([TODOS]), items: [{ id: "one", ref: { t: "app", app: "dev.mini.notes", widget: "todos" }, size: "m", input }] });
  store = m.store;
  await act(async () => { const inst = m.store.doc.value?.items[0]; if (inst) modal.value = { t: "settings", instance: inst }; });
  await vi.waitFor(() => { if (!button("Save")) throw new Error("no dialog yet"); }); await settle();
  return m.store;
}
const field = (label: string) => {
  const l = [...document.querySelectorAll('[role="dialog"] label')].find((x) => x.textContent?.trim().startsWith(label));
  const el = l?.querySelector("input") ?? document.getElementById(l?.getAttribute("for") ?? "");
  if (!(el instanceof HTMLInputElement)) throw new Error(`no field ${label}`);
  return el;
};
const type = (label: string, v: string) => act(async () => { const el = field(label); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });

it("a new name leaves what was chosen under Choose what it shows", async () => {
  const s = await openSettings({ note: "n_1", limit: 5 });
  await type("Title", "Groceries"); await press("Save");
  expect(s.doc.value?.items[0]).toMatchObject({ title: "Groceries", input: { note: "n_1", limit: 5 } });
});

it("changes the field that was changed, clears the one that was emptied, and leaves what another window set meanwhile", async () => {
  const s = await openSettings({ note: "n_1", limit: 5 });
  await type("How many", "8");
  s.setSettings("one", { note: "n_2", limit: 5, done: true });
  await press("Save");
  expect(s.doc.value?.items[0]?.input).toEqual({ note: "n_2", limit: 8, done: true });
  await act(async () => { const inst = s.doc.value?.items[0]; if (inst) modal.value = { t: "settings", instance: inst }; }); await settle();
  await type("How many", ""); await press("Save");
  expect(s.doc.value?.items[0]?.input).toEqual({ note: "n_2", done: true });
});
