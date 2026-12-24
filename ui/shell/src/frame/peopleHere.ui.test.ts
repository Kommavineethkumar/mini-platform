// @vitest-environment happy-dom
// The faces in the top bar as a button, the list they open, the pill while following, and the same from the command bar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Following, Person } from "../state/peopleHereLogic";

vi.mock("../state/peopleHere", async () => {
  const { signal: s, computed } = await import("@preact/signals");
  const peopleHere = s<Person[]>([]), following = s<Following | null>(null), peopleOpen = s(false), showOpen = s<boolean | null>(true);
  return {
    peopleHere, following, peopleOpen, showOpen, followedPerson: computed(() => peopleHere.value.find((p) => p.id === following.value?.id) ?? null),
    openPeopleHere: () => { peopleOpen.value = true; }, wirePeopleHere: vi.fn(), loadShowOpen: vi.fn(async () => {}),
    setShowOpen: vi.fn((on: boolean) => { showOpen.value = on; }), goToPerson: vi.fn(() => true),
    follow: vi.fn((p: Person) => { following.value = { id: p.id, name: p.name, seen: null, pane: null, key: null, landed: false, jumped: false }; }),
    stopFollowing: vi.fn(() => { following.value = null; }),
  };
});
vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));
vi.mock("../state/agentAttention", async (orig) => ({ ...(await orig<typeof import("../state/agentAttention")>()), wireAgentAttention: vi.fn() }));

import * as here from "../state/peopleHere";
import { contexts, paletteOpen } from "../state/store";
import { FrameInbox, TopbarInbox } from "./Inbox";
import { peoplePaletteCommands, runPeopleCommand, PEOPLE_PALETTE_COMMANDS } from "./peopleCommands";
import { TeamSection } from "../pages/settings/PrivacyTeam";
import { must } from "../testSupport";

const people = here.peopleHere as unknown as Signal<Person[]>;
const CANVAS = { id: "dev.mini.canvas", name: "Canvas" };
const priya: Person = { id: "priya", name: "Priya", seenAt: 1, led: false, app: CANVAS, item: { key: "plan", title: "Sprint plan", viewId: "main" } };
const bo: Person = { id: "bo", name: "Bo", seenAt: 1, led: false, app: { id: "dev.mini.terminal", name: "Terminal" } };
const zed: Person = { id: "zed", name: "Zed", seenAt: 1, led: false };

let root: HTMLElement;
const draw = (c: unknown) => act(() => render(h(c as never, {}), root));
const faces = () => root.querySelector<HTMLButtonElement>("button.tb-presence");
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Who is here"]');
const button = (label: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label), label);
const row = (id: string) => must(document.querySelector<HTMLElement>(`[data-people-row="${id}"]`));
const press = (key: string, on: Element = must(document.activeElement)) => act(() => { on.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const openList = () => { draw(TopbarInbox); act(() => { must(faces()).focus(); must(faces()).click(); }); return must(dialog()); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  contexts.value = { active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }] } as never;
  people.value = [bo, priya, zed];
  here.following.value = null; here.peopleOpen.value = false; here.showOpen.value = true;
  vi.clearAllMocks();
});
afterEach(() => { act(() => { here.peopleOpen.value = false; here.following.value = null; render(null, root); }); root.remove(); contexts.value = null; });

describe("the faces", () => {
  it("are one button that names everyone and says whether the list is open", () => {
    draw(TopbarInbox);
    const b = must(faces());
    expect(b.getAttribute("aria-label")).toMatch(/^3 teammates online: Bo, Priya/);
    expect([b.getAttribute("aria-haspopup"), b.getAttribute("aria-expanded")]).toEqual(["dialog", "false"]);
    act(() => b.click());
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(dialog()).not.toBeNull();
  });
  it("draw at most four, and none with nobody online or without a team", () => {
    people.value = Array.from({ length: 12 }, (_, i) => ({ ...zed, id: `p${i}`, name: `Person ${i}` }));
    draw(TopbarInbox);
    expect(root.querySelectorAll(".tb-presence-av").length).toBe(4);
    expect(must(root.querySelector(".tb-presence-more")).textContent).toBe("+8");
    act(() => { people.value = []; });
    expect(faces()).toBeNull();
    act(() => { people.value = [zed]; contexts.value = { active: { workspace: "personal" }, local: [], accounts: [] } as never; });
    expect(faces()).toBeNull();
  });
});

