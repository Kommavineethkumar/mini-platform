// @vitest-environment happy-dom
// A row of People for somebody whose hours say "here" while they said they are away: the time stays, and nobody is called here.
import { h, render } from "preact";
import { expect, it, vi } from "vitest";

vi.mock("./session", () => ({ useSession: () => ({}) }));
const { TimeCell } = await import("./sections/ProfileCard");

it("says Away in place of working hours, for that person alone", () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone, now = new Date(2026, 5, 8, 10).getTime(), root = document.createElement("div");
  const profile = { userId: "ben", about: "", help: [], languages: [], zone, notedZone: null, hours: { from: 540, to: 1080 }, updatedAt: 1, canSetHours: false };
  const away = (userId: string) => [{ id: "a", userId, name: "Ben", note: "", cover: null, from: "2026-06-08", until: "2026-06-12", fromNoon: false, untilNoon: false }];
  render(h(TimeCell, { profile, now, self: false, away: away("acct/ben") }), root);
  expect(root.querySelector(".pt-prof-dot")?.textContent).toBe("Away");
  render(h(TimeCell, { profile, now, self: false, away: away("mia") }), root);
  expect(root.querySelector(".pt-prof-dot")?.textContent).toBe("Working hours");
});
