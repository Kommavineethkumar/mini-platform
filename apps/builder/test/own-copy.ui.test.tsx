// @vitest-environment happy-dom
// A teammate tells Builder something in their own copy of an app that others have too (docs/design/builder-says-first.md, "In a copy of
// one's own"): before the two versions drift apart it is said, and what was asked for is never lost.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import type { HostModel } from "../src/core/app/model";
import type { PromptMessage } from "../src/core/app/prompt";
import { sanitize } from "../src/core/app/sanitize";
import { Store } from "../src/core/persist";
import { openTeamApps, type TeamApps } from "../src/core/teamApps";
import type { TeamBuild } from "../src/core/teamBuild";
import { teamCopy } from "../src/core/teamCopy";
import { joinBuilding } from "../src/core/teamOwn";
import { App, type Host } from "../src/ui/App";
import { fakeTeam } from "./fakeTeam";

const header: AppHeader = { name: "Habits", description: "Tick what you did.", icon: "check", permissions: [] };
const html = (title = "Habits", foot = "Foot") => sanitize(`<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Habits</title>\n</head>\n<body>\n<main>\n<h1>${title}</h1>\n<p>List</p>\n<p>More</p>\n<p>${foot}</p>\n</main>\n<script>document.title = "Habits";</script>\n</body>\n</html>`).html;
const page = (title?: string, foot?: string) => ({ header, html: html(title, foot) });
const ASK = "Say even more";
const roots: HTMLElement[] = [], closing: { close(): void }[] = [];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
async function until<T>(what: string, check: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (let i = 0; i < 160; i++) { const v = await check(); if (v) return v; await settle(); }
  throw new Error(`Timed out waiting for ${what}: ${roots.map((r) => r.textContent).join(" | ").slice(0, 1500)}`);
}
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { b.click(); }); await settle(); };
afterEach(() => { for (const c of closing.splice(0)) c.close(); for (const r of roots.splice(0)) { act(() => { render(null, r); }); r.remove(); } });

/** Ben's Builder. Its model changes the third line, after `write` when `slow`, and says what a change means for people when it is asked that. */
async function bens(team: ReturnType<typeof fakeTeam>, slow = false, over: Partial<Host> = {}) {
  const root = document.createElement("div"); document.body.appendChild(root); roots.push(root);
  const store = new Store(null), calls: string[] = [];
  let write = () => {};
  const held = slow ? new Promise<void>((r) => { write = r; }) : Promise.resolve();
  const complete: HostModel["complete"] = async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
    const says = messages[0]?.content.includes("you say what the change means");
    calls.push(says ? "says" : "writes");
    if (!says) await held;
    yield { type: "text", text: says ? "PEOPLE: The list says more.\nRECORDS: Stays: Every habit is still there." : "@@SAY Done.\n<<<<<<< SEARCH\n<p>More</p>\n=======\n<p>Even more</p>\n>>>>>>> REPLACE" };
    yield { type: "done" };
  };
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model: { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
    teamApps: () => openTeamApps(team.person("ub", "Ben")), shared: { show: vi.fn(), onOpen: vi.fn(() => () => {}) },
    smoke: async () => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} }), ...over,
  };
  const button = (words: string, within: ParentNode = root) => { const all = [...within.querySelectorAll<HTMLButtonElement>("button")]; return all.find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === words) ?? all.find((b) => b.textContent?.trim() === words); };
  const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
  const log = () => root.querySelector('[role="log"]')?.textContent ?? "";
  const ask = async (words: string) => { const b = await until("the box", box); await act(async () => { b.value = words; b.dispatchEvent(new Event("input", { bubbles: true })); }); await press(button("Send")); };
  const kept = async () => { const [last] = [...await store.projects()].sort((a, b) => b.updatedAt - a.updatedAt); return (await store.project(last?.id ?? "")).app; };
  return { root, store, button, box, log, ask, kept, calls, write: async () => { await act(async () => { write(); }); await settle(); }, start: async (initial: Awaited<ReturnType<Store["create"]>>) => { await store.save(initial); act(() => { render(h(App, { initial, host }), root); }); await settle(); await settle(); } };
}
async function builtTogether(slow = false, over: Partial<Host> = {}) {
  const team = fakeTeam(), hers = await openTeamApps(team.person("ua", "Asha")) as TeamApps;
  await hers.show({ projectId: "ashas", name: "Habits", about: "", number: 1, page: page() });
  const key = hers.list()[0]?.key ?? "", build: TeamBuild = await hers.startBuild(key, { page: page(), note: "A habit tracker" });
  const his = await openTeamApps(team.person("ub", "Ben")) as TeamApps, there = await his.openBuild(key), [v] = there.versions(), [app] = his.list(), ben = await bens(team, slow, over);
  closing.push(hers, build, his, there);
  if (!v || !app) throw new Error("no app");
  await ben.start(await joinBuilding(await ben.store.create("Habits"), app, v, page(), his.name));
  await until("Ben's bar", () => ben.root.querySelector(".bd-mates")?.textContent?.includes("You have the newest version."));
  return { team, ben, build, add: async (note: string, p: ReturnType<typeof page>) => { const at = build.versions()[0]?.n ?? 0; await act(async () => { await build.add({ after: at, note, page: p }); }); await settle(); } };
}
async function copied() {
  const team = fakeTeam(), hers = await openTeamApps(team.person("ua", "Asha")) as TeamApps, his = await openTeamApps(team.person("ub", "Ben")) as TeamApps, ben = await bens(team);
  closing.push(hers, his);
  const show = async (number: number, p: ReturnType<typeof page>, changed = "") => { await act(async () => { await hers.show({ projectId: "ashas", name: "Habits", about: "", number, changed, page: p }); }); await settle(); };
  await show(1, page());
  const [app] = his.list();
  if (!app) throw new Error("no app");
  await ben.start(await teamCopy(await ben.store.create("Habits"), app, page()));
  await settle();
  return { team, ben, show };
}

