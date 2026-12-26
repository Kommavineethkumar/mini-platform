// @vitest-environment happy-dom
// Copy name in an app's menu says whether it worked: the menu closes on the press, so without a message nothing shows.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectInfo } from "../src/core/persist";

const copyText = vi.fn(async (_text: string) => true);
vi.mock("@mini/kit/src/copyText", () => ({ copyText }));
const { StartScreen } = await import("../src/ui/StartScreen");

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); copyText.mockClear(); });
afterEach(() => { render(null, root); root.remove(); });

const apps: ProjectInfo[] = [{ id: "a", name: "Habit tracker", blueprint: "quick", updatedAt: 1 }];
const copyTheName = async () => {
  await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps, onDuplicateApp: vi.fn() }), root); });
  await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="More for Habit tracker"]')?.click(); });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.includes("Copy name"));
  await act(async () => { item?.click(); });
};

it("says the name was copied", async () => {
  await copyTheName();
  expect(copyText).toHaveBeenCalledWith("Habit tracker");
  expect(document.body.textContent).toContain("Copied “Habit tracker”");
});

it("says so when the clipboard refuses", async () => {
  copyText.mockResolvedValueOnce(false);
  await copyTheName();
  expect(document.body.textContent).toContain("Couldn’t copy the name");
});
