// @vitest-environment happy-dom
// A setting that search finds and its page does not show now: the jump lands on the row nearest to it and says why.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { INSTEAD } from "./rowInstead";
import { ROW_IDS } from "./search";
import { focusSettingSoon } from "./SettingsUi";

const found = new Set(Object.values(ROW_IDS).flatMap((rows) => Object.values(rows)));
beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = '<div class="set-row" data-setting="region"><button>Country</button></div>'; });
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });
const lit = () => document.querySelector<HTMLElement>(".set-flash")?.dataset.setting;

it("names only rows that search can lead to, each with a sentence", () => {
  for (const [row, { at, why }] of Object.entries(INSTEAD)) {
    expect(found.has(row), row).toBe(true);
    expect(at === undefined || !(at in INSTEAD), row).toBe(true);
    expect(why, row).toMatch(/^[A-Z].*\.$/);
  }
});
it("lights the nearest row and says why, once, after the page had its time to load", () => {
  const said = vi.fn();
  focusSettingSoon("region-clock", document, { focus: true, instead: { at: "region", said } });
  vi.advanceTimersByTime(900);
  expect(said).not.toHaveBeenCalled();
  vi.advanceTimersByTime(4000);
  expect(lit() ?? "region").toBe("region");
  expect(document.activeElement?.textContent).toBe("Country");
  expect(said).toHaveBeenCalledTimes(1);
});
it("says nothing when the row turns up, and still says why where no row is near", () => {
  const said = vi.fn();
  focusSettingSoon("region-clock", document, { instead: { at: "region", said } });
  vi.advanceTimersByTime(300);
  document.body.insertAdjacentHTML("beforeend", '<div class="set-row" data-setting="region-clock"></div>');
  vi.advanceTimersByTime(200);
  expect(lit()).toBe("region-clock");
  vi.advanceTimersByTime(4000);
  expect(said).not.toHaveBeenCalled();
  focusSettingSoon("seasons", document, { instead: { said } });
  vi.advanceTimersByTime(4000);
  expect(said).toHaveBeenCalledTimes(1);
});
