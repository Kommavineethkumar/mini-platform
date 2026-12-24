// @vitest-environment happy-dom
// Sessions in your other projects (Labs) on the screen: off it shows and asks nothing, on it reads only on a press, groups the
// sessions by place under the list's own search and chips, opens one in its own place, and never loses the keyboard.
import type { OtherPlace, PlacesAnswer } from "@mini/sdk";
import type { CollabRoomState } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Home } from "../src/Home";
import type { Entry, SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

const fx = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, heard: [] as ((s: Record<string, unknown>) => void)[], commands: [] as ((c: Record<string, unknown>) => void)[],
  count: vi.fn(), read: vi.fn(), openView: vi.fn(), kvSet: vi.fn(),
}));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    get settings() { return fx.settings; },
    on: (event: string, cb: (s: Record<string, unknown>) => void) => { if (event === "settings") fx.heard.push(cb); if (event === "command") fx.commands.push(cb); return () => {}; },
    places: { count: fx.count, read: fx.read }, ui: { openView: fx.openView }, kv: { set: fx.kvSet, get: async () => null },
  },
}));

const NOW = 1_800_000_000_000, HOUR = 3_600_000;
const by = { id: "amy", name: "Amy Lee" };
const row = (id: string, title: string, o: Partial<SessionInfo> = {}): Entry<SessionInfo> => ({ id, value: { title, kind: "meeting", by, at: NOW - 48 * HOUR, ...o } });
const LAUNCH = { account: "a", org: "acme", workspace: "a/design", project: "launch" };
const launch = (entries: OtherPlace["entries"]): OtherPlace => ({ context: LAUNCH, kind: "project", label: { workspace: "Design", project: "Launch plan", org: "Acme" }, state: "ready", entries });
const homeWs = (entries: OtherPlace["entries"]): OtherPlace => ({ context: { workspace: "local:home" }, kind: "personal", label: { workspace: "Home" }, state: "ready", entries });
const failed: OtherPlace = { context: { workspace: "x" }, kind: "personal", label: { workspace: "X" }, state: "failed", entries: [] };
const many = Array.from({ length: 6 }, (_, i) => row(`p${i}`, `Plan ${i}`, { at: NOW - (50 + i) * HOUR }));
const PLACES: PlacesAnswer = { ok: true, places: [
  launch([row("retro", "Launch retro", { kind: "review" }), row("standup", "Launch standup", { starts: NOW - HOUR, ends: NOW + HOUR }), { id: "bad", value: { title: 4 } }]),
  homeWs(many),
  { ...homeWs([]), context: { workspace: "local:empty" }, label: { workspace: "Nothing here" } },
] };

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.settings = { labsElsewhere: true };
  fx.count.mockResolvedValue(3);
  fx.read.mockResolvedValue(PLACES);
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); fx.heard = []; fx.commands = []; vi.clearAllMocks(); });

