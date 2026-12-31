// @vitest-environment happy-dom
// Projects in the app: made, filled, planned for, looked at and taken back, over the real worker and a store in memory.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ store: new Map<string, unknown>(), fail: "", titles: [] as string[] }));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  const { store } = mocks;
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}),
    async cap(_cap: string, op: string, args: { key: string; value?: unknown; prefix?: string }) {
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(store.get(args.key) ?? null) };
        case "set": store.set(args.key, structuredClone(args.value)); return {};
        case "delete": store.delete(args.key); return {};
        case "getPrefix": return { entries: [...store].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value: structuredClone(value) })) };
        default: throw new Error(op);
      }
    },
  };
  const actions = worker as unknown as Record<string, (input: object, ctx: unknown) => Promise<unknown>>;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    context: { workspace: "local:one" }, settings: {}, on: () => () => {}, ui: { setTitle: (t: string) => { mocks.titles.push(t); } }, activeInterval: () => () => {}, intents: { send: async () => ({ ok: true }) },
    call: async (name: string, input: object) => { if (mocks.fail && name.includes(mocks.fail)) throw new Error("The storage is full."); return actions[name]?.(input, ctx); },
  } };
});
import { App } from "../src/App";

const { store } = mocks;
const host = document.body.appendChild(document.createElement("div"));
const plain = (text: string | null | undefined) => (text ?? "").replace(/[\u00a0\u2009\u202f]/g, " ");
const settle = (ms = 40) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const all = () => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=radio]")];
const named = (text: string) => all().find(b => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(text));
const press = async (text: string) => { const b = named(text); if (!b) throw new Error(`Missing ${text}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const key = async (k: string, over: object = {}, on: EventTarget = window) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over })); }); await settle(); };
const type = async (label: string, value: string) => { const el = [...document.querySelectorAll<HTMLInputElement>("input, textarea")].find(e => plain(e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent).startsWith(label)); if (!el) throw new Error(`No field ${label}`); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const tick = async (label: string) => { const el = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] input[type=checkbox]")].find(e => plain(e.closest("label")?.textContent).startsWith(label)); if (!el) throw new Error(`No box ${label}`); await act(async () => el.click()); await settle(); };
const said = () => plain(document.body.textContent);
const keep = (id: string, date: string, over: object = {}) => store.set(`capital.hours.${id}`, { id, intention: id, date, startTime: "09:00", category: "Learning", workMode: "human", status: "planned", updatedAt: "2026-12-01T08:00:00.000Z", ...over });
const stored = (id: string) => store.get(`capital.hours.${id}`) as { projectId?: string; intention?: string } | undefined;
const projects = () => [...store].filter(([k]) => k.startsWith("capital.projects.")).map(([, v]) => v as { id: string; name: string; finishedAt?: string });
const open = async () => { await act(async () => render(<App />, host)); await settle(); };

beforeEach(() => {
  store.clear(); mocks.fail = ""; mocks.titles.length = 0; localStorage.clear();
  vi.stubGlobal("miniHome", { country: "GB", dates: "en-US", numbers: "en-US", first: 1, off: [6, 7] });
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 26, 10, 20));
  keep("Draft", "2026-12-22", { status: "completed", score: 5, output: "First draft" });
  keep("Call", "2026-12-23", { status: "completed" }); keep("Edit", "2026-12-29");
});
afterEach(() => { render(null, host); vi.useRealTimers(); vi.unstubAllGlobals(); });
const make = (id: string, over: object = {}) => store.set(`capital.projects.${id}`, { id, name: id, color: "blue", mark: "", goal: "", expectedHours: null, due: "", finishedAt: "", createdAt: "2026-12-01T08:00:00.000Z", updatedAt: "2026-12-01T08:00:00.000Z", ...over });

it("makes a project, fills it with hours found by their words, and one Undo takes them out again", async () => {
  await open(); await press("Backlog");
  await press("New project"); await press("Make project");
  expect(said()).toContain("Give it a name.");
  await type("Name", "Book"); await type("Hours you expect", "4"); await press("Make project");
  expect(projects()).toMatchObject([{ name: "Book", color: "blue", expectedHours: 4 }]);
  expect(host.querySelector(".pj")?.textContent).toContain("Nothing in it yet");
  expect(mocks.titles.at(-1)).toBe("Book");
  await press("Add hours you have"); await type("Search hours", "draft"); await tick("Draft"); await type("Search hours", ""); await tick("Edit");
  await press("Add 2 hours");
  expect(document.querySelector("[role=dialog]")).toBeNull();
  expect(said()).toContain("1 of 4 hours"); expect(said()).toContain("1 planned, 2 not planned yet"); expect(said()).toContain("First draft");
  await key("z", { ctrlKey: true });
  expect([stored("Draft")?.projectId, stored("Edit")?.projectId]).toEqual(["", ""]);
  expect(projects()).toHaveLength(1);
});
it("plans the next hour in it, and Today says whose it is", async () => {
  make("Book"); await open(); await key("p", { code: "KeyP", altKey: true });
  await press("BBook"); await press("Plan an hour"); await type("What will you do?", "Write the end"); await press("Plan hour");
  const made = [...store.values()].find(v => (v as { intention?: string }).intention === "Write the end") as { projectId?: string };
  expect(made.projectId).toBe("Book");
  expect(host.querySelector(".pj-tag")?.textContent).toContain("Book");
  // The next one is for no project, until one is chosen again.
  await type("What will you do?", "Other"); await press("Plan hour");
  expect([...store.values()].find(v => (v as { intention?: string }).intention === "Other")).not.toHaveProperty("projectId");
});
it("finishes, opens again and deletes with Undo, and its hours stay", async () => {
  make("Book"); keep("Draft", "2026-12-22", { status: "completed", projectId: "Book" }); await open(); await key("p", { code: "KeyP", altKey: true }); await press("BBook");
  await press("More for Book"); await press("Finish this project");
  expect(projects()[0]?.finishedAt).not.toBe(""); expect(said()).toContain("Finished Dec 26");
  await press("Open again"); expect(projects()[0]?.finishedAt).toBe("");
  await press("More for Book"); await press("Delete this project");
  expect(projects()).toEqual([]); expect(stored("Draft")).toBeDefined(); expect(said()).toContain("See what a piece of work took");
  await press("Undo"); expect(projects()).toMatchObject([{ name: "Book" }]); expect(said()).toContain("1 hour");
  await key("Escape"); expect(host.querySelector(".pj")).toBeNull();
});
it("filters the history and the patterns by project, and says in the review where the hours went", async () => {
  make("Book"); keep("Draft", "2026-12-22", { status: "completed", projectId: "Book" }); await open();
  await press("History & backup");
  const chip = () => [...host.querySelectorAll<HTMLElement>(".pj-filter button")].find(b => b.textContent?.includes("Book"));
  await act(async () => chip()?.click()); await settle();
  expect(host.querySelector(".ch-hist-found")?.textContent).toContain("1 of 2 hours");
  await press("7-day patterns"); expect(host.querySelector(".pj-shares")?.textContent).toContain("Book1 hour");
  await act(async () => chip()?.click()); await settle();
  expect(host.querySelector(".kpi-v")?.textContent).toBe("1"); expect(host.querySelector(".pj-shares")).toBeNull();
  await key("r", { code: "KeyR", altKey: true }); expect(host.querySelector(".rv .pj-shares")?.textContent).toContain("Book1 hour");
});
it("puts an hour in a new project from its menu, and keeps the form when saving fails", async () => {
  make("Book"); await open();
  await press("More for Edit"); await press("Put in a project"); await press("New project"); await type("Name", "Site");
  mocks.fail = "project.add"; await press("Make project");
  expect(said()).toContain("This could not be saved"); expect(projects()).toHaveLength(1);
  mocks.fail = ""; await press("Make project");
  expect(stored("Edit")?.projectId).toBe(projects().find(p => p.name === "Site")?.id);
  await press("Undo"); expect([projects().length, stored("Edit")?.projectId]).toEqual([1, ""]);
});
it("says so when projects cannot be read, and tries again", async () => {
  mocks.fail = "project.list"; await open(); await key("p", { code: "KeyP", altKey: true });
  expect(said()).toContain("Your projects could not be read. The storage is full.");
  mocks.fail = ""; await press("Try again"); expect(said()).toContain("See what a piece of work took");
});
it("saves only what was changed in the form, and leaves what was written elsewhere meanwhile", async () => {
  make("Book"); await open(); await key("p", { code: "KeyP", altKey: true }); await press("BBook");
  await press("More for Book"); await press("Edit");
  store.set("capital.projects.Book", { ...projects()[0], goal: "Sent to the printer", due: "2027-02-01" });
  await type("Name", "The book"); await press("Save");
  expect(projects()).toMatchObject([{ name: "The book", goal: "Sent to the printer", due: "2027-02-01" }]);
  // Nothing changed is nothing to save.
  await press("More for The book"); await press("Edit"); await press("Save");
  expect(document.querySelector("[role=dialog]")).toBeNull(); expect(host.querySelector("p.error")).toBeNull();
});

it("tells what a search among many projects finds, while the keyboard stays in the field", async () => {
  for (let i = 0; i < 10; i++) make(`Book ${i}`);
  await open(); await press("More for Edit"); await press("Put in a project");
  const told = () => [...document.querySelectorAll('[role=dialog] .sr-only[role=status]')].map(e => e.textContent).filter(Boolean);
  expect(told()).toEqual([]);
  await type("Find a project", "book 7"); expect(told()).toEqual(["1 project found"]);
  await type("Find a project", "boat"); expect(told()).toEqual(["No project has that in its name."]);
});
