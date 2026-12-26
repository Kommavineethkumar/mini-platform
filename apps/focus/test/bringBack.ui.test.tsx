// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import { bringBackOf } from "../src/CancelledBlock";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const MIN = 60_000, START = new Date(2026, 5, 3, 10).getTime();
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const find = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text));
const press = async (text: string) => { const b = find(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const go = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(); };
const session = () => host.store().get("focus.session") as { status: string; endsAt: string; remainingMs?: number };
const begin = async (title: string) => {
  const i = root.querySelector<HTMLInputElement>("label.intention input");
  if (!i) throw new Error("No intention");
  await act(async () => { i.value = title; i.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Start");
};

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: START }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("brings a cancelled block back as it was, also after Focus was closed", async () => {
  await mount();
  expect(find("Bring it back")).toBeUndefined();
  await begin("Write spec");
  const { endsAt } = session();
  await go(5 * MIN);
  await press("Cancel");
  expect(root.querySelector(".cancelled-say")?.textContent).toBe("Cancelled Write spec");
  act(() => render(null, root));
  await mount();
  expect(find("Bring it back")?.getAttribute("aria-label")).toBe("Bring back Write spec");
  await press("Bring it back");
  expect(session()).toMatchObject({ status: "active", endsAt });
  expect(root.querySelector(".intent")?.textContent).toBe("Write spec");
  expect(root.querySelector("[aria-live]")?.textContent).toBe("Focus block brought back.");
  expect(document.activeElement).toBe(root.querySelector('[aria-label="Focus timer"]'));
});

it("brings a paused block back paused, with the time it had left", async () => {
  await mount();
  await begin("Read");
  await go(10 * MIN);
  await press("Pause");
  await press("Cancel");
  await go(3 * MIN);
  await press("Bring it back");
  expect(session()).toMatchObject({ status: "paused", remainingMs: 15 * MIN });
  expect(find("Resume")).toBeDefined();
});

it("is gone after ten minutes, and once another block is started", async () => {
  await mount();
  await begin("Write spec");
  await press("Cancel");
  await go(10 * MIN - 1000);
  expect(find("Bring it back")).toBeDefined();
  await go(2000);
  expect(find("Bring it back")).toBeUndefined();
  await begin("Another");
  await press("Finish early");
  expect(find("Bring it back")).toBeUndefined();
});

it("says why when it cannot be brought back, and leaves the timer alone", async () => {
  await mount();
  await begin("Write spec");
  await press("Cancel");
  // Another window started a block since.
  const other = { ...session(), status: "active", title: "Other", startedAt: new Date(START + MIN).toISOString(), endsAt: new Date(START + 26 * MIN).toISOString() };
  host.store().set("focus.session", other);
  await press("Bring it back");
  expect(session()).toEqual(other);
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("There is no cancelled focus block to bring back.");
  expect(root.querySelector(".intent")?.textContent).toBe("Other");
});

it("offers nothing for a block whose own time is up, a finished one, or one it cannot read", () => {
  const at = (ms: number) => new Date(START + ms).toISOString();
  const s = { title: "A", status: "cancelled", startedAt: at(0), endsAt: at(15 * MIN), completedAt: at(14 * MIN) };
  expect(bringBackOf(s, START + 14.5 * MIN)).toEqual({ title: "A", was: "active", until: START + 15 * MIN });
  expect(bringBackOf(s, START + 15 * MIN)).toBeNull();
  expect(bringBackOf({ ...s, status: "completed" }, START + 14.5 * MIN)).toBeNull();
  expect(bringBackOf({ ...s, completedAt: "never" }, START + 14.5 * MIN)).toBeNull();
  expect(bringBackOf(undefined, START)).toBeNull();
});