const HERE = [row("here", "Weekly sync")];
async function show({ rows = HERE, key = "k", readOnly = false }: { rows?: Entry<SessionInfo>[]; key?: string; readOnly?: boolean } = {}) {
  const room = { scope: { kind: "personal", key, label: { workspace: key } }, status: "ready", update: vi.fn(), remove: vi.fn() } as unknown as Room<SessionInfo>;
  const state = { entries: rows, peers: [], status: "ready", readOnly } as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(async () => { render(<Home room={room} state={state} error={null} now={NOW} onOpen={() => {}} />, root); });
  await settle();
  return room;
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const press = async (name: string) => { const b = button(name); expect(b, name).toBeTruthy(); await act(async () => { b?.focus(); b?.click(); }); await settle(); };
const LOOK = "Look in your other projects";
const section = () => root.querySelector(".elsewhere");
const names = () => [...root.querySelectorAll(".other-place h3")].map((h) => h.textContent);
const titles = () => [...root.querySelectorAll("[data-other] .t")].map((t) => t.textContent);
const status = () => section()?.querySelector('[role="status"]')?.textContent;
const type = (text: string) => act(() => { const i = root.querySelector("search input") as HTMLInputElement; i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });

describe("before the press", () => {
  it("shows nothing and asks nothing while the lab is off", async () => {
    fx.settings = {};
    await show();
    expect(button(LOOK)).toBeUndefined();
    expect(fx.count).not.toHaveBeenCalled();
    expect(fx.read).not.toHaveBeenCalled();
  });

  it("shows nothing when there are no other places", async () => {
    fx.count.mockResolvedValue(0);
    await show();
    expect(button(LOOK)).toBeUndefined();
  });

  it("asks how many once for a list, and reads nothing", async () => {
    await show();
    await show();
    expect(button(LOOK)).toBeTruthy();
    expect(root.textContent).toContain("Reads the lists of sessions there, once, when you press");
    expect(fx.count).toHaveBeenCalledTimes(1);
    expect(fx.read).not.toHaveBeenCalled();
  });
});

describe("the look", () => {
  it("says it is looking, then shows each place with its sessions, on now first", async () => {
    let answer: (a: PlacesAnswer) => void = () => {};
    fx.read.mockReturnValue(new Promise<PlacesAnswer>((r) => { answer = r; }));
    await show();
    await press(LOOK);
    expect(fx.read.mock.calls).toEqual([["sessions"]]);
    expect(status()).toBe("Looking…");
    expect(document.activeElement?.textContent).toBe("In your other projects");
    await act(async () => { answer(PLACES); });
    await settle();
    expect(names()).toEqual(["Launch plan", "Home"]);
    expect([...root.querySelectorAll(".other-place-where")].map((w) => w.textContent)).toEqual(["Acme · Design", "On this device"]);
    expect([...root.querySelectorAll(".other-place-moment")].map((w) => w.textContent)).toEqual(["1 live now", "Last: 2 days ago"]);
    expect(titles()).toEqual(["Launch standup", "Launch retro", "Plan 0", "Plan 1", "Plan 2", "Plan 3"]);
    const live = root.querySelector('[data-other="standup"]');
    expect(live?.textContent).toContain("Live");
    expect(live?.querySelector(".join")?.textContent).toBe("Join");
    expect(status()).toBe("8 sessions in 2 places.");
    // The keyboard is still where the press put it.
    expect(document.activeElement?.tagName).toBe("H2");
    expect(fx.kvSet).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain("Started here Plan");
  });

  it("shows the rest of a place on Show more, and moves the keyboard to the first of them", async () => {
    await show();
    await press(LOOK);
    await press("Show 2 more in Home");
    expect(titles()).toContain("Plan 5");
    expect(document.activeElement?.closest("[data-other]")?.getAttribute("data-other")).toBe("p4");
  });

  it("opens a session in its own place, with its id alone", async () => {
    const room = await show({ readOnly: true });
    await press(LOOK);
    const open = root.querySelector<HTMLButtonElement>('[data-other="standup"] .session-open');
    expect(open?.title).toBe("Opens in Launch plan");
    expect(open?.textContent).toContain("in Launch plan");
    await act(async () => open?.click());
    expect(fx.openView.mock.calls).toEqual([[{ view: "main", params: { session: "standup" }, context: LAUNCH }]]);
    expect(room.update).not.toHaveBeenCalled();
  });

  it("puts it away and gives the keyboard back to the button", async () => {
    await show();
    await press(LOOK);
    await press("Put away");
    expect(section()).toBeNull();
    expect(document.activeElement?.textContent).toBe(LOOK);
  });

  it("looks again without dropping the rows, and never twice at once", async () => {
    await show();
    await press(LOOK);
    fx.read.mockReturnValue(new Promise(() => {}));
    await press("Look again");
    await press("Look again");
    expect(fx.read).toHaveBeenCalledTimes(2);
    expect(status()).toBe("Looking…");
    expect(names()).toEqual(["Launch plan", "Home"]);
  });
});

describe("search and chips", () => {
  it("go over these rows too, and leave out a place with no match", async () => {
    await show();
    expect(root.querySelector("search")).toBeNull();
    await press(LOOK);
    // One here and eight there: more than eight together.
    expect(root.querySelector("search")).toBeTruthy();
    await type("launch");
    expect(names()).toEqual(["Launch plan"]);
    expect(root.querySelector(".no-match")).toBeNull();
    expect(root.querySelector(".search-count")?.textContent).toBe("2 of 9 sessions match");
    await type("");
    await act(async () => root.querySelector<HTMLButtonElement>('.filter-chip[data-kind="review"]')?.click());
    expect(titles()).toEqual(["Launch retro"]);
    expect(status()).toBe("8 sessions in 2 places.");
  });

  it("offer the look when nothing here matches, once, and keep the words", async () => {
    await show({ rows: Array.from({ length: 9 }, (_, i) => row(`h${i}`, `Here ${i}`)) });
    await type("retro");
    expect([...root.querySelectorAll(".look-elsewhere")]).toHaveLength(1);
    expect(root.querySelector(".no-match .look-elsewhere")).toBeTruthy();
    await press(LOOK);
    expect(titles()).toEqual(["Launch retro"]);
    expect(root.querySelector<HTMLInputElement>("search input")?.value).toBe("retro");
    expect(root.querySelector(".no-match")).toBeNull();
    expect(document.activeElement?.tagName).toBe("H2");
    await type("zebra");
    expect(root.querySelector(".no-match")).toBeTruthy();
    expect(status()).toBe("None of these match.");
  });
});

describe("what it says when there is nothing to show", () => {
  it.each<[string, PlacesAnswer, string, string]>([
    ["nothing anywhere", { ok: true, places: [homeWs([])] }, "No sessions in your other projects yet.", "Look again"],
    ["hidden", { ok: false, reason: "hidden" }, "Not shown while you are presenting or someone is beside you.", "Look again"],
    ["refused", { ok: false, reason: "refused" }, "Mini did not let Creative look in your other projects.", "Try again"],
    ["failed", { ok: false, reason: "failed" }, "Your other projects could not be read.", "Try again"],
  ])("%s", async (_, answer, said, next) => {
    fx.read.mockResolvedValue(answer);
    await show();
    await press(LOOK);
    expect(status()).toBe(said);
    expect(names()).toEqual([]);
    fx.read.mockResolvedValue(PLACES);
    await press(next);
    expect(names()).toEqual(["Launch plan", "Home"]);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("takes the rows off the screen when someone else may be looking, and looks again only on a press", async () => {
    await show();
    await press(LOOK);
    expect(names()).toHaveLength(2);
    await act(async () => { for (const cb of fx.commands) cb({ name: "places.hide" }); });
    expect(names()).toEqual([]);
    expect(status()).toBe("Not shown while you are presenting or someone is beside you.");
    expect(fx.read).toHaveBeenCalledTimes(1);
  });

  it("a read that throws is a failed look", async () => {
    fx.read.mockRejectedValue(new Error("gone"));
    await show();
    await press(LOOK);
    expect(status()).toBe("Your other projects could not be read.");
  });

  it("says how many places could not be read and that not all were looked at", async () => {
    fx.read.mockResolvedValue({ ok: true, places: [launch([row("a", "A")]), failed, failed], more: 4 });
    await show();
    await press(LOOK);
    expect(root.querySelector(".elsewhere-foot")?.textContent).toBe("2 places could not be read. Only the first 3 places were looked at.Try again");
    await press("Try again");
    expect(fx.read).toHaveBeenCalledTimes(2);
  });
});

describe("forgetting", () => {
  it("drops everything when the list becomes another place's, a late answer too", async () => {
    let late: (a: PlacesAnswer) => void = () => {};
    await show();
    await press(LOOK);
    expect(section()).toBeTruthy();
    fx.read.mockReturnValue(new Promise<PlacesAnswer>((r) => { late = r; }));
    await press("Look again");
    await show({ key: "other" });
    expect(section()).toBeNull();
    await act(async () => { late(PLACES); });
    expect(section()).toBeNull();
    expect(fx.count).toHaveBeenCalledTimes(2);
    // And going back does not bring it back.
    await show();
    expect(section()).toBeNull();
  });

  it("drops everything when the lab is turned off", async () => {
    await show();
    await press(LOOK);
    await act(async () => { for (const cb of fx.heard) cb({}); });
    expect(section()).toBeNull();
    expect(button(LOOK)).toBeUndefined();
  });
});