describe("the list", () => {
  it("says what each teammate has open, and offers only what works", () => {
    const d = openList();
    expect(must(d.querySelector("h2")).textContent).toBe("Here now");
    expect([...d.querySelectorAll(".people-place")].map((e) => e.textContent)).toEqual(["In Terminal", "Sprint plan in Canvas", "Online"]);
    expect(["bo", "priya", "zed"].map((id) => [...row(id).querySelectorAll("button")].map((b) => b.getAttribute("aria-label")))).toEqual([["Follow Bo"], ["Go to Sprint plan", "Follow Priya"], []]);
  });
  it("goes there in one press, from the button, the row or Enter, and closes", () => {
    openList();
    act(() => button("Go to Sprint plan").click());
    expect(here.goToPerson).toHaveBeenLastCalledWith(priya);
    expect(dialog()).toBeNull();
    act(() => must(faces()).click());
    act(() => row("priya").click());
    act(() => must(faces()).click());
    row("priya").focus();
    press("Enter");
    expect(here.goToPerson).toHaveBeenCalledTimes(3);
    act(() => must(faces()).click());
    act(() => row("zed").click());
    expect(here.goToPerson).toHaveBeenCalledTimes(3);
  });
  it("moves by the arrow keys, and Escape gives focus back to the faces", async () => {
    openList();
    expect(document.activeElement).toBe(row("bo"));
    press("ArrowDown"); expect(document.activeElement).toBe(row("priya"));
    press("End"); expect(document.activeElement).toBe(row("zed"));
    press("ArrowDown"); expect(document.activeElement).toBe(row("zed"));
    press("Home"); press("ArrowUp"); expect(document.activeElement).toBe(row("bo"));
    press("Escape");
    expect(dialog()).toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(faces());
  });
  it("stays open with plain words when everyone leaves", () => {
    openList();
    act(() => { people.value = []; });
    expect(must(dialog()).textContent).toContain("Nobody else is here now");
    press("Escape", must(must(dialog()).querySelector("button")));
    expect(dialog()).toBeNull();
  });
  it("holds the switch for what teammates see", () => {
    openList();
    const s = must(must(dialog()).querySelector<HTMLElement>('[role="switch"]'));
    expect([s.getAttribute("aria-label"), s.getAttribute("aria-checked")]).toEqual(["Show teammates what I have open", "true"]);
    act(() => s.click());
    expect(here.setShowOpen).toHaveBeenLastCalledWith(false);
    expect(s.getAttribute("aria-checked")).toBe("false");
  });
});

describe("following", () => {
  const pill = () => root.querySelector<HTMLButtonElement>("button.tb-follow");
  it("shows whom, where they are when there is nothing to go to, and stops on a press or Escape", () => {
    openList();
    act(() => button("Follow Bo").click());
    expect(dialog()).toBeNull();
    expect(must(pill()).getAttribute("aria-label")).toBe("Following Bo. In Terminal. Stop following");
    expect(must(pill()).textContent).toContain("Stop");
    press("Escape", must(pill()));
    expect(pill()).toBeNull();
    act(() => here.follow(priya));
    expect(must(pill()).getAttribute("aria-label")).toBe("Following Priya. Stop following");
    act(() => must(pill()).click());
    expect(pill()).toBeNull();
  });
  it("can be stopped from the row too", () => {
    here.follow(priya);
    openList();
    act(() => button("Stop following Priya").click());
    expect(here.following.value).toBeNull();
    expect(dialog()).not.toBeNull();
  });
});

describe("without a top bar", () => {
  it("opens the list by itself", () => {
    draw(FrameInbox);
    expect(dialog()).toBeNull();
    act(() => here.openPeopleHere());
    expect(dialog()).not.toBeNull();
  });
});

describe("the command bar", () => {
  it("lists the people with something that opens here, and stop while following", () => {
    expect(PEOPLE_PALETTE_COMMANDS.map((c) => [c.title, c.available()])).toEqual([["Who is here", true]]);
    expect(peoplePaletteCommands().map((c) => c.title)).toEqual(["Go to Priya", "Follow Priya"]);
    here.follow(priya);
    expect(peoplePaletteCommands().map((c) => c.title)).toEqual(["Stop following Priya", "Go to Priya"]);
    people.value = [zed]; here.following.value = null;
    expect(peoplePaletteCommands()).toEqual([]);
  });
  it("does what the row says, and nothing for someone who left", () => {
    paletteOpen.value = true;
    expect(runPeopleCommand("people.go:priya")).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(here.goToPerson).toHaveBeenCalledWith(priya);
    expect(runPeopleCommand("people.follow:priya")).toBe(true);
    expect(runPeopleCommand("people.stopFollowing")).toBe(true);
    expect(here.following.value).toBeNull();
    for (const n of ["people.go:gone", "people.follow:zed", "people.stopFollowing", "people.", "people.x"]) expect(runPeopleCommand(n)).toBe(false);
  });
});

describe("the setting", () => {
  it("is there with a team account, and works the same switch", () => {
    draw(TeamSection);
    act(() => must(root.querySelector<HTMLElement>('[data-setting="show-open-to-team"] [role="switch"]')).click());
    expect(here.setShowOpen).toHaveBeenLastCalledWith(false);
    act(() => { contexts.value = { active: { workspace: "personal" }, local: [], accounts: [] } as never; });
    expect(root.textContent).toBe("");
  });
});
