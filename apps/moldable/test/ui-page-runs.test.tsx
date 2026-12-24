// @vitest-environment happy-dom
// Telling the team how a shared page ran: Sam's screen here, and Kim's rooms beside it over the same portals.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRole } from "@mini/types";
import { Interpreter } from "../src/core/lang/interp";
import { newPage, newSnippet } from "../src/core/notebook";
import { pageMark, runEntry, runKey, type PageRun } from "../src/core/pageRuns";
import { entryOf } from "../src/core/pins";
import { Session } from "../src/core/session";
import { text } from "../src/core/views";
import { savePage } from "../src/pages";
import type { TeamAccess } from "../src/services";
import { openTeamBook, type TeamBook } from "../src/teamBook";
import { openTeamPins, type TeamPins } from "../src/teamPins";
import { openTeamValue } from "../src/teamValue";
import { openTeamViews } from "../src/teamViews";
import { Notebook } from "../src/ui/Notebook";
import { makeProps } from "./surface-fixtures";
import { device, portal, teamScope } from "./teamNet";
import { click, mount, must, settle } from "./ui-helpers";

const FAILS = "throw new Error('No /Users/sam/acme/cities.csv here\\nat line 9')";
let pages: ReturnType<typeof portal>, net: ReturnType<typeof portal>, kim: TeamBook, hers: TeamPins, current: ReturnType<typeof mount> | undefined, id = "";
const ran = vi.spyOn(Interpreter.prototype, "run");
const parts = () => must(kim.page(id)).snippets;
beforeEach(async () => {
  pages = portal(); net = portal();
  kim = await openTeamBook(device(teamScope("member", "Kim"), pages));
  hers = await openTeamPins(device(teamScope("member", "Kim"), net));
  id = await kim.share({ title: "Plan", snippets: [newSnippet("text", "Where we sell"), newSnippet("script", "1 + 1"), newSnippet("script", FAILS), newSnippet("example", "example('two', () => assertEq(1 + 1, 2)); example('three', () => assertEq(1, 3))")] });
  ran.mockClear();
});
afterEach(async () => { current?.unmount(); current = undefined; hers.close(); await kim.close(); });

async function open({ role = "member" as CollabRole, over = {} as Partial<TeamAccess>, at = "Plan" } = {}) {
  const dev = device(teamScope(role, "Sam"), pages), pinDev = device(teamScope(role, "Sam"), net);
  const team: TeamAccess = {
    where: () => ({ key: dev.scope().key, name: dev.scope().label.workspace }), onWhere: (f) => dev.onScope(f),
    open: () => openTeamBook(dev), openViews: () => openTeamViews(dev), openPins: () => openTeamPins(pinDev), openValue: (key) => openTeamValue(pinDev, key), session: () => new Session(), ...over,
  };
  const t = makeProps({ team });
  await savePage(t.store, { ...newPage("Diary"), snippets: [newSnippet("script", "1")] });
  current = mount(<Notebook {...t.props} />);
  await settle();
  await click(current.byText('[role="option"]', at));
  await settle();
  return current;
}
const button = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === want);
const press = async (want: string) => { await click(must(button(want), want)); await settle(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const line = () => must(current).q(".sf-ran .mini-disc-head")?.textContent;
const people = () => must(current).qa(".sf-ran-people > li").map((li) => li.textContent);
const share = async () => { await press("Run page"); await press("Share how it ran…"); await click(must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === "Share how it ran"))); await settle(); };
const kimRan = async (over: Partial<PageRun> = {}) => { await hers.shareRun(id, runEntry({ mark: pageMark(parts()), scripts: 3, failed: [], stopped: 0, examples: 2, passed: 2, ...over })); await settle(); };
const change = async (i: number, source: string) => { kim.write(id, must(parts()[i]).id, source); await kim.flush(); await settle(); };

