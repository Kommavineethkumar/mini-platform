// @vitest-environment happy-dom
// The faces in the top bar as a button, the list they open, the pill while following, and the same from the command bar.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Following, Person } from "../state/peopleHereLogic";

vi.mock("../state/peopleHere", async () => {
  const { signal: s, computed } = await import("@preact/signals");
  const peopleHere = s<Person[]>([]), following = s<Following | null>(null), peopleOpen = s(false), showOpen = s<boolean | null>(true);
  return {
    peopleHere, following, peopleOpen, showOpen, followersHere: s([]), followedPerson: computed(() => peopleHere.value.find((p) => p.id === following.value?.id) ?? null),
    openPeopleHere: () => { peopleOpen.value = true; }, wirePeopleHere: vi.fn(), loadShowOpen: vi.fn(async () => {}),
    setShowOpen: vi.fn((on: boolean) => { showOpen.value = on; }), goToPerson: vi.fn(() => true),
    follow: vi.fn((p: Person) => { following.value = { id: p.id, name: p.name, seen: null, pane: null, key: null, landed: false, jumped: false }; }),
    stopFollowing: vi.fn(() => { following.value = null; }),
  };
});
vi.mock("../state/joinMe", async () => {
  const { signal: s, computed } = await import("@preact/signals");
  const canAsk = s<Person[]>([]), askedPeople = s<Map<string, unknown>>(new Map());
  return {
    canAsk, askedPeople, asksToMe: s(new Map()), joinItem: s(null), joinClock: s(1000), askShowsMore: s(false), canAskAll: computed(() => canAsk.value.length > 1), wireJoinMe: vi.fn(),
    askToJoin: vi.fn((ids: string[]) => canAsk.value.filter((p) => ids.includes(p.id))), acceptAsk: vi.fn(() => true), declineAsk: vi.fn(),
  };
});
vi.mock("../state/itemWord", () => ({ wireItemWord: vi.fn() }));
vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));
vi.mock("../state/agentAttention", async (orig) => ({ ...(await orig<typeof import("../state/agentAttention")>()), wireAgentAttention: vi.fn() }));

import * as here from "../state/peopleHere";
import * as join from "../state/joinMe";
import * as word from "../state/itemWord";
import type { Ask, Asked, JoinItem } from "../state/joinMeLogic";
import { awaySheet, closeAway } from "../state/coverStore";
import { closeHand, handSheet } from "../state/handWorkStore";
import { closeDiscussions, discussionSheet } from "../state/itemDiscussions";
import { apps, contexts, layout, paletteOpen, toasts } from "../state/store";
import { activitySheet, closeActivity } from "../state/teamActivity";
import { closeShelf, shelfSheet } from "../state/teamShelf";
import { closeWhoSees, seeSheet } from "../state/whoCanSeeStore";
import { askSheet, closeAsk } from "../state/whoToAskStore";
import { FrameInbox, TopbarInbox } from "./Inbox";
import { peoplePaletteCommands, runPeopleCommand, PEOPLE_PALETTE_COMMANDS } from "./peopleCommands";
import { TeamSection } from "../pages/settings/PrivacyTeam";
import { must } from "../testSupport";

const people = here.peopleHere as unknown as Signal<Person[]>;
const joining = join as unknown as { canAsk: Signal<Person[]>; joinItem: Signal<JoinItem | null>; askedPeople: Signal<ReadonlyMap<string, Asked>>; asksToMe: Signal<ReadonlyMap<string, Ask>>; askShowsMore: Signal<boolean> };
const CANVAS = { id: "dev.mini.canvas", name: "Canvas" };
const priya: Person = { id: "priya", name: "Priya", seenAt: 1, led: false, app: CANVAS, item: { key: "plan", title: "Sprint plan", viewId: "main" } };
const bo: Person = { id: "bo", name: "Bo", seenAt: 1, led: false, app: { id: "dev.mini.terminal", name: "Terminal" } };
const zed: Person = { id: "zed", name: "Zed", seenAt: 1, led: false };

let root: HTMLElement;
const draw = (c: unknown) => act(() => render(h(c as never, {}), root));
const faces = () => root.querySelector<HTMLButtonElement>("button.tb-presence");
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Here now"]');
const button = (label: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label), label);
const row = (id: string) => must(document.querySelector<HTMLElement>(`[data-people-row="${id}"]`));
const press = (key: string, on: Element = must(document.activeElement)) => act(() => { on.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const openList = () => { draw(TopbarInbox); act(() => { must(faces()).focus(); must(faces()).click(); }); return must(dialog()); };

// The list is loaded with its first opening; every test after that has it at once, as a person does.
beforeAll(async () => {
  root = document.createElement("div");
  contexts.value = { active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }] } as never;
  here.peopleOpen.value = true;
  await import("./PeopleHere");
  draw(FrameInbox);
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  act(() => { here.peopleOpen.value = false; render(null, root); });
});
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  contexts.value = { active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [] }] }] }] } as never;
  people.value = [bo, priya, zed];
  here.following.value = null; here.peopleOpen.value = false; here.showOpen.value = true;
  joining.canAsk.value = []; joining.joinItem.value = null; joining.askedPeople.value = new Map(); joining.asksToMe.value = new Map(); joining.askShowsMore.value = false; toasts.value = [];
  vi.clearAllMocks();
});
afterEach(() => { act(() => { here.peopleOpen.value = false; here.following.value = null; render(null, root); }); root.remove(); contexts.value = null; });

