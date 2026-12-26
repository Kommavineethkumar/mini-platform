// @vitest-environment happy-dom
// The window's own dates go by "Where you are" (Settings, General), like the dates in every app.
import { h, render } from "preact";
import { installHome } from "@mini/types/homeBoot";
import { homeOf } from "@mini/types/region";
import { expect, it } from "vitest";
import { appUpdateFacts } from "../frame/AppUpdateBand";
import { type SortPart, todoWords } from "../frame/palette/sortRead";
import { Preview } from "../pages/onboarding/Preview";
import { snoozeLabel } from "./sidebarModel";

const now = new Date(2026, 11, 24, 11, 20).getTime(), day = (y: number, m: number, d: number, hour = 0) => new Date(y, m - 1, d, hour).getTime();
const part = (title: string, on: number): SortPart => ({ kind: "todo", title, text: title, sure: true, day: on } as unknown as SortPart);
function said(country: string): string[] {
  installHome(globalThis, homeOf({ country }));
  const host = document.body.appendChild(document.createElement("div"));
  render(h(Preview, { view: "home", apps: [], name: "Studio", now: new Date(now) }), host);
  const setup = host.querySelector("small")?.textContent ?? "";
  render(null, host);
  host.remove();
  return [
    appUpdateFacts({ published: "2026-11-02T10:00:00Z", prerelease: true }), snoozeLabel(day(2027, 1, 12, 9), now), snoozeLabel(day(2027, 1, 12, 16), now),
    todoWords(part("Pay rent", day(2026, 12, 25)), now), todoWords(part("Renew it", day(2027, 9, 1)), now), todoWords(part("Read the 3 May report", day(2026, 12, 25)), now), setup,
  ];
}

it("puts the day first in India and the month first in the United States", () => {
  expect(said("IN")).toEqual(["Released 2 Nov 2026 · pre-release", "12 Jan", "12 Jan 16:00", "Pay rent 25 Dec", "Renew it 1 Sep 2027", "25 Dec: Read the 3 May report", "Thursday 24 December"]);
  expect(said("US")).toEqual(["Released Nov 2, 2026 · pre-release", "Jan 12", "Jan 12 16:00", "Pay rent Dec 25", "Renew it Sep 1, 2027", "Dec 25: Read the 3 May report", "Thursday, December 24"]);
});
