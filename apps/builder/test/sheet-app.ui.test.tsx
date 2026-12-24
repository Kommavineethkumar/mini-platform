// @vitest-environment happy-dom
// An app made from a spreadsheet, in the whole of Builder: its rows show in the preview, are in no part of the app, go with it when it
// is deleted and come back with Undo, and go into the app once after it is in Mini, also when Builder was closed in between.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(check: () => boolean, what: string) { for (let i = 0; i < 200; i++) { if (check()) return; await wait(20); } throw new Error(`Timed out waiting for ${what}`); }
const all = (css: string) => [...document.querySelectorAll<HTMLElement>(css)];
const button = (name: string) => all("button, [role=menuitem]").find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (name: string) => { await until(() => button(name) !== undefined, `the button ${name}`); await act(async () => { button(name)?.click(); }); };
const srcdoc = () => root.querySelector<HTMLIFrameElement>('iframe[title="Your app"]')?.srcdoc ?? "";

function memory() {
  const data = new Map<string, unknown>();
  return { data, get: async (k: string) => structuredClone(data.get(k)) ?? null, set: async (k: string, v: unknown) => { data.set(k, structuredClone(v)); }, delete: async (k: string) => { data.delete(k); }, list: async (p = "") => [...data.keys()].filter((k) => k.startsWith(p)) };
}
const rowsIn = (kv: ReturnType<typeof memory>) => [...kv.data.keys()].filter((k) => k.startsWith("builder:rows:"));

function mount(kv: ReturnType<typeof memory>, more: Partial<Host> = {}) {
  const model = { catalog: async () => ({ access: "none" }), complete: vi.fn() } as unknown as HostModel;
  const store = new Store(kv);
  const call = vi.fn(async (_action: string, input: unknown) => ({ added: (input as { records: unknown[] }).records.length, updated: 0, skipped: 0, problems: [] }));
  const host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model, rows: { kv, call }, installed: async () => [], ...more } as unknown as Host;
  return act(async () => { render(h(App, { initial: draftOf("focus"), host }), root); }).then(() => ({ store, call }));
}
async function make() {
  await until(() => root.querySelector(".bd-sheet-in input[type=file]") !== null, "Start");
  const input = root.querySelector(".bd-sheet-in input[type=file]") as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: [new File([["Name,Kind", ...Array.from({ length: 9 }, (_, i) => `Zebra ${i},${i % 2 ? "Adult" : "Junior"}`)].join("\n")], "members.csv")] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Make the app");
  await until(() => srcdoc().includes("Zebra 3"), "the rows in the preview");
}

it("shows the rows, keeps them out of the app, and takes them away and back with it", { timeout: 20_000 }, async () => {
  const kv = memory();
  const { store, call } = await mount(kv);
  await make();
  const project = (await store.projects()).find((p) => p.name === "Members") as { id: string };
  const kept = await store.project(project.id);
  expect(JSON.stringify(kept)).not.toContain("Zebra");
  expect(kept.app?.header.name).toBe("Members");
  expect(rowsIn(kv)).toHaveLength(2);
  await click("Apps");
  await click("More for Members");
  const menu = () => all("[role=menuitem]").find((b) => /^Delete/.test(b.textContent?.trim() ?? ""));
  await until(() => menu() !== undefined, "the menu");
  await act(async () => { menu()?.click(); });
  await click("Delete app");
  await until(() => rowsIn(kv).length === 0, "the rows to go");
  await click("Undo");
  await until(() => rowsIn(kv).length === 2, "the rows to come back");
  expect(call).not.toHaveBeenCalled();
});

it("brings the rows in when it finds the app in Mini, once, and lets go of its copy", { timeout: 20_000 }, async () => {
  const kv = memory();
  const { store } = await mount(kv);
  await make();
  const { id } = await store.project(((await store.projects()).find((p) => p.name === "Members") as { id: string }).id);
  await act(async () => { render(null, root); });
  const again = await mount(kv, { installed: async () => [{ id, version: "1.0.0" }] });
  await until(() => rowsIn(kv).length === 0, "the copy to go");
  expect(again.call).toHaveBeenCalledTimes(1);
  expect(again.call.mock.calls[0]).toEqual([`${id}.members.import.v1`, { once: expect.stringMatching(/^sheet-.*-0$/), records: expect.arrayContaining([{ name: "Zebra 1", kind: "Adult" }]) }]);
  await until(() => (document.body.textContent ?? "").includes("9 rows are in Members now"), "the word that they are in");
  await act(async () => { render(null, root); });
  const third = await mount(kv, { installed: async () => [{ id, version: "1.0.1" }] });
  await wait(200);
  expect(third.call).not.toHaveBeenCalled();
});

it("keeps the rows when the app does not take them, and tries again when asked", { timeout: 20_000 }, async () => {
  const kv = memory();
  const { store } = await mount(kv);
  await make();
  const { id } = await store.project(((await store.projects()).find((p) => p.name === "Members") as { id: string }).id);
  await act(async () => { render(null, root); });
  let works = false;
  const call = vi.fn(async (_a: string, i: unknown) => { if (!works) throw new Error("Mini is busy."); return { added: (i as { records: unknown[] }).records.length, skipped: 0, problems: [] }; });
  await mount(kv, { installed: async () => [{ id, version: "1.0.0" }], rows: { kv, call } });
  for (let i = 0; i < 4 && !button("Try again"); i++) await until(() => button("Try again") !== undefined, "Try again").catch(() => {});
  expect(document.body.textContent).toContain("Mini is busy. They are still kept here.");
  expect(rowsIn(kv)).toHaveLength(2);
  works = true;
  await click("Try again");
  await until(() => rowsIn(kv).length === 0, "the rows to be in");
});
