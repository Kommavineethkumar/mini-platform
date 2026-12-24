// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { AgentPlanComparison } from "../src/AgentPlanComparison";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
async function click(label: string) {
  const b = button(label);
  if (!b) throw new Error(`Missing ${label} button`);
  await act(() => { b.click(); });
}

it("announces the exact changed-line totals in the same status as the pending read", async () => {
  let finish: (pair: readonly [string, string]) => void = () => {};
  const load = vi.fn(() => new Promise<readonly [string, string]>(resolve => { finish = resolve; }));
  await act(() => render(<AgentPlanComparison from={2} to={3} current={() => true} load={load} />, root));
  await click("Compare versions 2 and 3");
  const status = root.querySelector('[role="status"]');
  expect(status?.textContent).toBe("Checking both published plans…");
  expect(root.querySelector('[aria-label="Added lines in version 3"]')).toBeNull();
  await act(async () => finish(["Keep\nFirst owner", "Keep\nOther owner\nCheck coverage"]));
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Added lines in version 3"]')).not.toBeNull());
  expect(root.querySelector('[role="status"]')).toBe(status);
  expect(status?.textContent).toBe("2 lines added, 1 line removed.");
  expect(root.querySelector('[aria-label="Added lines in version 3"]')?.textContent).toContain("Check coverage");
  expect(root.querySelector('[aria-label="Removed lines in version 2"]')?.textContent).toContain("First owner");
  expect(load).toHaveBeenCalledTimes(1);
});

it.each([
  ["same plan", "Same words", "Same words", "The published plan text is unchanged."],
  ["large plan", "x".repeat(24_001), "Different words", "These plans are too long for a line comparison. Read both published plans above."],
] as const)("does not present line totals for a %s", async (_label, before, after, message) => {
  const load = vi.fn(async () => [before, after] as const);
  await act(() => render(<AgentPlanComparison from={2} to={3} current={() => true} load={load} />, root));
  await click("Compare versions 2 and 3");
  expect(root.querySelector('[role="status"]')?.textContent).toBe(message);
  expect(root.querySelector('[aria-label^="Added lines"]')).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
});

it("retries the same plan pair without showing any partial comparison", async () => {
  const load = vi.fn<() => Promise<readonly [string, string]>>()
    .mockRejectedValueOnce(new Error("Fixture could not read the later plan"))
    .mockResolvedValueOnce(["Keep\nOriginal owner", "Keep\nNew owner"]);
  await act(() => render(<AgentPlanComparison from={2} to={3} current={() => true} load={load} />, root));
  await click("Compare versions 2 and 3");
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
  expect(root.textContent).not.toContain("Original owner");
  expect(root.textContent).not.toContain("New owner");
  expect(root.querySelector('[role="status"]:not([hidden])')).toBeNull();

  expect(button("Retry comparison")).toBeDefined();
  await click("Retry comparison");
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Added lines in version 3"]')?.textContent ?? "").toContain("New owner"));
  expect(root.querySelector('[aria-label="Removed lines in version 2"]')?.textContent).toContain("Original owner");
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});

it("does not show a late comparison if you close while retrying", async () => {
  let finish!: (pair: readonly [string, string]) => void;
  const load = vi.fn<() => Promise<readonly [string, string]>>()
    .mockRejectedValueOnce(new Error("Fixture could not read either plan"))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(() => render(<AgentPlanComparison from={1} to={2} current={() => true} load={load} />, root));
  await click("Compare versions 1 and 2");
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
  await click("Retry comparison");
  expect(button("Retry comparison")).toBeUndefined();
  await click("Close plan comparison");
  await act(() => finish(["Old plan", "Later plan"]));
  expect(button("Compare versions 1 and 2")).toBeDefined();
  expect(root.textContent).not.toContain("Later plan");
  expect(root.querySelector('[role="status"]')).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});

it("moves focus into the comparison and returns it on explicit close", async () => {
  const load = vi.fn<() => Promise<readonly [string, string]>>().mockResolvedValue(["Original", "Revised"]);
  await act(() => render(<AgentPlanComparison from={2} to={3} current={() => true} load={load} />, root));
  button("Compare versions 2 and 3")?.focus();
  await click("Compare versions 2 and 3");
  const panel = root.querySelector('[aria-label="Plan comparison: versions 2 and 3"]');
  expect(panel).not.toBeNull();
  expect(document.activeElement).toBe(panel);
  await click("Close plan comparison");
  expect(document.activeElement).toBe(button("Compare versions 2 and 3"));
});

it("does not take focus from elsewhere when returning to the window clears the comparison", async () => {
  const load = vi.fn<() => Promise<readonly [string, string]>>().mockResolvedValue(["Original", "Revised"]);
  await act(() => render(<><button type="button">Other action</button><AgentPlanComparison from={2} to={3} current={() => true} load={load} /></>, root));
  await click("Compare versions 2 and 3");
  const other = button("Other action");
  other?.focus();
  await act(() => { window.dispatchEvent(new Event("focus")); });
  expect(button("Compare versions 2 and 3")).toBeDefined();
  expect(document.activeElement).toBe(other);
});

it("ignores a retry from the comparison just closed and still allows an explicit reopen", async () => {
  const load = vi.fn<() => Promise<readonly [string, string]>>()
    .mockRejectedValueOnce(new Error("Fixture cannot confirm these plans"))
    .mockResolvedValue(["Original plan", "Replacement plan"]);
  await act(() => render(<AgentPlanComparison from={2} to={3} current={() => true} load={load} />, root));
  await click("Compare versions 2 and 3");
  await vi.waitFor(() => expect(button("Retry comparison")).toBeDefined());
  const oldRetry = button("Retry comparison");
  const close = button("Close plan comparison");
  if (!oldRetry || !close) throw new Error("Expected both comparison controls");
  await act(() => {
    close.click();
    oldRetry.click();
  });
  expect(load).toHaveBeenCalledTimes(1);
  expect(button("Compare versions 2 and 3")).toBeDefined();
  expect(root.textContent).not.toContain("Replacement plan");
  await click("Compare versions 2 and 3");
  await vi.waitFor(() => expect(root.textContent).toContain("Replacement plan"));
  expect(load).toHaveBeenCalledTimes(2);
});
