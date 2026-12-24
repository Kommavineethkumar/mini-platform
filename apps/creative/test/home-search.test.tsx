// @vitest-environment happy-dom
// A long list of sessions offers one quiet search: it filters by title, keeps the sections, says plainly when nothing
// matches, and a row that a search hid comes back without playing its arrival again.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { filterSessions, listSessions, SEARCH_FROM, sessionCount, type Entry, type SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const amy = { id: "amy", name: "Amy Lee" };
const at = (i: number) => NOW - 1_000_000 + i;
const row = (id: string, title: string, o: Partial<SessionInfo> = {}): Entry<SessionInfo> => ({ id, value: { title, kind: "meeting", by: amy, at: at(0), ...o } });

/** Twenty past sessions "Session 0" to "Session 19", one on now and one coming up. */
const many = (n = 20): Entry<SessionInfo>[] => [
  row("live", "Design standup", { starts: NOW - HOUR / 4, ends: NOW + HOUR / 4 }),
  row("soon", "Design review", { kind: "review", starts: NOW + HOUR, ends: NOW + 2 * HOUR }),
  ...Array.from({ length: n }, (_, i) => row(`s${String(i).padStart(2, "0")}`, `Session ${i}`, { at: at(i) })),
];

describe("filterSessions", () => {
  const list = listSessions([...many(3), row("cafe", "Café plans", { at: at(9) })], NOW);

  it("keeps the list as it is for an empty or blank query", () => {
    expect(filterSessions(list, "")).toBe(list);
    expect(filterSessions(list, "   ")).toBe(list);
  });

  it("keeps rows whose title holds every word, in any order and case, within their sections", () => {
    const out = filterSessions(list, "DESIGN");
    expect(out.now.map((r) => r.session)).toEqual(["live"]);
    expect(out.next.map((r) => r.session)).toEqual(["soon"]);
    expect(out.earlier).toEqual([]);
    expect(filterSessions(list, "review design").next.map((r) => r.session)).toEqual(["soon"]);
    expect(sessionCount(filterSessions(list, "design standup review"))).toBe(0);
  });

  it("keeps the order of the list and ignores accents and extra spaces", () => {
    expect(filterSessions(list, "session").earlier.map((r) => r.session)).toEqual(list.earlier.filter((r) => r.title.startsWith("Session")).map((r) => r.session));
    expect(filterSessions(list, "  cafe   PLANS ").earlier.map((r) => r.session)).toEqual(["cafe"]);
  });

  it("counts the rows across sections", () => {
    expect(sessionCount(list)).toBe(6);
  });
});

let root: HTMLDivElement;
let clock: number;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  clock = NOW;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update: vi.fn(async () => {}), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
function show(rows: Entry<SessionInfo>[]) {
  const state = { entries: rows, peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  return act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={() => {}} />, root));
}

