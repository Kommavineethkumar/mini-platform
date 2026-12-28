// @vitest-environment happy-dom
// "What your team can do": who is offered the list, what is in it for them, and that each line opens what it names.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { closeTeam, teamSheet } from "../state/aboutStore";
import { rankItems } from "../state/rank";
import { readAnew } from "../state/sameRead";
import { canDoSheet, closeCanDo, openCanDo, teamJobs } from "../state/canDoStore";
import { awaySheet, closeAway } from "../state/coverStore";
import { rulesSheet } from "../state/teamRulesOpen";
import { closeGoals, goalsSheet } from "../state/goalsStore";
import { closeDiscussions, discussionSheet } from "../state/itemDiscussions";
import { peopleOpen } from "../state/peopleHere";
import { sharedForgot, sharedInfos, sharedRef, sharedSaid, sharedViews } from "../state/sharedItems";
import { apps, contexts, focusedId, layout, paletteOpen, paletteSeed } from "../state/store";
import { activitySheet, closeActivity } from "../state/teamActivity";
import { lookAlone, resetAloneForTests } from "../state/teamSize";
import { closeShelf, shelfSheet } from "../state/teamShelf";
import { pollsSheet } from "../state/pollsStore";
import { closeWhoSees, seeSheet } from "../state/whoCanSeeStore";
import { askSheet, closeAsk } from "../state/whoToAskStore";
import { must } from "../testSupport";
import { CanDoDialog } from "./CanDoDialog";
import { paletteCommands, runCommand } from "./commands";

