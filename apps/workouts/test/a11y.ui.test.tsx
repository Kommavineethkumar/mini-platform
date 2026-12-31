// @vitest-environment happy-dom
// What somebody without a mouse or with a screen reader meets: a problem belongs to its own box, and a search says what it found.
import { homeOf } from "@mini/types/region";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>), said: [] as string[],
  heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, handoff: undefined as unknown, title: [] as unknown[],
  linkable: [] as unknown[], open: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
      call, typed: () => ({ call }), ui: { setTitle: (...t: unknown[]) => { shell.title = t; } },
      on: (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); },
      onViewParams: (f: (p: Record<string, unknown>, h?: unknown) => void) => { f(shell.params, shell.handoff); return () => {}; },
    },
  };
});
import { App } from "../src/App";

/** Where the person is, for the first day of their week. */
const livesIn = (country: string) => { Object.assign(globalThis, { miniHome: homeOf({ country }) }); };

let host: TestHost, restore: () => void, root: HTMLElement;
const settle = async (ms = 0): Promise<void> => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> => host.run(worker, action, input) as Promise<Actions[K]["output"]>;
const close = async (): Promise<void> => { await act(async () => { render(null, root); }); };
async function open(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? (e.querySelector(".t") ?? e).textContent ?? "").trim();
function control(name: string | RegExp, q = "button,input,textarea,select"): HTMLElement {
  const [first] = all(q).filter((e) => !e.closest("[hidden]") && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!first) throw new Error(`No control “${name}”. There are: ${all(q).map(nameOf).join(" | ")}`);
  return first;
}
const press = async (name: string | RegExp, q?: string): Promise<void> => { const b = control(name, q); b.focus(); await act(async () => { b.click(); }); await settle(); };
async function type(name: string | RegExp, text: string): Promise<HTMLInputElement> {
  const f = control(name) as HTMLInputElement;
  f.focus();
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
  return f;
}
const at = (): string => (document.activeElement ? nameOf(document.activeElement as HTMLElement) : "");

beforeEach(() => {
  livesIn("GB");
  host = createTestHost({ manifest, now: new Date(2026, 11, 23, 10), kv: { setup: { v: 1, weight: "kg", distance: "km", rest: 0 } } });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, JSON.parse(JSON.stringify(input)) as never); host.clock.advance(5); return out; };
  shell.heard.clear(); shell.linkable.length = 0;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await close(); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

it("a plan that cannot be saved leads to the box that is wrong, not to the one before it", async () => {
  await run("workouts.plan.save.v1", { name: "Core", exercises: [{ id: "plank", sets: 3, each: { seconds: 45 } }] });
  await open({ plans: true });
  await press(/^Core:/);
  await type("Time of Plank", "soon");
  await press("Save plan");
  const el = document.activeElement as HTMLInputElement;
  expect(at()).toBe("Time of Plank");
  expect(el.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent?.trim()).toBe("Write the time like 45 or 1:30.");
  expect(control("Sets of Plank").hasAttribute("aria-invalid")).toBe(false);
  await type("Time of Plank", "1:30");
  expect(control("Time of Plank").hasAttribute("aria-invalid")).toBe(false);
  await type("Sets of Plank", "many");
  await press("Save plan");
  expect(at()).toBe("Sets of Plank");
  expect(control("Sets of Plank").getAttribute("aria-describedby")).toBe("plan-problem");
});

it("a search of the exercises says how many there are", async () => {
  for (const name of ["My bench one", "My bench two", "Aa", "Bb", "Cc", "Dd", "Ee", "Ff", "Lunge walk"]) await run("workouts.exercise.save.v1", { name, kind: "weight" });
  await open();
  await press("Exercises", "[role=tab]");
  const heard = (): string[] => all("[role=status]").map((s) => s.textContent ?? "").filter((t) => t.includes("found"));
  expect(heard()).toEqual([]);
  await type("Find an exercise", "my bench");
  expect(heard()).toEqual(["2 exercises found"]);
  await type("Find an exercise", "lunge");
  expect(heard()).toEqual(["1 exercise found"]);
});
