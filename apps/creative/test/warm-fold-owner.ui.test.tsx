// @vitest-environment happy-dom
// A current result's local presentation must follow the person's fold choice and the visible landing receipt.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WarmPanel } from "../src/WarmPanel";
import type { Warmup } from "../src/warmup";

vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: { settings: {} } }));

const ME = { id: "fixture-viewer", name: "Fixture viewer" };
const action = vi.fn();
let root: HTMLDivElement;
let warm: Warmup;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(1_700_000_000_000);
  root = document.body.appendChild(document.createElement("div"));
  const now = Date.now();
  warm = { t: "warmup", key: "fixturekey", game: "pair", ask: "A fictional choice", options: ["First", "Second"], starts: now - 40_000, ends: now - 10_000, by: ME, at: now - 40_000 };
  action.mockClear();
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.useRealTimers();
  expect(action).not.toHaveBeenCalled();
});

async function draw(landed: boolean) {
  const current = landed ? { ...warm, landed: true as const } : warm;
  await act(() => {
    render(<WarmPanel warm={current} answers={[]} me={ME.id} kind="brainstorm" canRun={false} readonly
      onAnswer={action} onIdea={action} onFinish={action} onLand={action} onClose={action} />, root);
  });
}
function panel() {
  const el = root.querySelector(".warm");
  if (!el) throw new Error("Missing warm-up");
  return el;
}
const flying = () => root.querySelector<HTMLElement>(".warm-fly");
const folded = () => panel().classList.contains("folded");
async function foldButton(label: string) {
  const b = panel().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!b) throw new Error(`Missing ${label}`);
  await act(() => { b.click(); });
}
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

it.each(["animation", "timeout"] as const)("keeps the reopened result open after an explicit fold choice: %s", async (completion) => {
  await draw(false);
  await draw(true);
  const flight = flying();
  expect(flight).not.toBeNull();
  expect(folded()).toBe(false);
  await foldButton("Fold the warm-up");
  expect(folded()).toBe(true);
  await foldButton("Show the warm-up");
  expect(folded()).toBe(false);
  if (completion === "animation") await act(() => { flight?.dispatchEvent(new Event("animationend", { bubbles: true })); });
  else await advance(1700);
  expect(flying()).toBeNull();
  expect(folded()).toBe(false);
  expect(panel().querySelector(".warm-summary")).toBeNull();
  expect(panel().querySelector(".warm-ask")?.textContent).toBe("A fictional choice");
});

it("retires a folded summary when its current landing receipt disappears", async () => {
  await draw(true);
  expect(folded()).toBe(true);
  expect(panel().querySelector(".warm-summary")?.textContent).toContain("On the board");
  await draw(false);
  expect(folded()).toBe(false);
  expect(panel().querySelector(".warm-summary")).toBeNull();
  expect(panel().querySelector(".warm-fold")?.getAttribute("aria-hidden")).not.toBe("true");
  expect(panel().querySelector(".warm-landed")?.textContent).toBe("The result goes on the board in a moment.");
});

it("retires a withdrawn flight; the replacement landing still folds on its own timer", async () => {
  await draw(false);
  await draw(true);
  const old = flying();
  expect(old).not.toBeNull();
  await advance(1000);
  await draw(false);
  expect(flying()).toBeNull();
  expect(folded()).toBe(false);
  await draw(true);
  expect(flying()).not.toBeNull();
  expect(flying()).not.toBe(old);
  await act(() => { old?.dispatchEvent(new Event("animationend", { bubbles: true })); });
  await advance(700);
  expect(folded()).toBe(false);
  await advance(1000);
  expect(folded()).toBe(true);
  expect(flying()).toBeNull();
  expect(panel().querySelector(".warm-summary")?.textContent).toContain("On the board");
});
