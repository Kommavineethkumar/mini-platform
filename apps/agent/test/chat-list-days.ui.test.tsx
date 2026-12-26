// @vitest-environment happy-dom
// The chat list: what waits on the person first, then the days in words, and a word for a chat that failed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConvList } from "../src/ui/Chat";
import { chatDays } from "../src/ui/chatDays";
import type { Controller, UiState } from "../src/ui/controller";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

const DAY = 86_400_000;
const noon = () => new Date().setHours(12, 0, 0, 0);
const show = (convs: Partial<UiState["convs"][number]>[]) => {
  const s = { convs, sessions: {}, runs: {}, search: { query: "", hits: null } } as unknown as UiState;
  const c = { mini: {}, get state() { return s; }, runSearch: async () => undefined } as unknown as Controller;
  return act(() => render(<ConvList c={c} s={s} />, root));
};
/** Each heading with the titles under it, as read down the list. */
const read = () => [...root.querySelectorAll(".list-head, .conv-open .t")].map((n) => (n.classList.contains("list-head") ? `# ${n.querySelector(".mini-sh-t")?.textContent}` : n.textContent));
const status = (title: string) => [...root.querySelectorAll(".conv-open")].find((b) => b.querySelector(".t")?.textContent === title)?.querySelector(".status");

it("puts chats under days in words, counted by the calendar", () => {
  const now = noon();
  const at = (days: number) => ({ updatedAt: now - days * DAY });
  expect(chatDays([at(-1), at(0), at(1), at(2), at(7), at(8), at(30), at(31)], now).map((g) => [g.title, g.list.length]))
    .toEqual([["Today", 2], ["Yesterday", 1], ["Last 7 days", 2], ["Earlier", 3]]);
  // Late last night is yesterday, though it is only some hours ago.
  const early = new Date(now).setHours(1, 0, 0, 0);
  expect(chatDays([{ updatedAt: early - 2 * 3_600_000 }], early)[0]?.title).toBe("Yesterday");
});

it("lists a chat that waits on the person first, however old, and once", async () => {
  const now = noon();
  await show([
    { id: "a", title: "Trip", updatedAt: now },
    { id: "b", title: "Bills", updatedAt: now - DAY },
    { id: "p", title: "House", updatedAt: now - 3 * DAY, pinned: true },
    { id: "w", title: "Photos", updatedAt: now - 90 * DAY, pinned: true, lastStatus: "waiting" },
  ]);
  expect(read()).toEqual(["# Needs you", "Photos", "House", "# Today", "Trip", "# Yesterday", "Bills"]);
  // What the heading says leaves the row's room to its title; a screen reader still hears it.
  expect(status("Photos")?.className).toContain("visually-hidden");
  expect(status("Photos")?.textContent).toBe("Needs you");
  expect(status("Bills")?.className).toContain("visually-hidden");
  expect(status("Trip")?.className).not.toContain("visually-hidden");
});

it("says the date of a chat from before the last week, which its heading does not", async () => {
  await show([{ id: "a", title: "Trip", updatedAt: noon() - 3 * DAY }, { id: "b", title: "Bills", updatedAt: noon() - 40 * DAY }]);
  expect(read()).toEqual(["# Last 7 days", "Trip", "# Earlier", "Bills"]);
  expect(status("Trip")?.className).toContain("visually-hidden");
  expect(status("Bills")?.className).not.toContain("visually-hidden");
});

it("says in a word that a chat failed, with one mark and not two", async () => {
  await show([{ id: "f", title: "Dentist", updatedAt: noon() - DAY, lastStatus: "error", unread: true }]);
  expect(status("Dentist")?.textContent).toBe("Failed");
  expect(status("Dentist")?.className).not.toContain("visually-hidden");
  expect(root.querySelectorAll(".row .ag-status-dot, .row .ubadge")).toHaveLength(1);
});

it("names the weekday for the night before last, not Yesterday", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 24, 9));
  await show([{ id: "a", title: "Trip", updatedAt: new Date(2026, 11, 22, 23).getTime() }]);
  expect(read()).toEqual(["# Last 7 days", "Trip"]);
  expect(status("Trip")?.textContent).toBe(new Date(2026, 11, 22).toLocaleDateString(undefined, { weekday: "long" }));
});

it("gives a chat of an earlier year its year, so it is not taken for last month's", async () => {
  const last = new Date(new Date().getFullYear() - 1, 0, 19, 12).getTime();
  await show([{ id: "a", title: "Trip", updatedAt: last }]);
  const said = status("Trip")?.querySelector("span");
  expect(said?.textContent).toBe(new Date(last).toLocaleDateString(undefined, { month: "short", year: "numeric" }));
  expect(said?.title).toBe(new Date(last).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
});