describe("a change to one's own of an app that is built together", () => {
  it("goes on by itself while nothing is new, and says that only this one changes", async () => {
    const { ben } = await builtTogether(true);
    await ben.ask(ASK);
    await until("whose app it is", () => ben.log().includes("This changes only your app. The others can look at it, and get it when you add it."));
    expect(ben.button("Bring it in first")).toBeUndefined();
    await ben.write();
    await until("the change", async () => (await ben.kept())?.html.includes("Even more"));
    expect(ben.calls).toEqual(["writes"]);
  });
  it("waits when somebody added something, and goes on with it once that is in", async () => {
    const { ben, add } = await builtTogether();
    await add("Call it Our habits", page("Our habits"));
    await ben.ask(ASK);
    await until("what is new", () => ben.log().includes("Asha added “Call it Our habits”. Your app doesn't have it yet."));
    expect(ben.log()).toContain(ASK); expect(ben.calls).toEqual([]);
    // The bar over the app says it, and leaves the buttons to the chat.
    expect(ben.button("Bring it in")).toBeUndefined();
    await press(ben.button("Bring it in first"));
    const app = await until("both", async () => { const a = await ben.kept(); return a?.html.includes("Even more") ? a : undefined; });
    expect(app.html).toContain("Our habits");
    expect(app.turns.map((t) => t.ask).slice(-2)).toEqual(["Bring in what Asha added.", ASK]);
    expect(ben.log()).not.toContain("Your app doesn't have it yet");
  });
  it("makes it without that when the person says so, and does not ask again until there is more", async () => {
    const { ben, add } = await builtTogether();
    await add("Call it Our habits", page("Our habits"));
    await ben.ask(ASK);
    await press(await until("the other way", () => ben.button("Change mine without it")));
    await until("the change", async () => (await ben.kept())?.html.includes("Even more"));
    expect((await ben.kept())?.html).not.toContain("Our habits");
    const before = ben.calls.length;
    await ben.ask("Say something else");
    await until("the next one to start", () => ben.calls.length > before);
    await until("it to end", () => ben.button("Send"));
    await add("A line at the end", page("Our habits", "The end"));
    await ben.ask("And another");
    await until("it to be said again", () => ben.log().includes("Asha added 2 changes. Your app doesn't have them yet."));
  });
  it("changes nothing on Not now, and gives the words back", async () => {
    const { ben, add } = await builtTogether();
    await add("Call it Our habits", page("Our habits"));
    await ben.ask(ASK);
    await press(await until("Not now", () => ben.button("Not now")));
    expect(ben.box()?.value).toBe(ASK);
    expect(ben.calls).toEqual([]);
    expect((await ben.kept())?.turns).toHaveLength(1);
    // The bar has its buttons again.
    expect(ben.button("Bring it in")).toBeTruthy();
  });
  it("gives the words back to look at again when what was added sounds like what is asked for", async () => {
    const { ben, add } = await builtTogether();
    await add("Say more in the list", page("Habits", "More words"));
    await ben.ask("Say more in the list please");
    await until("that it may be there", () => ben.log().includes("Asha added “Say more in the list”, which sounds like this."));
    await press(ben.button("Bring it in"));
    await until("it to be in", async () => (await ben.kept())?.html.includes("More words"));
    await until("the words", () => ben.box()?.value === "Say more in the list please");
    expect(ben.calls).toEqual([]);
  });
  it("says that a teammate made the same, and shows it", async () => {
    const { ben, build } = await builtTogether();
    await act(async () => { await build.share({ n: 1, note: "Add a due date", page: page("Habits", "Due") }); });
    await ben.ask("Show the due date");
    await until("whose it is", () => ben.log().includes("Asha made “Add a due date”, which sounds like this. It isn't in the app yet."));
    await press(ben.button("See it", ben.root.querySelector('[role="log"]') ?? undefined));
    await until("the look at it", () => ben.root.querySelector(".bd-theirs iframe"));
    await press(ben.button("Back to your app"));
    await until("the words", () => ben.box()?.value === "Show the due date");
    // Known by now: sent again, it is made.
    await press(ben.button("Send"));
    await until("the change", async () => (await ben.kept())?.html.includes("Even more"));
  });
  it("says what a change means for the people who use the app, once its maker's Builder said that there are some", async () => {
    const { ben, build } = await builtTogether(true);
    await act(async () => { await build.setUsed(); });
    await settle();
    await ben.ask(ASK);
    await until("the words for people", () => ben.log().includes("The list says more."));
    expect(ben.log()).toContain("Only your app changes now. People get this once you add it and Asha shares the next version.");
    expect(ben.log()).not.toContain("until you share this one");
    await ben.write();
    await until("the change", async () => (await ben.kept())?.html.includes("Even more"));
    expect(ben.calls).toEqual(["says", "writes"]);
  });
  it("waits with a change in line as well, and what stands behind it waits too", async () => {
    const { ben, add } = await builtTogether(true, { settings: () => ({ labsLineUp: true }) });
    await ben.ask(ASK);
    await until("the first to run", () => ben.log().includes("This changes only your app."));
    const line = async (words: string) => { const b = ben.box(); if (!b) throw new Error("no box"); await act(async () => { b.value = words; b.dispatchEvent(new Event("input", { bubbles: true })); }); await act(async () => { b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(); };
    await line("Second change"); await line("Third change");
    await add("Call it Our habits", page("Our habits"));
    await ben.write();
    await until("what is new", () => ben.log().includes("Asha added “Call it Our habits”. Your app doesn't have it yet."));
    const before = ben.calls.length;
    await press(ben.button("Not now"));
    expect(ben.box()?.value).toBe("Second change");
    expect(ben.log()).toContain("Third change");
    await settle(); await settle();
    expect(ben.calls).toHaveLength(before);
    expect(ben.log()).toContain("1 change is waiting until you say");
  });
  it("hears that people use the app from the Builder of whoever shared it", async () => {
    const { team, ben, build } = await builtTogether();
    const app = await ben.kept(), [v] = build.versions(), hers = await bens(team, false, { teamApps: () => openTeamApps(team.person("ua", "Asha")) });
    if (!app || !v) throw new Error("no app");
    expect(build.used()).toBe(false);
    const fresh = await hers.store.create("Habits");
    await hers.start({ ...fresh, name: "Habits", app, build: { app: build.key, number: v.n, version: v.version, page: page().html, step: app.turns[0]?.id ?? "" }, sent: [{ version: "1.0.1", turn: app.turns[0]?.id ?? "", out: ["shared"] }] });
    await until("the others to know", () => build.used());
  });
  it("does not stand in the way while the person is offline", async () => {
    const { team, ben, add } = await builtTogether();
    await add("Call it Our habits", page("Our habits"));
    team.state.status = "offline";
    await act(async () => { team.become("ub", true); });
    await ben.ask(ASK);
    await until("the change", async () => (await ben.kept())?.html.includes("Even more"));
  });
});

describe("a change to a copy of a teammate's app", () => {
  it("says whose app stays as it is, and then how the teammate can have it too", async () => {
    const { ben } = await copied();
    await ben.ask(ASK);
    await until("the change", async () => (await ben.kept())?.html.includes("Even more"));
    await until("the offer", () => ben.log().includes("Only your copy has this. Asha can have it too."));
    await press(ben.button("Suggest it to Asha…"));
    await until("the window for it", () => document.querySelector('[role="dialog"]')?.textContent?.includes("Asha"));
  });
  it("waits when the teammate shows a newer version, and puts it together with the copy first", async () => {
    const { ben, show } = await copied();
    await show(2, page("My habits"), "A new title");
    await ben.ask(ASK);
    await until("what is new", () => ben.log().includes("Asha shows version 2 of Habits now. Your copy has version 1. New in it: “A new title”."));
    expect(ben.root.textContent).not.toContain("which you copied");
    await press(ben.button("Bring it in first"));
    const app = await until("both", async () => { const a = await ben.kept(); return a?.html.includes("Even more") ? a : undefined; });
    expect(app.html).toContain("My habits");
    expect(app.turns.at(-2)?.ask).toBe("Use version 2 from Asha.");
  });
  it("lets the person choose where both changed the same, and goes on after that", async () => {
    const { ben, show } = await copied();
    await ben.ask(ASK);
    await until("the first change", async () => (await ben.kept())?.html.includes("Even more"));
    await show(2, { header, html: html().replace("<p>More</p>", "<p>Hers</p>") }, "Other words");
    await ben.ask("Make the title bigger");
    await press(await until("the way to bring it in", () => ben.button("Bring it in first")));
    await until("the choice", () => ben.root.textContent?.includes("changed the same part"));
    await press(await until("her version", () => { const b = ben.button("Use this version"); return b?.disabled ? undefined : b; }));
    await until("her version in the copy", async () => (await ben.kept())?.turns.some((t) => t.ask === "Use version 2 from Asha."));
    await until("the change after it to start", () => ben.log().includes("Make the title bigger") && !ben.log().includes("shows version 2 of Habits now"));
    expect(ben.box()?.value).toBe("");
  });
});