const search = () => root.querySelector<HTMLInputElement>('search input');
const type = (text: string) => act(() => { const i = search() as HTMLInputElement; i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
const titles = (label: string) => [...root.querySelectorAll(`section[aria-label="${label}"] .session-open .t`)].map((t) => t.textContent);
const button = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const key = (k: string, target: EventTarget = document.body) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

it("offers no search on a short list, and one once the list is longer than eight", async () => {
  await show(many(SEARCH_FROM - 2));
  expect(sessionCount(listSessions(many(SEARCH_FROM - 2), NOW))).toBe(SEARCH_FROM);
  expect(search()).toBeNull();
  await show(many(SEARCH_FROM - 1));
  expect(search()?.getAttribute("aria-label")).toBe("Search sessions");
});

it("filters rows by title as the person types, keeping On now, Coming up and Earlier", async () => {
  await show(many());
  await type("design");
  expect(titles("On now")).toEqual(["Design standup"]);
  expect(titles("Coming up")).toEqual(["Design review"]);
  expect(root.querySelector('section[aria-label="Earlier"]')).toBeNull();
  await type("session 1");
  expect(root.querySelector('section[aria-label="On now"]')).toBeNull();
  // "Session 1" and "Session 10" to "Session 19": eleven rows, shown in full past the cap of eight.
  expect(titles("Earlier")).toHaveLength(11);
  expect(button("Show 3 more")).toBeUndefined();
  expect(root.querySelector('search [aria-live]')?.textContent).toBe("11 of 22 sessions match");
  expect(root.querySelector("search .search-count")).not.toBeNull();
});

it("keeps the cap while a search still leaves a long list", async () => {
  await show(many(30));
  await type("session");
  expect(titles("Earlier")).toHaveLength(8);
  expect(button("Show 22 more")).toBeTruthy();
});

it("says plainly when nothing matches and clears the search from there", async () => {
  await show(many());
  await type("budget");
  expect(root.querySelector(".no-match")?.textContent).toContain("No sessions match");
  expect(root.textContent).not.toContain("No sessions yet");
  expect(root.textContent).not.toContain("!");
  const clears = [...root.querySelectorAll<HTMLElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === "Clear search");
  expect(clears).toHaveLength(2);
  await act(() => { (root.querySelector(".no-match button") as HTMLElement).click(); });
  expect(search()?.value).toBe("");
  expect(document.activeElement).toBe(search());
  expect(root.querySelector(".no-match")).toBeNull();
  expect(titles("Earlier")).toHaveLength(8);
});

it("clears the search with Escape", async () => {
  await show(many());
  await type("design");
  await key("Escape", search() as HTMLInputElement);
  expect(search()?.value).toBe("");
  expect(titles("Earlier")).toHaveLength(8);
});

it("goes to the search on / when nothing else is being typed in", async () => {
  await show(many());
  (document.activeElement as HTMLElement | null)?.blur?.();
  await key("/");
  expect(document.activeElement).toBe(search());
  const title = root.querySelector<HTMLInputElement>('form.new input') as HTMLInputElement;
  title.focus();
  await key("/", title);
  expect(document.activeElement).toBe(title);
});

it("plays the arrival only for rows new to the list, not for rows a search brings back", async () => {
  const rows = many();
  await show(rows);
  expect(root.querySelector('section[aria-label="On now"] .session-row')?.classList.contains("arrive")).toBe(true);
  clock += 2_000;
  await type("session");
  expect(root.querySelector('section[aria-label="On now"]')).toBeNull();
  await type("");
  const back = root.querySelector('section[aria-label="On now"] .session-row') as HTMLElement;
  expect(back.classList.contains("arrive")).toBe(false);
  expect(root.querySelectorAll(".session-row.arrive")).toHaveLength(0);
  // A session someone else starts now is new to the list, and arrives.
  await show([row("fresh", "Fresh idea", { at: clock }), ...rows]);
  const arrived = [...root.querySelectorAll(".session-row.arrive .t")].map((t) => t.textContent);
  expect(arrived).toEqual(["Fresh idea"]);
});

it("shows a / key hint in the empty search, and each section's count beside its name", async () => {
  await show(many());
  expect(root.querySelector("search .search-key")?.textContent).toBe("/");
  expect(root.querySelector('section[aria-label="Earlier"] .section-count')?.textContent).toBe("20");
  await type("session 1");
  expect(root.querySelector("search .search-key")).toBeNull();
  expect(root.querySelector('section[aria-label="Earlier"] .section-count')?.textContent).toBe("11");
});

it("narrows the list to one kind with the chips beside the search, and All brings every kind back", async () => {
  await show(many());
  const chip = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(".filter-chip")].find((b) => b.textContent?.startsWith(name));
  expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
  expect(chip("All")?.querySelector(".n")?.textContent).toBe("22");
  await act(() => chip("Review")?.click());
  expect(chip("Review")?.getAttribute("aria-pressed")).toBe("true");
  expect(titles("Coming up")).toEqual(["Design review"]);
  expect(root.querySelector('section[aria-label="Earlier"]')).toBeNull();
  await act(() => chip("All")?.click());
  expect(titles("Earlier")).toHaveLength(8);
});

it("clears the words with Escape first, then the kind chip", async () => {
  await show(many());
  const chip = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(".filter-chip")].find((b) => b.textContent?.startsWith(name));
  await act(() => chip("Review")?.click());
  await type("design");
  await key("Escape", search() as HTMLInputElement);
  expect(search()?.value).toBe("");
  expect(chip("Review")?.getAttribute("aria-pressed")).toBe("true");
  await key("Escape", search() as HTMLInputElement);
  expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
});

it.each(["isComposing", "IME keyCode", "already handled"] as const)("does not clear the query or kind on an Escape owned by %s", async mode => {
  await show(many());
  const chip = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(".filter-chip")].find((b) => b.textContent?.startsWith(name));
  await act(() => chip("Review")?.click());
  await type("design");
  const input = search();
  if (!input) throw new Error("Missing session search");
  input.focus();
  const ownedEscape = () => {
    const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: mode === "isComposing" });
    if (mode === "IME keyCode") Object.defineProperty(e, "keyCode", { value: 229 });
    if (mode === "already handled") e.preventDefault();
    return e;
  };
  const handled = ownedEscape();
  await act(() => { input.dispatchEvent(handled); });
  expect(handled.defaultPrevented).toBe(mode === "already handled");
  expect(input.value).toBe("design");
  expect(chip("Review")?.getAttribute("aria-pressed")).toBe("true");
  expect(titles("Coming up")).toEqual(["Design review"]);
  expect(document.activeElement).toBe(input);
  await key("Escape", input);
  expect(input.value).toBe("");
  await act(() => { input.dispatchEvent(ownedEscape()); });
  expect(chip("Review")?.getAttribute("aria-pressed")).toBe("true");
  await key("Escape", input);
  expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
});

