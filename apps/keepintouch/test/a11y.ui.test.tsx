// @vitest-environment happy-dom
// What a screen reader is told in the view: lists with their counts, facts without the drawn dots, errors that belong to their
// field, and one short line for what happens without the focus moving. The real view over the real worker, as in ui.test.tsx.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), apps: [] as unknown,
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.keepintouch" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle },
    typed: () => ({ call }), call,
    get settings() { return shell.settings; }, cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args),
    updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
    request: async () => { if (shell.apps instanceof Error) throw shell.apps; return shell.apps; },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, plan: ReturnType<typeof fakeSchedule>, restore: () => void, root: HTMLElement, wide = false;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: string, input: unknown) => host.run<{ person: { id: string } }>(worker, action, input);
/** The name as it is read out: nothing that is hidden from a screen reader. */
const nameOf = (e: Element) => { const c = e.cloneNode(true) as HTMLElement; for (const x of c.querySelectorAll("[aria-hidden]")) x.remove(); return e.getAttribute("aria-label") ?? c.textContent?.trim() ?? ""; };
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
async function type(label: string, value: string) {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label);
  if (!el) throw new Error(`No field “${label}”`);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  return el;
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }

beforeEach(() => {
  plan = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: plan.caps });
  shell.settings = {}; shell.apps = []; shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {};
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

const add = async (name: string, x: Record<string, unknown> = {}) => (await run("keepintouch.person.add.v1", { name, ...x })).person.id;
const primary = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle(); };
const said = () => [...document.querySelectorAll('[role="status"]')].map(nameOf).filter(Boolean);

it("the lists say they are lists, the count says of what, and facts have a comma for the dot", async () => {
  await add("Ana", { every: "month", lastTalked: "2026-10-01" });
  await add("Bo");
  await mount();
  expect([...root.querySelectorAll("ul")].map((ul) => ul.getAttribute("role"))).toEqual(["list", "list"]);
  expect([...root.querySelectorAll("h2")].map(nameOf)).toEqual(["Say hello", "Everyone, 2 people"]);
  expect(nameOf(button("Ana"))).toBe("AnaLast talked 2 months ago, every month");
});

it("a search says how many people it found, and nothing before one", async () => {
  for (const n of ["Ana", "Anton", "Bo", "Cy", "Di", "Ed", "Fay", "Gus", "Hal"]) await add(n);
  await mount();
  expect(said()).toEqual([]);
  await type("Search people and notes", "an");
  await settle();
  expect(said()).toEqual(["2 people found"]);
  await type("Search people and notes", "ana");
  await settle();
  expect(said()).toEqual(["1 person found"]);
});

it("a person without a name is an error of the name", async () => {
  await mount();
  await press("Add person");
  await primary();
  const name = await type("Name", "");
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(name.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Give the person's name.");
});

it("deleted people are a list, and bringing one back is said", async () => {
  const ids = [await add("Ana"), await add("Bo")];
  await add("Cy");
  for (const id of ids) await run("keepintouch.person.delete.v1", { id });
  await mount();
  await press("More");
  await press("Deleted people");
  expect(dialog()?.querySelector("ul")?.getAttribute("role")).toBe("list");
  expect(dialog()?.querySelectorAll("li")).toHaveLength(2);
  await press("Bring back Ana");
  expect(said()).toEqual(["Back again: Ana"]);
});
