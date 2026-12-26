// @vitest-environment happy-dom
// Settings › Vault: a value that was shown says when it is about to hide itself, and does.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { vaultLocked } from "../../state";
import { must } from "../../testSupport";
import { Vault } from "./Vault";
import { hidesIn } from "./vaultLogic";

let root: HTMLElement;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const line = () => root.querySelector(".vault-hides")?.firstChild?.textContent;
const said = () => root.querySelector('.vault-hides [role="status"]')?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vaultLocked.value = false;
  vi.spyOn(api, "vaultStatus").mockResolvedValue({ initialized: true, locked: false, itemCount: 1 });
  vi.spyOn(api, "vaultItems").mockResolvedValue([{ id: "v1", kind: "login", title: "figma.com", username: "mia", createdAt: 1, updatedAt: 1 }]);
  vi.spyOn(api, "vaultReveal").mockResolvedValue({ id: "v1", secret: "p4ss" } as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

it("counts down the last ten seconds, says so once, and hides", async () => {
  act(() => render(h(Vault, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root)); await pass(20); await pass(20);
  act(() => must(button("Show"), "Show").click()); await pass(0);
  expect(root.textContent).toContain("p4ss");
  expect(line()).toBe("Hides itself after 30 seconds.");
  expect(said()).toBe("");
  await pass(21_000);
  expect(line()).toBe("Hides itself in 9 seconds.");
  const once = said();
  expect(once).toBe("The value hides itself in a few seconds.");
  await pass(8_000);
  expect(line()).toBe("Hides itself in 1 second.");
  expect(said()).toBe(once);
  await pass(1_000);
  expect(root.textContent).not.toContain("p4ss");
  expect(button("Show")).toBeDefined();
});

it("starts again when the value is shown again", async () => {
  act(() => render(h(Vault, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root)); await pass(20); await pass(20);
  act(() => must(button("Show"), "Show").click()); await pass(25_000);
  act(() => must(button("Hide"), "Hide").click()); await pass(0);
  act(() => must(button("Show"), "Show").click()); await pass(0);
  expect(line()).toBe("Hides itself after 30 seconds.");
  await pass(15_000);
  expect(root.textContent).toContain("p4ss");
});

it("has whole seconds, and never none", () => {
  expect(hidesIn(30_000, 0)).toBeUndefined();
  expect(hidesIn(30_000, 20_000)).toBe(10);
  expect(hidesIn(30_000, 29_500)).toBe(1);
  expect(hidesIn(30_000, 31_000)).toBe(1);
});