describe("telling how a page ran", () => {
  it("shows exactly what goes, sends that on the press and nothing before it", async () => {
    const ui = await open();
    expect(button("Share how it ran…")).toBeUndefined();
    await press("Run page");
    expect(ui.q(".sf-ran-mine")?.textContent).toBe("For you, 1 of 3 snippets failed, 1 of 2 examples passed.Share how it ran…");
    await press("Share how it ran…");
    expect(must(dialog()).querySelector('[aria-label="What everyone sees"]')?.textContent).toBe("Snippet 3 failed for Sam: No cities.csv here1 of 3 snippets failed, 1 of 2 examples passed");
    const words = must(dialog()).textContent ?? "";
    expect(words).toContain("Everyone in Design sees this at the top of the page.");
    expect(words).toContain("SharedWhat you see above, with your nameWhich version of the page you ranNot sharedYour results, the lines the scripts printed, and the files they read");
    expect(words).not.toMatch(/Users|acme|line 9/);
    expect(net.entries.size).toBe(0);
    await click(must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === "Share how it ran"))); await settle();
    expect(dialog()).toBeNull();
    expect(net.live()).toEqual({ [runKey("usr_sam", id)]: { v: 1, by: "Sam", mark: pageMark(parts()), scripts: 3, stopped: 1, examples: 2, passed: 1, failed: [{ part: must(parts()[2]).id, n: 3, error: "No cities.csv here" }] } });
    expect(line()).toBe("Snippet 3 failed for you: No cities.csv hereJust now");
    expect(ui.host.textContent).toContain("Shared how it ran.");
    expect(button("Share how it ran…")).toBeUndefined();
    expect(document.activeElement).toBe(ui.q(".sf-ran .mini-disc-head"));
    expect(hers.ranOf(id)).toMatchObject([{ by: "Sam", mine: false }]);
  });

  it("has one entry for each person, which the next one replaces and its owner removes", async () => {
    await kimRan();
    const ui = await open();
    await share();
    expect(line()).toBe("Failed for you. Ran for Kim");
    await change(2, "2");
    expect(line()).toBe("Failed for you. Ran for KimFor an older version");
    await press("Run page"); await press("Share how it ran…");
    expect(must(dialog()).textContent).toContain("It takes the place of what you shared before.");
    await click(must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === "Share how it ran"))); await settle();
    // Those of the page as it is now are what counts; the older one is inside.
    expect(line()).toBe("1 of 2 examples failed for youJust now");
    expect(Object.keys(net.live()).sort()).toEqual([runKey("usr_kim", id), runKey("usr_sam", id)]);
    await click(ui.q(".sf-ran .mini-disc-head"));
    expect(people()).toEqual(["You Just now3 snippets ran, 1 of 2 examples passedRemove how it ran for me", "Kim Just now, for an older version3 snippets ran, 2 of 2 examples passed"]);
    must(button("Remove how it ran for me")).focus();
    await press("Remove how it ran for me");
    expect(Object.keys(net.live())).toEqual([runKey("usr_kim", id)]);
    expect(ui.host.textContent).toContain("Removed how it ran for you.");
    expect(document.activeElement).toBe(ui.q(".sf-ran .mini-disc-head"));
  });

  it("is offered for the page as it ran only", async () => {
    await open();
    await press("Run page");
    await change(0, "Other words");
    expect(button("Share how it ran…")).toBeTruthy();
    await press("Share how it ran…");
    await change(1, "3");
    expect(must(dialog()).textContent).toContain("Someone changed its scripts since, so it reads as an older version");
    await press("Cancel");
    expect(button("Share how it ran…")).toBeUndefined();
  });

  it("stops at what looks like a secret", async () => {
    await change(2, "throw new Error('no user for password=hunter22')");
    await open();
    await press("Run page"); await press("Share how it ran…");
    expect(must(dialog()).textContent).toContain("The error of snippet 3 looks like it holds a secret, so this cannot be shared.");
    expect(button("Share how it ran")?.disabled).toBe(true);
    expect(net.entries.size).toBe(0);
  });

  it("waits for a connection, and says so when the team refuses it later", async () => {
    const ui = await open();
    await press("Run page");
    net.offline("sam"); await settle();
    await press("Share how it ran…");
    expect(must(dialog()).textContent).toContain("You are offline. It goes to the team when you are back online.");
    await click(must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === "Share how it ran"))); await settle();
    expect(line()).toContain("Just now, waiting for a connection");
    net.refuse(true); net.online("sam"); await settle();
    expect(ui.host.textContent).toContain("How a page ran for you did not reach the team: it was refused once you were back online.");
    expect(line()).toBeUndefined();
  });

  it("says so in the dialog when it does not go, and clears away the person's own of pages that are gone", async () => {
    const sam = await openTeamPins(device(teamScope("member", "Sam"), net)), was = runEntry({ mark: "m", scripts: 1, failed: [], stopped: 0, examples: 0, passed: 0 });
    await sam.shareRun("w_gone", was); await sam.pin("w_gone", "s_1", entryOf(text("x"), "x")); await hers.shareRun("w_gone", was);
    sam.close();
    await open();
    await press("Run page"); await press("Share how it ran…");
    net.refuse(true);
    const go = () => click(must([...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === "Share how it ran")));
    await go(); await settle();
    expect(must(dialog()).textContent).toContain("Nothing was changed for the team. Check your connection, then try again.");
    net.refuse(false);
    await go(); await settle();
    expect(Object.keys(net.live()).sort()).toEqual([runKey("usr_kim", "w_gone"), runKey("usr_sam", id)]);
  });

  it("never happens on a page of the person's own, nor on one without scripts, nor for a person who may only look", async () => {
    const openPins = vi.fn();
    await open({ at: "Diary", over: { openPins } });
    await press("Run page");
    expect(must(current).q(".sf-done")).toBeTruthy();
    expect(button("Share how it ran…")).toBeUndefined();
    expect(openPins).not.toHaveBeenCalled();
    current?.unmount();
    await kim.share({ title: "Words", snippets: [newSnippet("text", "a")] });
    await open({ at: "Words" });
    await press("Run page");
    expect(button("Share how it ran…")).toBeUndefined();
    current?.unmount();
    await kimRan();
    await open({ role: "viewer" });
    await press("Run page");
    expect(button("Share how it ran…")).toBeUndefined();
    expect(line()).toBe("Ran for KimJust now");
  });
});

