// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dateLabel, hourLabel, nowLabel } from "./sidebarModel";
import { chooseRegion, guessRegion, region, regionOfLanguage, settleRegion } from "./region";

const saved = vi.fn();
const real = { DateTimeFormat: Intl.DateTimeFormat, NumberFormat: Intl.NumberFormat }, date = Date.prototype.toLocaleDateString;
const kept = () => JSON.parse(localStorage.getItem("mini.region") ?? "null");
beforeEach(() => { localStorage.clear(); saved.mockReset(); region.value = null; });
afterEach(() => { Object.assign(Intl, real); Date.prototype.toLocaleDateString = date; delete (globalThis as { miniHome?: unknown }).miniHome; });

describe("where the person is, in the shell", () => {
  it("guesses from the languages, and from the time zone where the computer was left in American English", () => {
    expect([guessRegion(["en-US"], "Asia/Kolkata"), guessRegion(["ja"], "Asia/Tokyo"), guessRegion(["pt-BR"], "Europe/Berlin"), guessRegion(["en"], "UTC")]).toEqual([{ country: "IN" }, { country: "JP" }, { country: "BR" }, null]);
  });
  it("keeps the guess of a first run, so that a journey changes nothing later", () => {
    region.value = { country: "IN" };
    settleRegion(null, true, saved);
    expect([region.value, kept()]).toEqual([{ country: "IN" }, { country: "IN" }]);
    expect(saved).toHaveBeenCalledWith({ country: "IN" });
  });
  it("lets the kept choice win, also on a first run and over what this window had", () => {
    region.value = { country: "IN" };
    settleRegion({ country: "DE", clock: 12 }, true, saved);
    expect([region.value, kept()]).toEqual([{ country: "DE", clock: 12 }, { country: "DE", clock: 12 }]);
    expect(saved).not.toHaveBeenCalled();
  });
  it("never turns a Mini in use to the time zone's country, and keeps nothing for it", () => {
    region.value = { country: "DE" };
    settleRegion(undefined, false, saved);
    expect([region.value, kept()]).toEqual([null, null]);
    expect(saved).not.toHaveBeenCalled();
    expect([regionOfLanguage("en-US"), regionOfLanguage("en-IN"), regionOfLanguage("ja-JP"), regionOfLanguage("de")]).toEqual([null, null, { country: "JP" }, { country: "DE" }]);
  });
  it("follows a choice at once", () => {
    chooseRegion({ country: "DE" });
    expect([new Date(2026, 2, 5).toLocaleDateString(), kept()]).toEqual(["05/03/2026", { country: "DE" }]);
  });
});

it("gives the sidebar the country's clock and order of a date", () => {
  const t = new Date(2026, 11, 24, 16, 5).getTime();
  chooseRegion({ country: "US" });
  expect([hourLabel(t), nowLabel(t), dateLabel(t)]).toEqual(["4 PM", "4:05", "Thursday, December 24"]);
  chooseRegion({ country: "BR" });
  expect([hourLabel(t), nowLabel(t), dateLabel(t).replace(",", "")]).toEqual(["16:00", "16:05", "Thursday 24 December"]);
});
