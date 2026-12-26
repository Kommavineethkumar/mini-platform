// @vitest-environment happy-dom
// Every one of Focus's labs on at once: one primary button at a time, one card at a time, and each hand-over still works.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import * as labs from "../src/labs";
import manifest from "../manifest.json";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const KEYS = Object.values(labs).flatMap((v) => (typeof v === "string" ? [v as string] : []));
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const find = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text));
const press = async (text: string) => { const b = find(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.click(); }); await flush(); };
const write = (sel: string, text: string) => act(async () => { const i = root.querySelector<HTMLInputElement>(sel); if (!i) throw new Error(sel); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
const calm = () => { expect(root.querySelectorAll(".cta")).toHaveLength(1); expect(root.querySelectorAll(".next-card").length).toBeLessThan(2); };

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 3, 10) }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("has a switch in the manifest for each, all off", () => {
  expect(manifest.settings.map((s) => s.key).sort()).toEqual([...KEYS].sort());
  expect(manifest.settings.every((s) => s.default === false && s.description.endsWith("Off by default; also in Settings › Advanced › Labs."))).toBe(true);
});

it("plans from a next step, runs quietly, and asks what comes next between blocks", async () => {
  host.state.settings = Object.fromEntries(KEYS.map((k) => [k, true]));
  host.store().set("focus.nextSteps", [{ id: "s", title: "Spec", step: "draft the risks", at: Date.now() - 1000 }]);
  host.store().set("focus.timerFace", "ring");
  await act(async () => { render(<App />, root); }); await flush();
  calm();
  await press("Plan a few blocks");
  await press("Start with this"); await press("Add to plan");
  // It is in the plan now, so it is not offered again.
  expect(root.querySelector(".next-card")).toBeNull();
  await write("label.intention input", "Email"); await press("Add to plan");
  calm();
  await press("Start first block");
  calm();
  expect(root.querySelector(".dial .time")).toBeNull();
  await write(".park-field input", "Call the bank"); await press("Park");
  await press("Finish early");
  calm();
  expect(host.store().has("focus.nextSteps")).toBe(false);
  expect(root.querySelector(".next-ask input")).not.toBeNull();
  expect(root.querySelector(".parked-t")?.textContent).toBe("Call the bank");
  await write(".next-ask input", "ask Sam to read it"); await press("Keep");
  expect(root.querySelector(".next-card")).toBeNull();
  vi.setSystemTime(new Date(2026, 5, 3, 11));
  await press("Start next");
  expect(host.store().get("focus.session")).toMatchObject({ title: "Email", status: "active" });
});