describe("who is here is followed, asked and said", () => {
  it.each([["with a top bar", TopbarInbox], ["under a theme frame", FrameInbox]] as const)("%s", (_, part) => {
    vi.clearAllMocks();
    draw(part);
    for (const start of [here.wirePeopleHere, join.wireJoinMe, word.wireItemWord]) expect(start).toHaveBeenCalledTimes(1);
  });
});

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
  it("says who follows this person", () => {
    (here.followersHere as unknown as { value: { id: string; name: string }[] }).value = [{ id: "bo", name: "Bo" }];
    openList();
    expect(row("bo").querySelector(".people-place")?.textContent).toBe("Following you · In Terminal");
    (here.followersHere as unknown as { value: unknown[] }).value = [];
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

describe("asking them to come here", () => {
  const launch: JoinItem = { appId: "dev.mini.canvas", key: "launch", title: "Launch plan" };
  const offer = () => { joining.joinItem.value = launch; joining.canAsk.value = [bo, zed]; };
  const labels = (id: string) => [...row(id).querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
  const bar = () => document.querySelector<HTMLElement>(".people-ask");
  it("is one button, and only with a shared item in front and someone to ask", () => {
    openList();
    expect(bar()).toBeNull();
    act(() => { joining.joinItem.value = launch; });
    expect(bar()).toBeNull();
    act(() => { joining.canAsk.value = [bo]; });
    expect(must(bar()).querySelectorAll("button")).toHaveLength(1);
    expect(labels("priya")).toEqual(["Go to Sprint plan", "Follow Priya"]);
  });
  it("turns the rows into whom to ask, one or everyone, and back", () => {
    offer();
    openList();
    act(() => button("Ask to join you").click());
    expect(must(bar()).textContent).toBe("Choose who to ask to join you in Launch plan.Ask everyoneDone");
    expect(document.activeElement?.textContent).toBe("Ask everyone");
    expect(["bo", "priya", "zed"].map(labels)).toEqual([["Ask Bo to join you in Launch plan"], [], ["Ask Zed to join you in Launch plan"]]);
    act(() => row("priya").click());
    expect(here.goToPerson).not.toHaveBeenCalled();
    act(() => button("Ask Bo to join you in Launch plan").click());
    expect(join.askToJoin).toHaveBeenLastCalledWith(["bo"]);
    act(() => button("Ask everyone").click());
    expect(join.askToJoin).toHaveBeenLastCalledWith(["bo", "zed"]);
    act(() => { joining.canAsk.value = []; });
    expect(must(bar()).textContent).toBe("Everyone here is asked or already there.Done");
    act(() => { joining.canAsk.value = [bo]; });
    act(() => button("Done").click());
    expect(labels("bo")).toEqual(["Follow Bo"]);
    expect(document.activeElement?.textContent).toBe("Ask to join you");
  });
  it("says what asking shows when the person keeps what they have open to themselves", () => {
    offer(); joining.askShowsMore.value = true;
    openList();
    act(() => button("Ask to join you").click());
    expect(must(bar()).textContent).toContain("They will see that you have it open.");
  });
  it("shows the answer in the row", () => {
    joining.askedPeople.value = new Map([["bo", { id: "a", name: "Bo", item: launch, at: 1000 }], ["zed", { id: "a", name: "Zed", item: launch, at: 1000, say: "coming", saidAt: 1000 }]]);
    openList();
    expect([...document.querySelectorAll(".people-place")].map((e) => e.textContent)).toEqual(["Asked · In Terminal", "Sprint plan in Canvas", "Coming · Online"]);
    expect(row("bo").getAttribute("aria-label")).toBe("Bo. Asked. In Terminal.");
  });
  it("shows who asks this person, with both answers, by press or Enter", () => {
    const ask: Ask = { id: "a", from: "zed", name: "Zed", item: launch, appName: "Canvas", until: 2000 };
    joining.asksToMe.value = new Map([["zed", ask]]);
    openList();
    expect(must(row("zed").querySelector(".people-place")).textContent).toBe("Asks you to join them in Launch plan");
    expect(labels("zed")).toEqual(["Go to Launch plan", "Tell Zed not now"]);
    act(() => button("Tell Zed not now").click());
    expect(join.declineAsk).toHaveBeenCalledWith(ask);
    row("zed").focus();
    press("Enter");
    expect(join.acceptAsk).toHaveBeenCalledWith(ask);
    expect(here.goToPerson).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });
  it("is in the command bar too, one by one and everyone", () => {
    offer(); people.value = [bo, zed];
    expect(peoplePaletteCommands().map((c) => c.title)).toEqual(["Ask everyone here to join you", "Ask Bo to join you in Launch plan", "Ask Zed to join you in Launch plan"]);
    paletteOpen.value = true;
    expect(runPeopleCommand("people.ask:bo")).toBe(true);
    expect(join.askToJoin).toHaveBeenLastCalledWith(["bo"]);
    expect(paletteOpen.value).toBe(false);
    expect(runPeopleCommand("people.askEveryone")).toBe(true);
    expect(toasts.value.map((t) => t.text)).toEqual(["You asked Bo to join you.", "You asked 2 teammates to join you."]);
    expect(runPeopleCommand("people.ask:priya")).toBe(false);
  });
});

describe("More", () => {
  const more = () => button("More for your team");
  const inside = () => [...must(dialog()).querySelectorAll(".people-more button")].map((b) => b.textContent);
  it("holds the team's lists and dialogs, one press away", async () => {
    openList();
    expect([more().getAttribute("aria-expanded"), inside()]).toEqual(["false", []]);
    act(() => more().click());
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(inside()).toEqual(["Discussions", "What changed", "Team shelf", "Goals…", "Team rules…", "Meet your team…", "Who to ask…", "Who can see this…", "Hand over your work…", "Going away…", "What your team can do…"]);
    expect(document.activeElement?.textContent).toBe("Discussions");
    press("Escape");
    expect([dialog() !== null, inside(), document.activeElement === more()]).toEqual([true, [], true]);
  });
  it.each([["Discussions", () => discussionSheet.value?.mode === "list"], ["What changed", () => activitySheet.value !== null], ["Team shelf", () => shelfSheet.value !== null], ["Who can see this…", () => seeSheet.value !== null], ["Who to ask…", () => askSheet.value !== null], ["Hand over your work…", () => handSheet.value !== null], ["Going away…", () => awaySheet.value !== null]])("%s opens in the list's place", (name, up) => {
    openList();
    act(() => more().click());
    act(() => must([...must(dialog()).querySelectorAll<HTMLButtonElement>(".people-more button")].find((b) => b.textContent === name)).click());
    expect([dialog(), up()]).toEqual([null, true]);
    act(() => { closeDiscussions(); closeActivity(); closeShelf(); closeAsk(); closeWhoSees(); closeHand(); closeAway(); });
  });
  it("in a project its page stands in for the two lists that are on it, and the rows stay ten", () => {
    openList();
    const inProject = JSON.parse(JSON.stringify(contexts.value));
    const ws = inProject.accounts[0].orgs[0].workspaces[0];
    ws.projects = [{ id: "p1", name: "Atlas", role: "member" }]; inProject.active.project = "p1";
    act(() => { contexts.value = inProject; apps.value = [...apps.value, { id: "dev.mini.portal", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.portal", name: "Portal", views: [{ id: "main", title: "Portal", slots: ["pane"] }] } }] as never; });
    act(() => more().click());
    expect(inside()).toEqual(["Discussions", "Project page", "Goals…", "Team rules…", "Meet your team…", "Who to ask…", "Who can see this…", "Hand over your work…", "Going away…", "What your team can do…"]);
    act(() => must([...must(dialog()).querySelectorAll<HTMLButtonElement>(".people-more button")].find((b) => b.textContent === "Project page")).click());
    expect(dialog()).toBeNull();
    expect(layout.value.items.find((i) => i.appId === "dev.mini.portal")?.params).toEqual({ section: "projects", project: "p1" });
  });
  it("a person who may only look has no work to hand over, and choosing whom to ask puts More aside", () => {
    openList();
    const viewer = JSON.parse(JSON.stringify(contexts.value));
    viewer.accounts[0].orgs[0].workspaces[0].role = "viewer";
    act(() => { contexts.value = viewer; });
    act(() => more().click());
    expect(inside()).toEqual(["Discussions", "What changed", "Team shelf", "Goals…", "Team rules…", "Meet your team…", "Who to ask…", "Who can see this…", "What you can do…"]);
    act(() => { joining.joinItem.value = { app: CANVAS.id, key: "plan", title: "Launch plan" } as never; joining.canAsk.value = [bo]; });
    act(() => button("Ask to join you").click());
    expect(must(dialog()).querySelector(".people-who")).toBeNull();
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
    expect(PEOPLE_PALETTE_COMMANDS.map((c) => [c.title, c.available()])).toEqual([["Here now", true], ["Set your status", true], ["Clear your status", false]]);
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