const portal = vi.hoisted(() => ({ members: [] as { userId: string; name: string; role: string }[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, req: async () => ({ head: 0, entries: {} }), api: { ...m.api, portal: async (_a: string, _m: string, path: string) => (path.includes("members") ? { members: portal.members } : {}) } };
});

let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const row = (title: string) => must([...must(dialog()).querySelectorAll<HTMLButtonElement>(".team-list button")].find((b) => b.textContent?.startsWith(title)));
const groups = () => teamJobs.value.map((g) => [g.title, ...g.jobs.map((j) => j.title)]);
const offered = () => paletteCommands().some((c) => c.name === "canDo" && c.available?.() !== false);
const be = (role: string, workspace = "acc/ws", org = "member") => {
  contexts.value = { active: workspace === "acc/ws" ? { account: "acc", org: "org", workspace } : { workspace }, local: [{ id: "local:me", name: "Mine" }],
    accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: org, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] } as never;
};
const ASHA = { userId: "u_asha", name: "Asha", role: "admin" }, ME = { userId: "u_me", name: "Ben", role: "member" };

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetAloneForTests(); readAnew(); portal.members = [ME, ASHA]; be("member");
  act(() => render(h(CanDoDialog, {}), root)); await flush();
});
afterEach(() => { act(() => { closeCanDo(); closeTeam(); closeAway(); closeGoals(); closeDiscussions(); closeActivity(); closeShelf(); closeWhoSees(); closeAsk(); peopleOpen.value = false; paletteOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; layout.value = { ...layout.value, items: [] }; });

describe("What your team can do", () => {
  it("is found by the question as people ask it", () => {
    const rows = paletteCommands().map((c) => ({ id: c.name, kind: "view" as const, title: c.title, sub: c.sub, keywords: c.keywords }));
    for (const q of ["what can my team do", "what can we do", "what can the team do", "team help", "collaborate"]) expect([q, rankItems(rows, q)[0]?.id]).toEqual([q, "canDo"]);
  });
  it.each([
    ["who is online", "openPeopleHere"], ["who's online", "openPeopleHere"], ["out of office", "goAway"], ["i'm on leave", "goAway"], ["org chart", "meetTeam"], ["team directory", "meetTeam"],
    ["what did i miss", "openWhatChanged"], ["recent changes", "openWhatChanged"], ["decisions log", "openDiscussions"], ["important links", "openTeamShelf"], ["resources", "openTeamShelf"],
    ["cover for me", "goAway"], ["i need help", "whoToAsk"], ["when a task is done", "teamRules"], ["introduce myself", "introduceMe"],
  ])("finds what a team does by the words people would type: %s", (q, name) => {
    const rows = paletteCommands().filter((c) => c.available()).map((c) => ({ id: `command:${c.name}`, kind: "view" as const, title: c.title, sub: c.sub, keywords: c.keywords }));
    expect(rankItems(rows, q)[0]?.id).toBe(`command:${name}`);
  });
  it("lists ten everyday jobs in three groups, and the command bar opens it", () => {
    expect(offered()).toBe(true);
    paletteOpen.value = true;
    act(() => { runCommand("canDo"); });
    expect([paletteOpen.value, must(dialog()).getAttribute("aria-label")]).toEqual([false, "What your team can do in Design"]);
    expect(groups()).toEqual([
      ["Work together", "Find what your team talks about", "See who is here now", "Open what your team works from", "Let the next step happen by itself", "Ask everyone a question"],
      ["Keep up", "See what changed", "See what you are working toward", "Say you are going away"],
      ["Know your team", "Meet your team", "Find out who to ask", "Check who can see this"],
    ]);
  });

  it.each<[string, () => boolean]>([
    ["Find what your team talks about", () => discussionSheet.value?.mode === "list"], ["See who is here now", () => peopleOpen.value], ["Open what your team works from", () => shelfSheet.value !== null], ["Let the next step happen by itself", () => rulesSheet.value !== null], ["Ask everyone a question", () => pollsSheet.value !== null],
    ["See what changed", () => activitySheet.value !== null], ["See what you are working toward", () => goalsSheet.value !== null], ["Say you are going away", () => awaySheet.value !== null],
    ["Meet your team", () => teamSheet.value !== null], ["Find out who to ask", () => askSheet.value !== null], ["Check who can see this", () => seeSheet.value !== null],
  ])("%s opens it and puts the list away", (title, up) => {
    act(() => openCanDo());
    expect(up()).toBe(false);
    act(() => row(title).click());
    expect([dialog(), canDoSheet.value, up()]).toEqual([null, null, true]);
  });

  it("lets what a job does wrap, so that larger text cuts none of it", () => {
    act(openCanDo);
    const rows = [...must(dialog()).querySelectorAll(".team-list .mini-lr")];
    expect([rows.length, rows.every((r) => r.hasAttribute("data-wrap"))]).toEqual([11, true]);
  });

  it("starts with what is in front, when the team can talk about it", async () => {
    const app = "dev.mini.notes";
    await act(async () => {
      apps.value = [{ id: app, enabled: true, manifest: { id: app, name: "Notes", version: "1", contributes: {} } }] as never;
      layout.value = { ...layout.value, items: [{ id: "p", appId: app, viewId: "main", slot: "pane" }] } as never; focusedId.value = "p";
      sharedSaid("p", { appId: app, viewId: "main", key: "plan", title: "Launch plan", bound: contexts.value?.active as never });
    });
    await flush();
    const it = must(sharedViews.value.get("p"));
    act(() => { sharedInfos.value = new Map([[sharedRef(it.scope.key, app, "plan"), { available: true, comments: 0, unread: 0, resolved: false }]]); });
    expect(groups()[0][1]).toBe("Talk about “Launch plan”");
    act(() => openCanDo());
    act(() => row("Talk about").click());
    expect([dialog(), discussionSheet.value !== null]).toEqual([null, true]);
    act(() => { sharedForgot("p"); sharedInfos.value = new Map(); focusedId.value = null; apps.value = []; });
  });

  it("offers somebody who may only look nothing they cannot do", () => {
    act(() => be("viewer"));
    expect(groups().flat()).not.toContain("Say you are going away");
    expect(groups().flat()).toContain("Find out who to ask");
  });
  it("tells somebody who may only look what they can read, and what is theirs to write", () => {
    act(() => { apps.value = [{ id: "dev.mini.notes", enabled: true, manifest: { id: "dev.mini.notes", name: "Notes", version: "1", contributes: {} } }] as never; be("viewer"); });
    expect(groups()).toEqual([
      ["Open and read", "Find what your team talks about", "See what changed", "See what you are working toward", "Open what your team works from", "See what everyone was asked", "See what happens here by itself"],
      ["Write", "Write a note for yourself", "Write to a teammate"],
      ["Know your team", "See who is here now", "Meet your team", "Find out who to ask", "Check who can see this"],
    ]);
    act(() => openCanDo());
    expect(must(dialog()).getAttribute("aria-label")).toBe("What you can do in Design");
    expect(must(must(dialog()).querySelector(".look-only p")).textContent).toBe("You are a viewer in Design, so you can look, but not change anything. An admin of the workspace can change that.");
    expect([...must(dialog()).querySelectorAll("button")].map((x) => x.textContent)).not.toContain("Try new things for teams…");
    act(() => row("See what happens here by itself").click());
    expect(rulesSheet.value).not.toBeNull();
    act(() => { apps.value = []; });
  });
  it("starts a note of their own in the command bar", () => {
    act(() => { apps.value = [{ id: "dev.mini.notes", enabled: true, manifest: { id: "dev.mini.notes", name: "Notes", version: "1", contributes: {} } }] as never; be("viewer"); openCanDo(); });
    act(() => row("Write a note for yourself").click());
    expect([dialog(), paletteOpen.value, paletteSeed.value]).toEqual([null, true, "new note "]);
    act(() => { apps.value = []; paletteSeed.value = ""; });
  });
  it("offers a guest no message, and says that they are one", () => {
    act(() => be("viewer", "acc/ws", "guest"));
    expect(groups().flat()).not.toContain("Write to a teammate");
    act(() => openCanDo());
    expect(must(must(dialog()).querySelector(".look-only p")).textContent).toContain("You are a guest of Acme.");
    act(() => must([...must(dialog()).querySelectorAll("button")].find((x) => x.textContent === "Ask for access…")).click());
    expect(seeSheet.value?.ask).toBe(true);
  });
  it("is called by what it holds, wherever it is offered", () => {
    const title = () => must(paletteCommands().find((c) => c.name === "canDo")).title;
    expect(title()).toBe("What your team can do here…");
    act(() => be("viewer"));
    expect(title()).toBe("What you can do here…");
  });

  it("opens Labs at the switches for a team", () => {
    act(() => openCanDo());
    act(() => must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === "Try new things for teams…")).click());
    const at = layout.value.items.find((i) => JSON.stringify(i).includes("labs-set-team"));
    expect([dialog(), at !== undefined]).toEqual([null, true]);
  });

  it("is not there for somebody alone, or in a workspace of one's own", async () => {
    portal.members = [ME];
    await act(() => lookAlone());
    expect(offered()).toBe(false);
    act(() => openCanDo());
    expect(dialog()).toBeNull();
    act(() => be("member", "local:me"));
    expect([offered(), teamJobs.value]).toEqual([false, []]);
  });

  it("goes away when another place comes to the front", () => {
    act(() => openCanDo());
    expect(dialog()).not.toBeNull();
    act(() => be("member", "local:me"));
    expect([dialog(), canDoSheet.value]).toEqual([null, null]);
  });
});