it.each(["owned activation", "newly edited search", "search owns focus", "parked pane"] as const)("focuses only the owned newly revealed session (%s)", async mode => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await show(many(20));
    const control = button("Show 12 more");
    const searchField = search();
    if (!control || !searchField) throw new Error("Missing reveal button or search field");
    const expected = () => root.querySelector('[data-session="s11"] .session-open');
    expect(expected()).toBeNull();
    if (mode === "search owns focus") searchField.focus();
    else control.focus();
    if (mode === "parked pane") vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await act(() => control.click());
    expect(titles("Earlier")).toHaveLength(20);
    if (mode === "owned activation") expect(document.activeElement).toBe(expected());
    if (mode === "newly edited search") {
      searchField.focus();
      await type("session 1");
      expect(titles("Earlier")).toHaveLength(11);
    }
    await act(() => { vi.advanceTimersByTime(1); });
    if (mode === "newly edited search" || mode === "search owns focus") expect(document.activeElement).toBe(searchField);
    if (mode === "parked pane") expect(document.activeElement).toBe(document.body);
    if (mode === "owned activation") expect(document.activeElement).toBe(expected());
    if (mode === "newly edited search") expect(searchField.value).toBe("session 1");
    expect(room.update).not.toHaveBeenCalled();
    expect(room.remove).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it.each(["all", "escape"])("keeps an active kind clearable as teammates shorten the list (%s)", async clear => {
  const rows = many(SEARCH_FROM - 1);
  await show(rows);
  const review = root.querySelector<HTMLButtonElement>('.filter-chip[data-kind="review"]');
  if (!review) throw new Error("Missing Review filter");
  review.focus();
  await act(() => review.click());
  expect(review.getAttribute("aria-pressed")).toBe("true");
  expect(titles("Coming up")).toEqual(["Design review"]);
  const short = rows.slice(0, -1);
  await show(short);
  expect(short).toHaveLength(SEARCH_FROM);
  expect(root.querySelector('.filter-chip[data-kind="review"]')).toBe(review);
  expect(document.activeElement).toBe(review);
  expect(root.querySelector("search [aria-live]")?.textContent).toBe("1 of 8 sessions match");
  expect(root.querySelector('section[aria-label="Earlier"]')).toBeNull();

  if (clear === "escape") await key("Escape", review);
  else {
    const all = root.querySelector<HTMLButtonElement>('.filter-chip:not([data-kind])');
    if (!all) throw new Error("Missing All filter");
    all.focus();
    await act(() => all.click());
  }
  expect(search()).toBeNull();
  expect(titles("On now")).toEqual(["Design standup"]);
  expect(titles("Coming up")).toEqual(["Design review"]);
  expect(titles("Earlier")).toHaveLength(SEARCH_FROM - 2);
  expect(document.activeElement).toBe(root.querySelector('[data-session="live"] .session-open'));
  expect(room.update).not.toHaveBeenCalled();
  expect(room.remove).not.toHaveBeenCalled();
});

describe("the Unfinished chip", () => {
  const chip = () => [...root.querySelectorAll<HTMLButtonElement>(".filter-chip")].find((b) => b.textContent?.startsWith("Unfinished"));
  const showLeft = (rows: Entry<SessionInfo>[], unfinished: string[], readOnly = false) => act(() => render(<Home room={room} onOpen={() => {}} now={NOW} error={null} unfinished={new Set(unfinished)}
    state={{ entries: rows, peers: [], status: "ready", readOnly } as unknown as CollabRoomState<SessionInfo, unknown>} />, root));

  it("shows only the sessions with a card not finished, with the search and the kind", async () => {
    await showLeft(many(), ["s03", "soon", "gone"]);
    expect(chip()?.textContent).toBe("Unfinished2");
    expect(chip()?.getAttribute("aria-pressed")).toBe("false");
    await act(() => { chip()?.click(); });
    expect([titles("Coming up"), titles("Earlier")]).toEqual([["Design review"], ["Session 3"]]);
    expect(root.querySelector("search [aria-live]")?.textContent).toBe("2 of 22 sessions match");
    await type("session");
    expect(titles("Earlier")).toEqual(["Session 3"]);
    expect(root.querySelector('section[aria-label="Coming up"]')).toBeNull();
    // Escape clears the words first, then the chip.
    await key("Escape", search() ?? undefined);
    expect(chip()?.getAttribute("aria-pressed")).toBe("true");
    await key("Escape", search() ?? undefined);
    expect(chip()?.getAttribute("aria-pressed")).toBe("false");
    expect(titles("On now")).toEqual(["Design standup"]);
  });

  it("stays while it is chosen and says plainly when the last one is finished", async () => {
    await showLeft(many(), ["s03"]);
    await act(() => { chip()?.click(); });
    await showLeft(many(), []);
    expect(root.querySelector(".no-match")?.textContent).toContain("No session here has a card you had not finished.");
    await act(() => { button("Show all sessions")?.click(); });
    expect(chip()).toBeUndefined();
    expect(titles("Earlier")).toHaveLength(8);
  });

  it("is not there with nothing unfinished, on a short list, or for someone who can only look; one kind alone needs no chip of its own", async () => {
    await showLeft(many(), []);
    expect(chip()).toBeUndefined();
    await showLeft(many(3), ["s01"]);
    expect(chip()).toBeUndefined();
    await showLeft(many(), ["s01"], true);
    expect(chip()).toBeUndefined();
    await showLeft(many().filter((r) => r.value.kind === "meeting"), ["s01"]);
    expect([...root.querySelectorAll(".filter-chip")].map((b) => b.textContent)).toEqual(["All21", "Unfinished1"]);
  });
});