describe("how it ran for a teammate", () => {
  it("is read without running anything, leads to the snippet that failed, and says when it is for an older version", async () => {
    const at = must(parts()[2]).id;
    await kimRan({ stopped: 1, failed: [{ part: at, n: 3, error: "x is not defined" }] });
    const ui = await open();
    expect(line()).toBe("Snippet 3 failed for Kim: x is not definedJust now");
    await click(ui.q(".sf-ran .mini-disc-head"));
    expect(people()).toEqual(["Kim Just now1 of 3 snippets failed, 2 of 2 examples passedSnippet 3: x is not definedGo to snippet 3"]);
    expect(button("Remove how it ran for me")).toBeUndefined();
    await press("Go to snippet 3");
    const there = must(ui.qa(".sf-snip")[2]);
    expect(document.activeElement).toBe(there);
    expect(there.dataset.found).toBe("");
    // A teammate moves it: it is named by where it is now. The page's scripts then run in another order, so this is an older version.
    kim.move(id, at, -1); await settle();
    expect(line()).toBe("Snippet 2 failed for Kim: x is not definedJust now, for an older version");
    kim.removePart(id, at); await settle();
    expect(line()).toBe("Snippet 3 failed for Kim: x is not definedJust now, for an older version");
    expect(ui.qa(".sf-ran-people button")).toEqual([]);
    expect(ran).not.toHaveBeenCalled();
  });

  it("does not show under another name than its writer's, and goes when its owner removes it or access is taken away", async () => {
    await open();
    await act(async () => { net.plant(runKey("usr_lee", id), { ...runEntry({ mark: "m", scripts: 1, failed: [], stopped: 0, examples: 0, passed: 0 }), by: "Lee" }); }); await settle();
    expect(line()).toBeUndefined();
    await kimRan();
    expect(line()).toBe("Ran for KimJust now");
    await hers.remove(must(hers.runs[0])); await settle();
    expect(line()).toBeUndefined();
    await kimRan();
    await act(async () => { net.status("access-removed"); }); await settle();
    expect(line()).toBeUndefined();
  });
});
