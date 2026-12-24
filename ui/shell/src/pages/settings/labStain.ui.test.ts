// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainStats } from "@mini/types";
import { api } from "../../api/client";
import { StainHealth, stainHealthLines, vouchSpeedWords } from "./LabStain";

const stats = (over: Partial<StainStats> = {}): StainStats => ({ days: 30, stained: 0, allowed: 0, denied: 0, vouched: 0, vouchShare: null, medianVouchMs: null, theatre: false, ...over });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

it("says the counts in plain sentences, and the warning only when it reads as theatre", () => {
  expect(stainHealthLines(stats())).toEqual(["No request has tried to send web text yet."]);
  expect(stainHealthLines(stats({ stained: 12, allowed: 8, denied: 2, vouched: 3, vouchShare: 0.3, medianVouchMs: 4200 }))).toEqual([
    "Last 30 days: 12 requests to send web text, 3 you said were fine. A typical answer took 4 seconds.",
  ]);
  expect(stainHealthLines(stats({ stained: 1, allowed: 1 }))).toEqual(["Last 30 days: 1 request to send web text, 0 you said were fine."]);
  expect(stainHealthLines(stats({ stained: 9, allowed: 6, vouched: 5, medianVouchMs: 700, theatre: true }))).toEqual([
    "Last 30 days: 9 requests to send web text, 5 you said were fine. A typical answer took under a second.",
    "Your answers are coming fast or often, so the check may have become a habit.",
  ]);
  expect(vouchSpeedWords(1400)).toBe("1 second");
  for (const line of stainHealthLines(stats({ stained: 9, vouched: 5, medianVouchMs: 700, theatre: true }))) expect(line).not.toMatch(/—/);
});

it("never rounds a median up past the two seconds the warning is about", () => {
  // The host calls it theatre under 2000 ms; the line beside that warning must not say "2 seconds".
  expect(vouchSpeedWords(1999)).toBe("1 second");
  expect(vouchSpeedWords(1500)).toBe("1 second");
  expect(vouchSpeedWords(2000)).toBe("2 seconds");
  expect(vouchSpeedWords(999)).toBe("under a second");
  expect(stainHealthLines(stats({ stained: 6, allowed: 5, vouched: 5, medianVouchMs: 1900, theatre: true }))[0]).toBe(
    "Last 30 days: 6 requests to send web text, 5 you said were fine. A typical answer took 1 second.",
  );
});

it("shows one quiet line from the host, and the calm warning when the host says theatre", async () => {
  const get = vi.spyOn(api, "stainStats").mockResolvedValue(stats({ stained: 4, allowed: 3, denied: 1, vouched: 2, vouchShare: 0.5, medianVouchMs: 1200, theatre: true }));
  act(() => render(h(StainHealth, {}), root));
  await flush();
  expect(get).toHaveBeenCalledTimes(1);
  const note = root.querySelector('[aria-label="Requests to send web text"]');
  expect(note?.textContent).toContain("Last 30 days: 4 requests to send web text, 2 you said were fine. A typical answer took 1 second.");
  expect(root.querySelector("[data-stain-theatre]")?.textContent).toBe("Your answers are coming fast or often, so the check may have become a habit.");
});

it("says nothing when the host has no counts to give", async () => {
  vi.spyOn(api, "stainStats").mockResolvedValue(null);
  act(() => render(h(StainHealth, {}), root));
  await flush();
  expect(root.querySelector("[data-stain-health]")).toBeNull();
  vi.spyOn(api, "stainStats").mockRejectedValue(new Error("down"));
  act(() => render(null, root));
  act(() => render(h(StainHealth, {}), root));
  await flush();
  expect(root.querySelector("[data-stain-health]")).toBeNull();
});
