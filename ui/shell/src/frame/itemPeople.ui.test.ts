// @vitest-environment happy-dom
// The faces on a pane's item: who is drawn and when, what they open, and that a person who left takes no keyboard with them. The people
// come from real heartbeats (state/peopleHere.ts), so what is hidden there is hidden here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { resetCollab, setAppCollabMode } from "../state/collabScope";
import { discussionSheet, itemIsYours } from "../state/itemDiscussions";
import { resetYoursForTests } from "../state/itemYours";
import { peopleOnItems } from "../state/itemPeople";
import { __resetPeopleHereForTests, following, wirePeopleHere } from "../state/peopleHere";
import { sharedForgot, sharedInfos, sharedRef, sharedSaid, sharedViews } from "../state/sharedItems";
import { apps, contexts, eventTaps, focusedId, layout } from "../state/store";
import * as status from "../state/teamStatus";
import { must } from "../testSupport";
import { ItemPeople } from "./ItemPeople";

vi.mock("../state/coreRooms", async (orig) => ({ ...(await orig<typeof import("../state/coreRooms")>()), beatCoreRoom: vi.fn(async () => {}) }));

const CANVAS = "dev.mini.canvas", CREATIVE = "dev.mini.creative", EDITOR = "dev.mini.editor";
const team = { account: "acc", org: "org", workspace: "acc/ws" };
const tree = (role = "member") => ({ active: team, local: [], accounts: [{ id: "acc", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] }) as never;
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
const pane = (id: string, appId = CANVAS) => ({ id, appId, viewId: "main", params: {}, slot: "pane", order: 0 });

/** A heartbeat of a teammate's Mini. */
const beat = (id: string, name: string, live: object | undefined, over: { bye?: true; mine?: boolean } = {}) => act(() => {
  const ev = { type: "portal.collab.presence", account: "acc", orgId: "org", mine: over.mine ?? false, scope: { kind: "workspace", workspaceId: "acc/ws", projectId: null }, target: { kind: "collab", id: "core/people" }, data: { session: `s-${id}`, ...(over.bye ? { bye: true } : {}), peer: { id, name, live } } };
  for (const t of [...eventTaps]) t(ev as never);
});
const at = (key: string, over: object = {}) => ({ v: 1, app: CANVAS, view: "main", key, title: "Launch plan", since: 5, ...over });
const share = (id: string, over: object = {}) => act(() => sharedSaid(id, { appId: CANVAS, viewId: "main", key: "launch", title: "Launch plan", bound: team as never, ...over }));
/** The team can discuss what the pane shows. */
const discuss = () => act(() => { const v = must(sharedViews.value.get("p")); sharedInfos.value = new Map([[sharedRef(v.scope.key, v.appId, v.key), { available: true, comments: 0, unread: 0, resolved: false }]]); });

let root: HTMLElement;
const draw = (props: object = {}) => act(() => render(h("div", { class: "phead" }, h(ItemPeople, { itemId: "p", ...props }), h("button", { type: "button" }, "View options")), root));
const faces = () => root.querySelector<HTMLButtonElement>(".ph-here");
const list = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Who has this open"]');
const button = (label: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label), label);
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const openList = () => { act(() => { must(faces()).focus(); must(faces()).click(); }); return must(list()); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  contexts.value = tree();
  apps.value = [app(CANVAS, "Canvas"), app(CREATIVE, "Creative"), app(EDITOR, "Editor")] as never;
  layout.value = { mode: 1, items: [pane("p")] } as never; focusedId.value = "p";
  wirePeopleHere();
  share("p");
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  __resetPeopleHereForTests(); resetYoursForTests();
  for (const id of [...sharedViews.value.keys()]) sharedForgot(id);
  discussionSheet.value = null; sharedInfos.value = new Map(); resetCollab(); contexts.value = null; layout.value = { mode: 1, items: [] }; apps.value = [];
  vi.restoreAllMocks();
});

