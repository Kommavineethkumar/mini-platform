// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, click, fake, local, LOCAL, mount, must, post, reset, root, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
const saved = vi.hoisted(() => ({ files: [] as [string, string][] }));
vi.mock("@mini/bring/save", async orig => ({ ...await orig<object>(), saveFile: (name: string, text: string) => { saved.files.push([name, text]); return true; } }));
import { App } from "../src/App";
import { key } from "../src/service";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = local(2026, 12, 10, 16), mini = fake as unknown as Record<string, unknown>;
const tap = async (el: Element | null | undefined) => { await act(async () => { (must(el, "it") as HTMLElement).click(); }); await settle(); };
const item = (name: string) => tap([...document.querySelectorAll('[role^="menuitem"]')].find(m => m.textContent?.startsWith(name)));
const inDialog = (name: string) => tap([...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent === name));
const write = async (text: string) => { await act(async () => { const el = must(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea'), "the words"); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const paper = () => must(root.querySelector(".sp"), "the page");
const open = async () => { await mount(App); await tap(root.querySelector('[aria-label="More views"]')); await item("Page to share"); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  saved.files = [];
  Object.assign(state, { context: SHARED, people: [], updates: [post("1", NOW - 3_600_000, body("- Shipped the importer\n- Wrote help", "- Plan the call", "- Waiting on keys"), { id: "u1", name: "Asha" })] });
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); } };
  joinRooms(["goals", "blockers", "highlights"].map(name => makeRoom(name, {})));
});
afterEach(async () => { await reset(); delete mini.collab; delete mini.kv; vi.useRealTimers(); });

it("makes a page of the week, changes and leaves out lines, keeps that, and saves the page alone", async () => {
  await open();
  expect(paper().textContent).toContain("Wrote help");
  expect(paper().textContent).not.toContain("Asha");
  await tap([...paper().querySelectorAll(".share-press")].find(b => b.textContent === "Wrote help")); await write("Wrote the help pages"); await inDialog("Save");
  await tap([...paper().querySelectorAll(".share-press")].find(b => b.textContent === "Waiting on keys")); await inDialog("Leave it out");
  expect(paper().textContent).toContain("1 is left out.");
  await click("Undo");
  expect(paper().textContent).toContain("Waiting on keys");
  await click("What goes on it"); await item("In the way");
  expect(paper().textContent).not.toContain("Waiting on keys");
  await click("Save as a file");
  const [[name, html]] = saved.files as [[string, string]];
  expect(name).toMatch(/\.html$/);
  expect(html).toContain("Wrote the help pages");
  expect(html).not.toMatch(/Waiting on keys|Add a few words|<button|<script/);
  // It is there again next time, on this device alone.
  const { store, updates } = state;
  await reset();
  Object.assign(state, { context: SHARED, people: [], store, updates });
  await open();
  expect(paper().textContent).toContain("Wrote the help pages");
  expect(paper().textContent).not.toContain("Waiting on keys");
});

it("says that there is nothing yet, and is not offered on one's own", async () => {
  state.updates = [];
  await open();
  expect(root.textContent).toContain("Nobody checked in this week.");
  await reset();
  Object.assign(state, { context: LOCAL });
  await mount(App);
  expect(root.querySelector('[aria-label="More views"]')).toBeNull();
  expect(key(LOCAL, "x")).toContain("local");
});
