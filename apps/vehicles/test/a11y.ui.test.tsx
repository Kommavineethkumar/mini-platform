// @vitest-environment happy-dom
// What somebody without a mouse or with a screen reader meets in the forms: a problem belongs to its box, which has the keyboard then.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: (_a: string, _i: unknown): Promise<unknown> => Promise.resolve() }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: { app: { id: "dev.mini.vehicles" }, context: { workspace: "local:ws_1" }, view: { params: {} }, ui: { setTitle() {} }, onActive: () => () => {}, typed: () => ({ call }), call, on: () => () => {}, activeInterval: () => () => {} } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const top = (): ParentNode => [...document.querySelectorAll('[role="dialog"]')].pop() ?? document;
const press = async (name: string, at: ParentNode = document) => {
  const b = [...at.querySelectorAll<HTMLElement>("button")].filter((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim() === name).pop();
  if (!b) throw new Error(`No “${name}”`);
  await act(async () => { b.focus(); b.click(); }); await settle();
};
const field = (label: string) => [...document.querySelectorAll<HTMLInputElement>("input")].find((i) => i.labels?.[0]?.textContent?.startsWith(label)) as HTMLInputElement;
const type = async (label: string, value: string) => { await act(async () => { const el = field(label); el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
/** The box that has the keyboard, and what is said of it. */
const here = () => {
  const el = document.activeElement as HTMLInputElement, about = document.getElementById(el.getAttribute("aria-describedby") ?? "");
  return { box: el.labels?.[0]?.textContent ?? el.textContent, invalid: el.getAttribute("aria-invalid"), says: about?.textContent, role: about?.getAttribute("role") };
};

beforeEach(async () => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install();
  shell.call = (a, i) => host.run(worker, a, i);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });
const mount = async () => { await act(async () => { render(<App />, root); }); await settle(); };

it("a fill-up that cannot be saved leads to the box that is wrong, one after the other", async () => {
  await host.run(worker, "vehicles.vehicle.v1", { name: "Swift", kind: "car", distance: "km", fuel: "l", currency: "INR" });
  await mount();
  await press("Add fill-up");
  await press("Add fill-up", top());
  expect(here()).toEqual({ box: "Odometer (km)", invalid: "true", says: "Type what the odometer shows.", role: "alert" });
  await type("Odometer", "23410");
  expect(field("Odometer").getAttribute("aria-invalid")).toBeNull();
  await press("Add fill-up", top());
  expect(here()).toEqual({ box: "Litres", invalid: "true", says: "Type how much went in as a number, like 32.5.", role: "alert" });
  await type("Litres", "32");
  await type("Cost", "a lot");
  await press("Add fill-up", top());
  expect(here()).toMatchObject({ box: "Cost (₹)", invalid: "true", role: "alert" });
  expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
});

it("a vehicle without a name and a paper without a day do so too", async () => {
  await mount();
  await press("Add your car");
  await press("Add vehicle", top());
  expect(here()).toEqual({ box: "Name", invalid: "true", says: "Give it a name, like Swift or Activa.", role: "alert" });
  await type("Name", "Swift");
  await press("Add vehicle", top());
  await press("Insurance");
  await press("Add", top());
  expect(here()).toMatchObject({ box: "Last day", invalid: "true", says: "Give the last day." });
});