describe("the faces", () => {
  it("are there only while somebody else has this very item open", () => {
    draw();
    expect(faces()).toBeNull();
    beat("me", "Ana", at("launch"), { mine: true });
    beat("bo", "Bo", at("budget"));
    beat("cy", "Cy", at("launch", { app: CREATIVE }));
    beat("di", "Di", undefined); // keeps what she has open to herself
    expect(faces()).toBeNull();
    beat("priya", "Priya", at("launch"));
    expect(must(faces()).getAttribute("aria-label")).toBe("Priya has this open");
    beat("leo", "Leo", at("launch"));
    expect(must(faces()).getAttribute("aria-label")).toBe("Leo and Priya have this open");
    beat("leo", "Leo", at("budget", { since: 6 }));
    beat("priya", "Priya", undefined, { bye: true });
    expect(faces()).toBeNull();
  });
  it("are three at most and then a number, and one in a narrow header", () => {
    for (const n of ["Ada", "Bo", "Cy", "Di", "Ed"]) beat(n, n, at("launch"));
    draw();
    expect(root.querySelectorAll(".tb-presence-av")).toHaveLength(3);
    expect(must(root.querySelector(".tb-presence-more")).textContent).toBe("+2");
    expect(must(faces()).getAttribute("aria-label")).toBe("Ada, Bo, Cy and 2 others have this open");
    draw({ compact: true });
    expect(root.querySelectorAll(".tb-presence-av")).toHaveLength(1);
    expect(must(root.querySelector(".tb-presence-more")).textContent).toBe("+4");
  });
  it("stay out of an app that draws its own, by its word or, until it says so, by the shell's list", () => {
    beat("priya", "Priya", at("launch")); beat("leo", "Leo", at("launch", { app: CREATIVE }));
    draw();
    expect(faces()).not.toBeNull();
    share("p", { ownPresence: true });
    expect(faces()).toBeNull();
    share("p", { appId: CREATIVE });
    expect(faces()).toBeNull();
    share("p", { appId: CREATIVE, ownPresence: false });
    expect(must(faces()).getAttribute("aria-label")).toBe("Leo has this open");
  });
  it("stay out of a file Editor has open together, and are on one that only has comments", () => {
    beat("priya", "Priya", at("live:plan", { app: EDITOR })); beat("leo", "Leo", at("file:plan", { app: EDITOR }));
    share("p", { appId: EDITOR, key: "live:plan" });
    draw();
    expect(faces()).toBeNull();
    share("p", { appId: EDITOR, key: "file:plan" });
    expect(must(faces()).getAttribute("aria-label")).toBe("Leo has this open");
  });
  it("are not looked up for a view out of sight, a personal copy or a personal workspace", () => {
    beat("priya", "Priya", at("launch"));
    share("away");
    expect([...peopleOnItems.value.keys()]).toEqual(["p"]);
    act(() => { setAppCollabMode(CANVAS, "personal"); });
    expect(peopleOnItems.value.size).toBe(0);
    act(() => { setAppCollabMode(CANVAS, "team"); contexts.value = { active: { workspace: "personal" }, local: [{ id: "personal", name: "Personal" }], accounts: [] } as never; });
    expect(peopleOnItems.value.size).toBe(0);
  });
  it("are the same answer when a heartbeat says nothing new, so nothing is drawn again", () => {
    beat("priya", "Priya", at("launch"));
    const first = peopleOnItems.value;
    beat("priya", "Priya", at("launch"));
    beat("bo", "Bo", at("budget"));
    expect(peopleOnItems.value).toBe(first);
  });
});

describe("the list they open", () => {
  it("says who and how they are, and offers Mention and Follow, and to hear about the item", () => {
    vi.spyOn(status, "statusOf").mockImplementation((id) => (id === "priya" ? { who: "priya", text: "Back at three", at: 1 } as never : undefined));
    beat("priya", "Priya", at("launch")); beat("leo", "Leo", at("launch"));
    draw(); discuss();
    const d = openList();
    expect(must(faces()).getAttribute("aria-expanded")).toBe("true");
    expect([...d.querySelectorAll(".people-name")].map((e) => e.textContent)).toEqual(["Leo", "Priya"]);
    expect([...d.querySelectorAll(".people-status")].map((e) => e.textContent)).toEqual(["Back at three"]);
    expect([...d.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Mention Leo in the discussion", "Follow Leo", "Mention Priya in the discussion", "Follow Priya", "Tell me what is new"]);
    expect(document.activeElement).toBe(button("Mention Leo in the discussion"));
  });
  it("opens the discussion with that person to mention, and leaves the keyboard to it", () => {
    beat("priya", "Priya", at("launch"));
    draw(); discuss(); openList();
    act(() => button("Mention Priya in the discussion").click());
    expect(discussionSheet.value).toMatchObject({ mode: "item", item: { key: "launch", title: "Launch plan" }, mention: { id: "priya", name: "Priya" } });
    expect(list()).toBeNull();
  });
  it("offers no Mention to someone who may only look, or while there is no discussion to be had", () => {
    beat("priya", "Priya", at("launch"));
    draw(); openList();
    expect([...must(list()).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Follow"]);
    act(() => { contexts.value = tree("viewer"); }); discuss();
    expect([...must(list()).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Follow"]);
  });
  it("follows in one press, says so the next time, and stops", async () => {
    beat("priya", "Priya", at("launch"));
    draw(); openList();
    act(() => button("Follow Priya").click()); await settle();
    expect(following.value?.id).toBe("priya");
    expect([list(), document.activeElement]).toEqual([null, faces()]);
    openList();
    act(() => button("Stop following Priya").click());
    expect(following.value).toBeNull();
    expect(list()).not.toBeNull();
  });
});

describe("Tell me what is new", () => {
  it("is about the item, not a person, and one press puts it on and off", () => {
    beat("priya", "Priya", at("launch"));
    draw(); discuss(); openList();
    const on = () => button("Tell me what is new").getAttribute("aria-pressed");
    expect(on()).toBe("false");
    act(() => button("Tell me what is new").click());
    expect([on(), following.value, itemIsYours(must(sharedViews.value.get("p")))]).toEqual(["true", null, true]);
    act(() => button("Tell me what is new").click());
    expect(on()).toBe("false");
  });
});

describe("when people leave", () => {
  it("an open list says that nobody is left, and closing it keeps the keyboard in the header", async () => {
    beat("priya", "Priya", at("launch"));
    draw(); openList();
    beat("priya", "Priya", undefined, { bye: true });
    expect(faces()).toBeNull();
    expect(must(list()).textContent).toContain("Nobody else has this open now.");
    expect(must(list()).contains(document.activeElement)).toBe(true);
    act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(button("View options"));
  });
  it("faces that had the keyboard hand it to the control beside them", async () => {
    beat("priya", "Priya", at("launch"));
    draw(); act(() => must(faces()).focus());
    beat("priya", "Priya", undefined, { bye: true }); await settle();
    expect(document.activeElement).toBe(button("View options"));
  });
});
