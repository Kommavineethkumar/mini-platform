// @vitest-environment happy-dom
// Showing an app to the team from both sides (docs/design/builder-team-apps.md): the maker shows it from More, a teammate finds it on
// Start, tries it, says something and copies it, and the maker reads that and asks for the change.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SharedInfo } from "@mini/sdk";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import { applyStyle, parseStyle } from "../src/core/app/look";
import type { HostModel } from "../src/core/app/model";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { HANDOFF_KEY, teamAppParam } from "../src/core/handoff";
import { openTeamApps, type TeamApp, type TeamApps, type TeamPage } from "../src/core/teamApps";
import { teamCopy } from "../src/core/teamCopy";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { moreRows } from "../src/ui/Header";
import { TeamGone } from "../src/ui/TeamGone";
import { shelfLine } from "../src/ui/TeamShelf";
import { newComments, sinceSeen, teamNews } from "../src/ui/useTeamApps";
import { fakeTeam } from "./fakeTeam";

const header: AppHeader = { name: "Habits", description: "Tick what you did.", icon: "check", permissions: [] };
const page = (label: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Habits</title></head><body><main><h1>${label}</h1></main></body></html>`;
const model: HostModel = { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };

const roots: HTMLElement[] = [];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
async function until(what: string, check: () => unknown) {
  for (let i = 0; i < 100; i++) { if (check()) return; await settle(); }
  throw new Error(`Timed out waiting for ${what}`);
}
async function builder(team: ReturnType<typeof fakeTeam>, id: string, name: string, over: Partial<Host> = {}, canWrite = true) {
  const root = document.createElement("div"); document.body.appendChild(root); roots.push(root);
  const store = new Store(null), shared = { show: vi.fn(), onOpen: vi.fn((_: (key: string) => void) => () => {}), did: vi.fn(), gone: vi.fn() };
  let seen: unknown = null;
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model, shared,
    teamApps: () => openTeamApps(team.person(id, name, {}, canWrite)), teamSeen: { get: async () => seen, set: async (v) => { seen = v; } }, ...over,
  };
  const start = async (initial: Draft) => { act(() => { render(h(App, { initial, host }), root); }); await settle(); await settle(); };
  /** Everything on this person's screen: their own frame, and the dialog or menu that is open. */
  const buttons = (within: ParentNode) => [...within.querySelectorAll<HTMLButtonElement>("button")];
  // By its name, or by the words on it: a row's button is named after its row too ("Reply: Make it bigger").
  const button = (words: string, within: ParentNode = root) => buttons(within).find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === words) ?? buttons(within).find((b) => b.textContent?.trim() === words);
  return { root, store, shared, start, button, seen: () => seen };
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { b.click(); }); await settle(); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement | null | undefined, words: string) => { if (!el) throw new Error("no box"); await act(async () => { el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
afterEach(() => { for (const r of roots.splice(0)) { act(() => { render(null, r); }); r.remove(); } });

async function ashasApp(store: Store): Promise<Draft> {
  const fresh = await store.create("Habits");
  let app = await commit(undefined, { html: page("One"), header, ask: "A habit tracker", status: "done", at: 1 });
  app = await commit(app, { html: page("Two"), ask: "Call it two", status: "done", at: 2 });
  const draft = { ...withApp(fresh, app), name: "Habits" };
  await store.save(draft);
  return draft;
}
async function shown() {
  const team = fakeTeam(), asha = await builder(team, "ua", "Asha"), draft = await ashasApp(asha.store);
  await asha.start(draft);
  await press(asha.button("More"));
  const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  await press(rows.find((r) => r.textContent?.trim() === "Show to the team…"));
  await until("the dialog", dialog);
  return { team, asha, draft };
}

/** The maker's window, from More, once the team's room is open. */
async function whatTheySay(who: Awaited<ReturnType<typeof builder>>) {
  await until("the row for it", async () => {
    await press(who.button("More"));
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.trim() === "What the team says");
    if (row) await press(row); else await press(who.button("More"));
    return row;
  });
  await until("the dialog", dialog);
}

describe("showing an app to the team", () => {
  it("is offered only where there is a team", () => {
    const base = { visual: false, bot: false, org: false, app: true };
    expect(moreRows(base).map((r) => r.label)).not.toContain("Show to the team…");
    expect(moreRows({ ...base, team: "show" }).map((r) => r.label)).toContain("Show to the team…");
    expect(moreRows({ ...base, team: "shown" }).map((r) => r.label)).toContain("What the team says");
    expect(moreRows({ ...base, org: true, send: true, team: "show" }).length).toBeLessThanOrEqual(10);
  });
  it("counts what is new, and says on a card who shows it and what was said", () => {
    const c = { id: "x", app: "k", text: "t", by: "Ben", mine: false, at: 5, number: 1, version: "v", done: false };
    expect(newComments([c, { ...c, mine: true }, { ...c, done: true }, { ...c, at: 9 }], 5)).toBe(1);
    const good = { by: "Ben", mine: false, at: 7, good: true, number: 2, version: "v" };
    expect(teamNews([], [good], 5)).toBe("Ben says version 2 looks good.");
    expect(teamNews([], [good, { ...good, by: "Chen", good: false, at: 8 }], 5)).toBe("Chen wants changes in version 2.");
    expect(teamNews([c], [good], 0)).toBe("There is a new comment on this app from your team.");
    expect(teamNews([], [good], 7)).toBeUndefined();
    const card = { by: "Asha", mine: false, at: Date.now() };
    expect(shelfLine(card, { all: 0, fresh: 0, good: 0, versions: 0 })).toBe("Asha · Just now");
    expect(shelfLine(card, { all: 2, fresh: 2, good: 0, versions: 0 })).toBe("Asha · Just now · 2 comments");
    expect(shelfLine({ ...card, by: "You", mine: true }, { all: 3, fresh: 1, good: 0, versions: 0 })).toBe("You · Just now · 1 new comment");
    expect(shelfLine(card, { all: 1, fresh: 0, good: 2, versions: 0 })).toBe("Asha · Just now · 1 comment · 2 say it looks good");
    expect(shelfLine(card, { all: 0, fresh: 0, good: 0, versions: 1 })).toBe("Asha · Just now · 1 suggested version");
    const mine = { ...c, id: "say~a~ub", mine: true }, back = { ...c, id: "say~b~ua", to: mine.id, at: 9 };
    expect(sinceSeen({ at: 5, mine: false }, [mine, back], 6)).toEqual({ replies: 1, version: false });
    expect(sinceSeen({ at: 9, mine: false }, [{ ...mine, mine: false }, back], 6)).toEqual({ replies: 0, version: true });
    expect(sinceSeen({ at: 9, mine: false }, [mine, back], undefined)).toEqual({ replies: 0, version: false });
    expect(shelfLine(card, { all: 2, fresh: 0, good: 0, versions: 0, since: { replies: 1, version: true } })).toBe("Asha · new version just now · 1 new reply");
    // What is new stands alone: with the rest of it, the line did not fit the card.
    expect(shelfLine(card, { all: 3, fresh: 0, good: 1, versions: 1, since: { replies: 0, version: true } })).toBe("Asha · new version just now");
    const idea: TeamApp = { key: "k2", name: "Habits", about: "", by: "Ben", mine: false, at: 9, number: 2, version: "w", question: "" };
    expect(teamNews([c], [good], 5, [idea])).toBe("Ben suggests a version of this app.");
    expect(teamNews([], [], 5, [idea, { ...idea, by: "Chen" }])).toBe("Your team suggests 2 versions of this app.");
    expect(teamNews([], [], 5, [{ ...idea, used: { at: 1, number: 3, version: "w" } }, { ...idea, mine: true }])).toBeUndefined();
    expect(teamNews([], [], 5, [], "Asha")).toBe("Asha used the version you suggested.");
  });
  it("sends nothing until Show it is pressed, then says what the team has", async () => {
    const { team, asha } = await shown();
    expect(dialog()?.textContent).toContain("Show Habits to Garden");
    expect(dialog()?.textContent).toContain("Words and examples written into the app itself go along");
    expect([...team.rooms.values()].every((r) => r.size === 0)).toBe(true);
    await type(dialog()?.querySelector("input"), "Is it clear?");
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    expect(asha.shared.show).toHaveBeenLastCalledWith({ key: expect.stringContaining("~ua"), title: "Habits" });
    // For the team's "What changed": once, and after the app is the item on show.
    expect(asha.shared.did.mock.calls).toEqual([["showed it to the team"]]);
    expect(asha.shared.did.mock.invocationCallOrder[0]).toBeGreaterThan(asha.shared.show.mock.invocationCallOrder.at(-1) ?? 0);
  });
  it("lets a teammate try it, comment and make a copy, and brings the comment to the maker", async () => {
    const { team, asha } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    await press(asha.button("Close", dialog() ?? document));

    const openView = vi.fn();
    const ben = await builder(team, "ub", "Ben", { openView });
    await ben.start(draftOf("focus"));
    await until("the shelf", () => ben.root.querySelector(".bd-team-shelf"));
    expect(ben.root.querySelector(".bd-team-shelf h2")?.textContent).toBe("Shown in Garden");
    await press(ben.button("See all"));
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "core", view: "library", params: { made: "all", at: expect.any(Number) } });
    await press(ben.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    await until("the app", () => ben.root.querySelector("iframe"));
    const frame = ben.root.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-modals");
    expect(frame?.getAttribute("srcdoc")).toContain("<h1>Two</h1>");
    expect(ben.root.querySelector(".bd-team-id p")?.textContent).toContain("Version 2, shown by Asha");
    expect(ben.shared.show).toHaveBeenLastCalledWith({ key: expect.stringContaining("~ua"), title: "Habits" });
    await type(ben.root.querySelector("textarea"), "Make the title bigger");
    await press(ben.button("Comment"));
    await until("the comment", () => ben.root.querySelector(".bd-say-text")?.textContent === "Make the title bigger");
    expect(ben.root.querySelector("textarea")?.value).toBe("");
    expect(ben.shared.did.mock.calls).toEqual([["commented"]]);

    await until("the maker's banner", () => asha.root.textContent?.includes("There is a new comment on this app from your team."));
    await press(asha.button("Read"));
    await until("the dialog", dialog);
    expect(dialog()?.textContent).toContain("Make the title bigger");
    await until("it to count as read", () => asha.seen());
    await press(asha.button("Change this", document));
    expect(dialog()).toBeNull();
    expect(asha.root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea")?.value).toBe("Make the title bigger");
    expect(asha.root.textContent).not.toContain("new comment on this app");

    await press(ben.button("Make my own copy"));
    await until("Ben's own copy", () => ben.root.querySelector(".bd-work-head"));
    const [copy] = await ben.store.projects();
    expect(copy.name).toBe("Habits");
    const kept = await ben.store.project(copy.id);
    expect(kept.app?.turns.map((t) => t.ask)).toEqual(["Start from Habits, which Asha showed."]);
    expect(kept.app?.html).toContain("<h1>Two</h1>");
  });
  it("lets the maker reply, and says so on the teammate's first screen until it is read", async () => {
    const { team, asha } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    const ben = await builder(team, "ub", "Ben");
    await ben.start(draftOf("focus"));
    await until("the shelf", () => ben.root.querySelector(".bd-team-shelf"));
    await press(ben.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    await until("the app", () => ben.root.querySelector("iframe"));
    await type(ben.root.querySelector("textarea"), "Make the title bigger");
    const heard = (root: ParentNode | null | undefined) => [...(root?.querySelectorAll('.sr-only[role="status"]') ?? [])].map((e) => e.textContent).join("");
    expect(heard(ben.root)).toBe("");
    await press(ben.button("Comment"));
    await until("the word that it went", () => heard(ben.root) === "Comment posted");
    await press(ben.button("Apps"));
    const line = () => ben.root.querySelector(".bd-team-shelf")?.textContent ?? "";
    await until("the shelf again", () => line().includes("1 comment"));
    expect(line()).not.toContain("new");

    await until("the comment", () => dialog()?.textContent?.includes("Make the title bigger"));
    await press(asha.button("Reply", document));
    const box = dialog()?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Reply to Ben"]');
    expect(document.activeElement).toBe(box);
    await type(box, "How much bigger?");
    team.state.refuse = "collab_forbidden";
    await press(asha.button("Send reply", document));
    expect(box?.value).toBe("How much bigger?");
    expect(heard(dialog())).toBe("");
    team.state.refuse = undefined;
    await press(asha.button("Send reply", document));
    await until("the reply", () => dialog()?.querySelector(".bd-say-replies")?.textContent?.includes("How much bigger?"));
    expect(dialog()?.querySelector("textarea")).toBeNull();
    expect(heard(dialog())).toBe("Reply posted");

    await until("the new reply on Ben's first screen", () => line().includes("1 new reply"));
    await press(ben.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    await until("the reply under the comment", () => ben.root.querySelector(".bd-say-replies")?.textContent?.includes("How much bigger?"));
    await press(ben.button("Apps"));
    await until("the shelf again", () => line().includes("2 comments"));
    expect(line()).not.toContain("new");
  });
  it("shows the apps of the place in front when the person goes to another project", async () => {
    const team = fakeTeam(), other = fakeTeam();
    const put = async (t: ReturnType<typeof fakeTeam>, name: string) => { const a = await openTeamApps(t.person("ua", "Asha")); await a?.show({ projectId: "0f0f", name, about: "", number: 1, page: { header, html: page(name) } as TeamPage }); a?.close(); };
    await put(team, "Habits"); await put(other, "Trips");
    let now = team, tell = (): void => {};
    const ben = await builder(team, "ub", "Ben", { teamApps: () => openTeamApps(now.person("ub", "Ben")), onTeam: (f) => { tell = f; return () => {}; } });
    await ben.start(draftOf("focus"));
    const shelf = () => ben.root.querySelector(".bd-team-shelf")?.textContent ?? "";
    await until("the first team's app", () => shelf().includes("Habits"));
    now = other; await act(async () => { tell(); });
    await until("the other team's app", () => shelf().includes("Trips"));
    expect(shelf()).not.toContain("Habits");
  });
  it("tells the team what is new with a version, from what the maker asked for", async () => {
    const { team, asha, draft } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    expect([...document.querySelectorAll("label")].some((l) => l.textContent?.includes("What is new"))).toBe(false);
    const ben = await builder(team, "ub", "Ben");
    await ben.start(draftOf("focus"));
    await until("the shelf", () => ben.root.querySelector(".bd-team-shelf"));
    await press(ben.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    await until("the app", () => ben.root.querySelector("iframe"));
    // Asha goes on in a later sitting, and shows what came of it.
    const kept = await asha.store.project(draft.projectId ?? "");
    await asha.store.save(withApp(kept, await commit(kept.app, { html: page("Three"), ask: "Make the title bigger.", status: "done", at: 3 })));
    act(() => { render(null, asha.root); });
    await asha.start(await asha.store.project(draft.projectId ?? ""));
    await whatTheySay(asha);
    // Reading comes first, and what goes with a new version is a step of its own.
    expect(dialog()?.querySelector("textarea")).toBeNull();
    await press(asha.button("Show version 3…", document));
    const box = dialog()?.querySelector("textarea");
    expect(document.activeElement).toBe(box);
    expect(box?.labels?.[0]?.textContent).toContain("What is new in version 3?");
    expect(box?.value).toBe("Make the title bigger");
    await type(box, "The title is easier to read");
    await press(asha.button("Show version 3", document));
    await until("it to be with the team", () => dialog()?.textContent?.includes("The team has version 3"));
    expect(dialog()?.querySelector("textarea")).toBeNull();

    await until("the word of it", () => ben.root.textContent?.includes("Version 3 is here.The title is easier to read"));
    expect(ben.root.querySelector("iframe")?.getAttribute("srcdoc")).toContain("<h1>Two</h1>");
    await press(ben.button("Show it"));
    await until("the new version", () => ben.root.querySelector("iframe")?.getAttribute("srcdoc")?.includes("<h1>Three</h1>"));
    expect(ben.root.querySelector(".bd-team-question")?.textContent).toBe("New in version 3 The title is easier to read");
  });
  it("hands the app to a teammate in Mini, where Mini can and the team has this version", async () => {
    let hear: ((i: SharedInfo) => void) | undefined;
    const team = fakeTeam(), handOver = vi.fn(), shared = { show: vi.fn(), onOpen: () => () => {}, handOver, onInfo: (cb: (i: SharedInfo) => void) => { hear = cb; return () => {}; } };
    const asha = await builder(team, "ua", "Asha", { shared }), draft = await ashasApp(asha.store);
    const mine = await openTeamApps(team.person("ua", "Asha")) as TeamApps;
    await mine.show({ projectId: draft.projectId ?? "", name: "Habits", about: "", number: 2, page: { header, html: page("Two") } });
    await asha.start(draft);
    await whatTheySay(asha);
    expect(asha.button("Ask a teammate to try it", document)).toBeUndefined();
    await act(async () => { hear?.({ available: true, comments: 0, unread: 0, resolved: false }); });
    await press(asha.button("Ask a teammate to try it", document));
    expect(handOver).toHaveBeenCalledTimes(1); expect(dialog()).toBeNull();
    // A newer version is shown first: what they would open is the old one.
    await mine.show({ projectId: draft.projectId ?? "", name: "Habits", about: "", number: 1, page: { header, html: page("One") } });
    await settle();
    await whatTheySay(asha);
    expect(asha.button("Show version 2…", document)).toBeTruthy();
    expect(asha.button("Ask a teammate to try it", document)).toBeUndefined();
    mine.close();
  });
  it("asks for all comments at once, and says which of them a new version answers", async () => {
    const { team, asha, draft } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    const ben = await openTeamApps(team.person("ub", "Ben")) as TeamApps, app = ben.list()[0];
    await act(async () => { await ben.say(app, "Bigger title", { label: "Heading: Two", path: "h1" }); });
    await until("the comment", () => dialog()?.textContent?.includes("Bigger title"));
    expect(asha.button("Change all 1", document)).toBeUndefined();
    await act(async () => { await ben.say(app, "Sort it\nby name"); await ben.say(app, "Add a due date"); });
    await until("all of them", () => asha.button("Change all 3", document));
    // What they said stands before the ways to have more people look.
    const words = dialog()?.textContent ?? "";
    expect(words.indexOf("Add a due date")).toBeGreaterThan(-1);
    expect(words.indexOf("Try it together")).toBeGreaterThan(words.indexOf("Add a due date"));
    // The team has the version on screen, so there is no newer one to answer anything with.
    expect(dialog()?.querySelector('input[type="checkbox"]')).toBeNull();
    await press(asha.button("Change all 3", document));
    const box = () => asha.root.querySelector<HTMLTextAreaElement>(".bd-work textarea, textarea");
    await until("the words", () => box()?.value.startsWith("Change what the team asked for:"));
    expect(box()?.value).toBe("Change what the team asked for:\n- On “Heading: Two”: Bigger title\n- Sort it by name\n- Add a due date");
    // She takes one out before she sends it, and shows what came of it.
    const kept = await asha.store.project(draft.projectId ?? "");
    await asha.store.save(withApp(kept, await commit(kept.app, { html: page("Three"), ask: "Change what the team asked for:\n- On “Heading: Two”: Bigger title\n- Sort it by name", status: "done", at: 3 })));
    act(() => { render(null, asha.root); });
    await asha.start(await asha.store.project(draft.projectId ?? ""));
    await whatTheySay(asha);
    await press(asha.button("Show version 3…", document));
    expect(dialog()?.querySelector("textarea")?.value).toBe("On “Heading: Two”: Bigger title; Sort it by name");
    const ticks = () => [...(dialog()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    expect(ticks().map((t) => t.checked)).toEqual([true, true, false]);
    await act(async () => { ticks()[1].click(); }); await settle();
    await act(async () => { ticks()[2].click(); }); await settle();
    expect(ben.comments(app.key).some((c) => c.done)).toBe(false);
    await press(asha.button("Show version 3", document));
    await until("it to be with the team", () => dialog()?.textContent?.includes("The team has version 3"));
    await until("the ticks", () => ben.comments(app.key).filter((c) => c.done).length === 2);
    expect(ben.comments(app.key).map((c) => [c.text, c.doneIn])).toEqual([["Bigger title", 3], ["Sort it\nby name", undefined], ["Add a due date", 3]]);
    expect(dialog()?.textContent).toContain("done in version 3");
    ben.close();
  });
  it("marks the comments on the app, and takes the maker from a mark to the change", async () => {
    const { team, asha } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    const ben = await openTeamApps(team.person("ub", "Ben")) as TeamApps, app = ben.list()[0];
    await act(async () => { await ben.say(app, "I like it"); });
    await until("the comment", () => dialog()?.textContent?.includes("I like it"));
    expect(asha.button("See it on the app", document)).toBeUndefined();
    await act(async () => { await ben.say(app, "Bigger title", { label: "Heading: Two", path: "body > h1" }); });
    await until("the way to them", () => asha.button("See them on the app", document));
    await press(asha.button("See them on the app", document));
    await until("the app", () => asha.root.querySelector(".bd-team-frame iframe"));
    const frame = asha.root.querySelector(".bd-team-frame iframe") as HTMLIFrameElement;
    const sent = vi.spyOn(frame.contentWindow as Window, "postMessage"), spots = () => sent.mock.calls.map(([m]) => m as unknown as { type: string; paths?: string[] }).filter((m) => m.type === "spots").at(-1)?.paths;
    await act(async () => { frame.dispatchEvent(new Event("load")); });
    expect(spots()).toEqual(["body > h1"]);
    expect(asha.root.querySelector(".bd-say-part")?.textContent).toBe("1Heading: Two");
    const channel = /"channel":"([^"]+)"/.exec(frame.getAttribute("srcdoc") ?? "")?.[1];
    await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: { miniPreview: 1, channel, payload: JSON.stringify({ type: "spot", n: 1 }) }, source: frame.contentWindow, origin: "null" })); });
    const lit = asha.root.querySelector(".bd-say[data-lit]");
    expect(lit?.textContent).toContain("Bigger title");
    const toggle = () => asha.root.querySelector<HTMLElement>('[aria-label="Mark the comments on the app"]');
    expect(toggle()?.getAttribute("aria-pressed")).toBe("true");
    await press(toggle());
    expect(spots()).toEqual([]);
    // From there the maker asks for the change in their own app.
    await press([...(lit?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === "Change this"));
    const box = () => asha.root.querySelector<HTMLTextAreaElement>(".bd-work textarea, textarea");
    await until("the words in the box", () => box()?.value === "On “Heading: Two”: Bigger title");
    expect(asha.root.querySelector(".bd-team")).toBeNull();
    ben.close();
  });
  it("puts comments on parts in the list by the chat box, where parts can be selected, and the others in the box", async () => {
    const team = fakeTeam(), asha = await builder(team, "ua", "Asha", { settings: () => ({ labsPointAt: true }) }), draft = await ashasApp(asha.store);
    await asha.start(draft);
    await press(asha.button("More"));
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.trim() === "Show to the team…"));
    await until("the dialog", dialog);
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    const ben = await openTeamApps(team.person("ub", "Ben")) as TeamApps, app = ben.list()[0];
    await act(async () => { await ben.say(app, "Bigger title", { label: "Heading: Two", path: "body > h1" }); await ben.say(app, "Add a due date"); });
    await until("all of them", () => asha.button("Change all 2", document));
    await press(asha.button("Change all 2", document));
    const box = () => asha.root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea");
    await until("the words", () => box()?.value === "Add a due date");
    expect(asha.root.querySelector(".bd-pin-go")?.textContent).toBe("Heading: Two, from BenBigger title");
    // The version on screen says where the part is: from then on it can be selected again.
    expect(asha.root.querySelector<HTMLButtonElement>(".bd-pin-go")?.disabled).toBe(true);
    await until("the app", () => asha.root.querySelector('iframe[title="Your app"]'));
    const frame = asha.root.querySelector('iframe[title="Your app"]') as HTMLIFrameElement, channel = /"channel":"([^"]+)"/.exec(frame.getAttribute("srcdoc") ?? "")?.[1];
    await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: { miniPreview: 1, channel, payload: JSON.stringify({ type: "located", found: [{ i: 0, kind: "heading", text: "Two", path: "h1", html: "<h1>Two</h1>" }] }) }, source: frame.contentWindow, origin: "null" })); });
    expect(asha.root.querySelector<HTMLButtonElement>(".bd-pin-go")?.disabled).toBe(false);
    await press(asha.button("Send"));
    await until("the ask", () => asha.root.textContent?.includes("Make these changes:"));
    const said = asha.root.querySelector(".bd-thread")?.textContent ?? "";
    expect(said).toContain("- On the heading “Two”: Bigger title\n- Add a due date");
    expect(asha.root.querySelector(".bd-pin-row")).toBeNull();
    ben.close();
  });
  it("lets the maker and a teammate try it on the same records, and see which part the other selects", async () => {
    const table = '<script type="application/json" data-mini-tables>{"tasks":{"one":"task","title":"title","fields":{"title":"text!"}}}</script>';
    const team = fakeTeam(), asha = await builder(team, "ua", "Asha"), fresh = await asha.store.create("Habits");
    const draft = { ...withApp(fresh, await commit(undefined, { html: page("One").replace("</main>", `</main>${table}`), header, ask: "Tasks", status: "done", at: 1 })), name: "Habits" };
    await asha.store.save(draft);
    await asha.start(draft);
    await press(asha.button("More"));
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.trim() === "Show to the team…"));
    await until("the dialog", dialog);
    expect(asha.button("Try it together", document)).toBeUndefined();
    await press(asha.button("Show it", document));
    await until("the way to it", () => asha.button("Try it together", document));
    const ben = await builder(team, "ub", "Ben");
    await ben.start(draftOf("focus"));
    await until("the shelf", () => ben.root.querySelector(".bd-team-shelf .bd-app-open"));
    await press(ben.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    await until("the app", () => ben.button("Try it together"));
    // Alone until it is pressed; the maker who came for it starts with it on.
    const line = (who: typeof ben) => who.root.querySelector(".bd-team-under [role=status]")?.textContent;
    expect(ben.button("Try it together")?.getAttribute("aria-pressed")).toBe("false");
    await press(asha.button("Try it together", document));
    await until("it to be on", () => asha.button("Try it together")?.getAttribute("aria-pressed") === "true");
    expect(line(asha)).toBe("What you add here is there for your team too, when they try it together.");
    await press(ben.button("Try it together"));
    await until("it at Ben's", () => ben.button("Try it together")?.getAttribute("aria-pressed") === "true");
    // Which part one of them selects is ringed in the other's app, under their name, until they let go of it.
    const ringed = vi.spyOn((asha.root.querySelector(".bd-team-frame iframe") as HTMLIFrameElement).contentWindow as Window, "postMessage");
    const rings = () => (ringed.mock.calls.map(([m]) => m as unknown as { type: string; people: { path: string; name: string }[] }).filter((m) => m.type === "people").pop()?.people ?? []).map((p) => p.name.slice(2));
    const say = async (who: typeof ben, body: object) => {
      const frame = who.root.querySelector(".bd-team-frame iframe") as HTMLIFrameElement, channel = /"channel":"([^"]+)"/.exec(frame.getAttribute("srcdoc") ?? "")?.[1];
      await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: { miniPreview: 1, channel, payload: JSON.stringify(body) }, source: frame.contentWindow, origin: "null" })); });
      await settle();
    };
    const sent = vi.spyOn((ben.root.querySelector(".bd-team-frame iframe") as HTMLIFrameElement).contentWindow as Window, "postMessage");
    await say(ben, { type: "try-open" });
    await say(asha, { type: "try-put", table: "tasks", id: "1", record: { id: "1", title: "Water the plants" } });
    const got = () => JSON.stringify(sent.mock.calls.map(([m]) => m).filter((m) => (m as unknown as { type: string }).type === "try-changes"));
    await until("Asha's record in Ben's app", () => got().includes("Water the plants"));
    expect(got()).toContain('"addedBy":"Asha"');
    await say(ben, { type: "pointed", kind: "heading", text: "One", path: "body > main > h1", html: "" });
    await until("what Ben points at", () => line(asha) === "Ben points at Heading: One.");
    expect(rings()).toEqual(["Ben"]);
    await press(asha.button("Go to it"));
    expect(ringed.mock.calls.map(([m]) => (m as unknown as { type: string }).type).slice(-2)).toEqual(["reach", "glow"]);
    await press(ben.button("Not about this part"));
    await until("Ben to have let go", () => line(asha)?.startsWith("Ben is here too."));
    expect(rings()).toEqual([]);
    // Taking it away is asked about first, and is for everyone.
    expect(asha.button("Clear…")).toBeDefined();
    await press(ben.button("Clear…"));
    expect(dialog()?.textContent).toContain("for everyone");
    await press(ben.button("Keep it", document));
    expect(ben.button("Clear…")).toBeDefined();
    await press(ben.button("Clear…"));
    await press(ben.button("Clear it", document));
    await until("it to be cleared at Asha's", () => !asha.button("Clear…"));
    await press(ben.button("Try it together"));
    expect(line(ben)).toMatch(/^What you type in it stays here/);
    // Asha is still trying it when it is no longer shown: nothing she adds after that is left behind in the team's room.
    const key = (await openTeamApps(team.person("ua", "Asha")) as TeamApps).list()[0].key;
    await act(async () => { await (await openTeamApps(team.person("ua", "Asha")) as TeamApps).takeBack(key); });
    await until("it to be over", () => /^What you type in it stays here/.test(line(asha) ?? ""));
    expect(asha.button("Try it together")).toBeUndefined();
    await say(asha, { type: "try-put", table: "tasks", id: "2", record: { id: "2", title: "Left behind" } });
    expect([...team.rooms].filter(([name]) => name.startsWith("team-try-")).map(([, r]) => r.size)).toEqual([0]);
  });
  it("hands the app over: a teammate carries on with it and what was open, and theirs takes its place", async () => {
    const { team, asha } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    const chen = await openTeamApps(team.person("uc", "Chen")) as TeamApps;
    await act(async () => { await chen.say(chen.list()[0], "Bigger title"); });
    await press(asha.button("Hand it over…", document));
    expect(dialog()?.textContent).toContain("makes it from version 2");
    const note = dialog()?.querySelector("textarea");
    expect(document.activeElement).toBe(note);
    await type(note, "Chen waits for it");
    await press(asha.button("Ask the team", document));
    await until("it to wait for someone", () => dialog()?.textContent?.includes("Nobody has said yes yet."));
    expect(asha.button("Hand it over…", document)).toBeUndefined();
    await press(asha.button("Close", dialog() ?? document));

    const vic = await builder(team, "uv", "Vic", {}, false), ben = await builder(team, "ub", "Ben");
    for (const who of [vic, ben]) {
      await who.start(draftOf("focus"));
      await until("the shelf", () => who.root.querySelector(".bd-team-shelf .bd-app-open"));
      expect(who.root.querySelector(".bd-team-shelf")?.textContent).toContain(who === vic ? "Asha is looking for someone to carry on with it" : "Can you carry on with this app?");
      await press(who.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
      await until("the app", () => who.root.querySelector("iframe"));
      expect(who.root.textContent).toContain("Asha is looking for someone to carry on with this app.Chen waits for it");
    }
    expect(vic.button("Carry on with it")).toBeUndefined();
    await press(ben.button("Carry on with it"));
    // His own app from there on, with what the team wants in the box, unsent.
    const box = () => ben.root.querySelector<HTMLTextAreaElement>(".bd-work textarea, textarea");
    await until("the words in the box", () => box()?.value === "Bigger title");
    await until("the maker's line", () => asha.root.textContent?.includes("Ben carries on with this app."));
    await until("Vic's line", () => vic.root.textContent?.includes("Theirs takes the place of this one once they show it."));
    await press(ben.button("More"));
    const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((r) => r.textContent?.trim());
    expect(rows).toContain("Show to the team…");
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.trim() === "Show to the team…"));
    await until("the dialog", dialog);
    expect(dialog()?.textContent).toContain("Asha wrote Chen waits for it");
    await press(ben.button("Show it", document));
    await until("the comment on his", () => dialog()?.textContent?.includes("on Asha's version 2"));
    expect(chen.list()).toHaveLength(2);
    await until("the way to it at Vic's", () => vic.button("See theirs"));
    await press(vic.button("Apps"));
    await until("one app in the list", () => vic.root.querySelectorAll(".bd-team-shelf .bd-app-open").length === 1);
    expect(vic.root.querySelector(".bd-team-shelf")?.textContent).toContain("Ben");
    chen.close();
  });
  it("says what is new from the team where there is no model either, and keeps the app's name for whoever carries on with it", async () => {
    const none: Partial<Host> = { model: { ...model, catalog: async () => ({ access: "none" as const }) } };
    const team = fakeTeam(), asha = await builder(team, "ua", "Asha", none), draft = await ashasApp(asha.store), needs = "Changing this app in words needs a model.";
    await asha.start(draft);
    await until("the line that stays", () => asha.root.textContent?.includes(needs));
    const his = await openTeamApps(team.person("ub", "Ben")) as TeamApps, hers = await openTeamApps(team.person("ua", "Asha")) as TeamApps;
    await hers.show({ projectId: draft.projectId ?? "", name: "Habits", about: "", number: 2, page: { header, html: page("Two") } });
    const [app] = hers.list();
    await his.say(app, "Bigger title");
    await until("the comment", () => asha.root.textContent?.includes("There is a new comment on this app from your team."));
    expect(asha.root.textContent).not.toContain(needs);
    await press(asha.button("Read"));
    await until("the dialog", dialog);
    await press(asha.button("Close", dialog() ?? document));
    // Read: what stays is said again.
    await until("the line that stays", () => asha.root.textContent?.includes(needs));

    // Ben has an app of that name already.
    await hers.offerHand(app.key, "Chen waits for it");
    const ben = await builder(team, "ub", "Ben", none);
    await ben.store.create("Habits");
    await ben.start(draftOf("focus"));
    await until("the shelf", () => ben.root.querySelector(".bd-team-shelf .bd-app-open"));
    await press(ben.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    await until("the app", () => ben.root.querySelector("iframe"));
    await press(ben.button("Carry on with it"));
    await until("his own", async () => (await ben.store.projects()).length === 2);
    expect((await ben.store.projects()).map((x) => x.name)).toEqual(["Habits", "Habits"]);
    hers.close(); his.close();
  });
  it("asks a teammate for an answer, and tells the maker before publishing", async () => {
    const { team, asha } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    await press(asha.button("Close", dialog() ?? document));
    const ben = await builder(team, "ub", "Ben");
    await ben.start(draftOf("focus"));
    await until("the shelf", () => ben.root.querySelector(".bd-team-shelf"));
    await press(ben.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    await until("the app", () => ben.root.querySelector("iframe"));
    await press(ben.button("Needs changes"));
    await until("the answer", () => ben.button("Needs changes")?.getAttribute("aria-pressed") === "true");
    expect(document.activeElement).toBe(ben.root.querySelector("textarea"));
    await until("the maker's line", () => asha.root.textContent?.includes("Ben wants changes in version 2."));
    await press(ben.button("Looks good"));
    await until("the new answer", () => ben.root.querySelector(".bd-answers")?.textContent === "You say it looks good.");
    expect(ben.button("Needs changes")?.getAttribute("aria-pressed")).toBe("false");
    await until("the maker's new line", () => asha.root.textContent?.includes("Ben says version 2 looks good."));
    await press(asha.button("Publish"));
    await until("the panel", dialog);
    expect(dialog()?.textContent).toContain("Ben says it looks good.");
    await press(ben.button("Looks good"));
    await until("it to be taken back", () => !ben.root.querySelector(".bd-answers"));
  });
  it("asks which of two versions the team prefers, and takes the maker to the one they chose", async () => {
    const { team, asha } = await shown();
    const select = () => dialog()?.querySelector("select"), choose = async (i: number) => { const el = select(); if (!el) throw new Error("no list"); await act(async () => { el.value = el.options[i].value; el.dispatchEvent(new Event("change", { bubbles: true })); }); };
    expect([...(select()?.options ?? [])].map((o) => o.textContent)).toEqual(["Only version 2", "Version 2 or version 1: A habit tracker"]);
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    await press(asha.button("Add a question", document));
    expect(asha.button("Save the question", document)?.hasAttribute("disabled")).toBe(true);
    await choose(1);
    await press(asha.button("Save the question", document));
    await until("the two to be shown", () => dialog()?.textContent?.includes("You asked Which do you prefer, version 2 or version 1?"));
    await press(asha.button("Change the question", document));
    expect(select()?.selectedIndex).toBe(1);
    await press(asha.button("Back", document));
    await press(asha.button("Close", dialog() ?? document));

    const ben = await builder(team, "ub", "Ben");
    await ben.start(draftOf("focus"));
    await until("the shelf", () => ben.root.querySelector(".bd-team-shelf"));
    expect(ben.root.querySelector(".bd-team-card-ask")?.textContent).toBe("Which of two versions do you prefer?");
    await press(ben.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    const radio = (words: string) => [...ben.root.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"], label, button')].find((b) => b.textContent?.trim() === words);
    await until("both versions", () => radio("Version 1"));
    expect(ben.root.querySelector(".bd-team-side")?.textContent).toContain("Asha asks Which do you prefer, version 2 or version 1?");
    // A question of her own and the choice are one thing that Asha asks, not two.
    await act(async () => { const hers = await openTeamApps(team.person("ua", "Asha")) as TeamApps, sent = (label: string) => ({ header, html: page(label) }); await hers.show({ projectId: hers.list()[0].key.split("~")[1], name: "Habits", about: "", number: 2, question: "Is it clear?", page: sent("Two"), other: { number: 1, page: sent("One") } }); hers.close(); });
    await until("both questions", () => ben.root.querySelector(".bd-team-question")?.textContent === "Asha asks Is it clear?Which do you prefer, version 2 or version 1?");
    expect(ben.root.querySelectorAll(".bd-team-question")).toHaveLength(1);
    expect(ben.button("Looks good")).toBeUndefined();
    expect(ben.root.querySelector("iframe")?.getAttribute("srcdoc")).toContain("<h1>Two</h1>");
    await press(radio("Version 1"));
    expect(ben.root.querySelector("iframe")?.getAttribute("srcdoc")).toContain("<h1>One</h1>");
    // What is different is worked out in the app itself, from the parts of the other version, which is drawn unseen for that.
    const line = () => ben.root.querySelector(".bd-team-under > p")?.textContent, frames = () => [...ben.root.querySelectorAll("iframe")];
    const tells = (frame: HTMLIFrameElement | undefined, data: object) => act(async () => {
      const channel = /"channel":"([^"]+)"/.exec(frame?.getAttribute("srcdoc") ?? "")?.[1];
      window.dispatchEvent(new MessageEvent("message", { data: { miniPreview: 1, channel, payload: JSON.stringify(data) }, source: frame?.contentWindow ?? null, origin: "null" }));
    });
    await press(ben.button("Show what changed"));
    const [unseen, app] = frames(), sent = vi.spyOn(app.contentWindow as Window, "postMessage"), toured = () => sent.mock.calls.map(([m]) => m as unknown as { type: string; before?: unknown }).filter((m) => m.type === "tour");
    expect(unseen.getAttribute("srcdoc")).toContain("<h1>Two</h1>"); expect(unseen.getAttribute("aria-hidden")).toBe("true");
    expect(line()).toBe("Comparing the two versions");
    await tells(unseen, { type: "marks", marks: [["body > h1", "H1|Two"]] });
    expect(toured()).toMatchObject([{ before: [["body > h1", "H1|Two"]] }]);
    expect(frames()).toHaveLength(1);
    await tells(app, { type: "toured", added: 0, changed: 1, removed: 0 });
    expect(line()).toBe("1 part changed compared with version 2.");
    await press(ben.button("Show what changed"));
    expect(frames()).toHaveLength(1); expect(toured()).toHaveLength(2);
    await tells(app, { type: "toured", added: 0, changed: 0, removed: 0 });
    expect(line()).toBe("Nothing that shows is different from version 2.");
    // What is said is said about the version on screen.
    await type(ben.root.querySelector("textarea"), "Calmer");
    await press(ben.button("Comment"));
    await press(ben.button("I prefer version 1"));
    await until("the pick", () => ben.button("I prefer version 1")?.getAttribute("aria-pressed") === "true");
    expect(ben.button("I prefer version 2")?.getAttribute("aria-pressed")).toBe("false");
    expect((await openTeamApps(team.person("ua", "Asha")) as TeamApps).comments([...team.of("team-apps").keys()].find((k) => k.startsWith("app~")) ?? "")).toMatchObject([{ text: "Calmer", number: 1 }]);

    await whatTheySay(asha);
    expect(dialog()?.querySelector(".bd-answers")?.textContent).toBe("Ben prefers version 1.");
    await press(asha.button("Go to version 1", document));
    await until("the first version on screen", () => [...asha.root.querySelectorAll("iframe")].some((f) => f.getAttribute("srcdoc")?.includes("<h1>One</h1>")));
    await whatTheySay(asha);
    await press(asha.button("Show version 1…", document));
    expect(dialog()?.textContent).toContain("What is different in version 1?");
    await press(asha.button("Show version 1", document));
    await until("one version", () => dialog()?.textContent?.includes("The team has version 1"));
    await until("the usual question", () => ben.root.textContent?.includes("Version 1 is here."));
    expect(ben.button("Show what changed")).toBeUndefined();
    await press(ben.button("Show it"));
    await until("the usual answers", () => ben.button("Looks good"));
    expect(radio("Version 2")).toBeUndefined();
  });
  it("lets a teammate change a copy and suggest it, and the maker try it and use it", async () => {
    const { team, asha, draft } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    await press(asha.button("Close", dialog() ?? document));

    const ben = await builder(team, "ub", "Ben");
    const [app] = (await openTeamApps(team.person("ub", "Ben")) as TeamApps).list();
    const made = await teamCopy(await ben.store.create("Habits"), app, { header, html: page("Two") });
    const changed = withApp(made, await commit(made.app, { html: page("Bigger"), ask: "Make the title bigger.", status: "done", at: 3 }));
    await ben.store.save(changed);
    await ben.start(await ben.store.project(changed.projectId ?? ""));
    await until("the row for it", async () => {
      await press(ben.button("More"));
      const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.trim() === "Suggest to Asha…");
      if (row) await press(row); else await press(ben.button("More"));
      return row;
    });
    await until("the dialog", dialog);
    expect(dialog()?.textContent).toContain("Suggest your version to Asha");
    expect(dialog()?.querySelector<HTMLInputElement>('input:not([type="radio"])')?.value).toBe("Make the title bigger");
    await press(ben.button("Suggest it", document));
    await until("it to be with Asha", () => dialog()?.textContent?.includes("Asha has your version 2"));
    await press(ben.button("Close", dialog() ?? document));

    await until("the maker's line", () => asha.root.textContent?.includes("Ben suggests a version of this app."));
    await press(asha.button("Read"));
    await until("the dialog", dialog);
    expect(dialog()?.textContent).toContain("Make the title bigger");
    await press(asha.button("Try the version from Ben", document));
    await until("Ben's version", () => asha.root.querySelector("iframe")?.getAttribute("srcdoc")?.includes("<h1>Bigger</h1>"));
    await until("both sides", () => asha.root.querySelector('[role="radiogroup"][aria-label="Which version to try"]'));
    await press([...asha.root.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Yours"));
    expect(asha.root.querySelector("iframe")?.getAttribute("srcdoc")).toContain("<h1>Two</h1>");
    // Beside her own there is nothing to use.
    await until("the button", () => asha.button("Use this version"));
    expect(asha.button("Use this version")?.disabled).toBe(true);
    await press([...asha.root.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Ben"));
    expect([...asha.root.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual(["Ben", "Yours"]);
    await press(asha.button("Use this version"));
    await until("Asha's own app", () => asha.root.querySelector(".bd-work-head"));
    expect(asha.root.querySelector(".bd-work-version")?.textContent).toContain("Version 3");
    await until("it to be kept", async () => (await asha.store.project(draft.projectId ?? "")).app?.html.includes("<h1>Bigger</h1>"));
    await until("Ben to hear of it", () => ben.root.textContent?.includes("Asha used the version you suggested."));
    await press(asha.button("Undo"));
    await until("the version before", () => asha.root.querySelector(".bd-work-version")?.textContent?.includes("Version 2"));

    // The list on Start has the app once, with the version that was suggested for it beside the app.
    const chen = await builder(team, "uc", "Chen");
    await chen.start(draftOf("focus"));
    await until("the shelf", () => chen.root.querySelector(".bd-team-shelf"));
    expect(chen.root.querySelectorAll(".bd-team-card")).toHaveLength(1);
    await press(chen.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    await until("the suggested version", () => chen.button("Try the version from Ben"));
    await press(chen.button("Try the version from Ben"));
    await until("it on screen", () => chen.root.querySelector("iframe")?.getAttribute("srcdoc")?.includes("<h1>Bigger</h1>"));
    expect(chen.button("Use this version")).toBeUndefined();
    await press(chen.button("Habits"));
    await until("the app again", () => chen.root.querySelector("iframe")?.getAttribute("srcdoc")?.includes("<h1>Two</h1>"));
  });
  it("puts a suggested version together with what the maker changed meanwhile, and says so when both changed the same part", async () => {
    const lines = (title: string, foot: string) => `<!doctype html>\n<html lang="en">\n<head><title>Habits</title></head>\n<body>\n<h1>${title}</h1>\n<main>\n<button>Add</button>\n</main>\n<p>${foot}</p>\n</body>\n</html>`;
    const team = fakeTeam(), asha = await builder(team, "ua", "Asha"), fresh = await asha.store.create("Habits");
    const one = await commit(undefined, { html: lines("Habits", "One"), header, ask: "A habit tracker", status: "done", at: 1 });
    const mine = withApp(fresh, await commit(one, { html: lines("Habits", "Asha's words"), ask: "Change the words", status: "done", at: 2 }));
    await asha.store.save({ ...mine, name: "Habits" });
    const hers = await openTeamApps(team.person("ua", "Asha")) as TeamApps, his = await openTeamApps(team.person("ub", "Ben")) as TeamApps;
    const show = { projectId: mine.projectId ?? "", name: "Habits", about: "", number: 1, page: { header, html: lines("Habits", "One") } };
    await hers.show(show);
    const [card] = his.list(), of = { app: card.key, number: 1, version: card.version };
    await his.show({ ...show, projectId: "bens", number: 2, page: { header, html: lines("My habits", "One") }, of });
    await asha.start({ ...mine, name: "Habits" });
    const open = asha.shared.onOpen.mock.calls[0][0], theirs = his.list().find((a) => a.of)?.key ?? "";
    await act(async () => { open(theirs); });
    const side = (name: string) => [...asha.root.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === name);
    await until("both together", () => side("Both"));
    expect(asha.root.textContent).toContain("Ben started from version 1, and you changed the app after that. Both has your changes and theirs.");
    await press(side("Yours"));
    expect(asha.root.querySelector("iframe")?.getAttribute("srcdoc")).toContain("Asha's words");
    await press(side("Both"));
    const both = asha.root.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
    expect(both).toContain("<h1>My habits</h1>"); expect(both).toContain("Asha's words");
    await press(asha.button("Use both"));
    await until("Asha's own app", () => asha.root.querySelector(".bd-work-version")?.textContent?.includes("Version 3"));
    expect(asha.root.textContent).toContain("Add what Ben changed to my version.");
    await until("Ben to hear of it", () => his.list().find((a) => a.key === theirs)?.used);
    expect(his.list().find((a) => a.key === theirs)?.used).toMatchObject({ number: 3, both: true });
    // Now it is all in her app.
    await act(async () => { open(theirs); });
    await until("the word of it", () => asha.button("In your app"));

    // The same words changed by both: there is no version with both, and the screen says why.
    await his.show({ ...show, projectId: "bens", number: 3, page: { header, html: lines("Habits", "Ben's words") }, of });
    await until("the newer one", () => asha.button("Show it"));
    await press(asha.button("Show it"));
    await until("why not", () => asha.root.textContent?.includes("it can't be added: you and Ben changed the same part."));
    expect(side("Both")).toBeUndefined();
    hers.close(); his.close();
  });
  it("brings the maker's newer version into a copy, with what was changed in the copy", async () => {
    const lines = (title: string, foot: string) => `<!doctype html>\n<html lang="en">\n<head><title>Habits</title></head>\n<body>\n<h1>${title}</h1>\n<main>\n<button>Add</button>\n</main>\n<p>${foot}</p>\n</body>\n</html>`;
    const team = fakeTeam(), ben = await builder(team, "ub", "Ben");
    const hers = await openTeamApps(team.person("ua", "Asha")) as TeamApps, his = await openTeamApps(team.person("ub", "Ben")) as TeamApps;
    const show = (number: number, title: string, foot: string, changed = "") => hers.show({ projectId: "ashas", name: "Habits", about: "", number, changed, page: { header, html: lines(title, foot) } });
    await show(1, "Habits", "One");
    const made = await teamCopy(await ben.store.create("Habits"), his.list()[0], { header, html: lines("Habits", "One") });
    const changed = withApp(made, await commit(made.app, { html: lines("Habits", "Ben's words"), ask: "Change the words", status: "done", at: 3 }));
    await ben.store.save(changed);
    await ben.start(await ben.store.project(changed.projectId ?? ""));
    const said = () => ben.root.textContent ?? "", frame = () => ben.root.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
    expect(said()).not.toContain("which you copied");
    await act(async () => { await show(2, "My habits", "One", "A new title"); });
    await until("word of it", () => said().includes("Asha shows version 2 of Habits, which you copied."));
    expect(said()).toContain("A new title");
    await press(ben.button("See it"));
    await until("the newer one", () => frame().includes("<h1>My habits</h1>") && said().includes("Your copy has version 1. Both has what Asha changed after that, and your changes."));
    const side = (name: string) => [...ben.root.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === name);
    await press(side("Yours"));
    expect(frame()).toContain("Ben's words"); expect(ben.button("Use this version")?.disabled).toBe(true);
    await press(side("Both"));
    expect(frame()).toContain("<h1>My habits</h1>"); expect(frame()).toContain("Ben's words");
    await press(ben.button("Use both"));
    await until("Ben's copy", () => ben.root.querySelector(".bd-work-version")?.textContent?.includes("Version 3"));
    expect(said()).toContain("Add what is new in version 2 from Asha."); expect(said()).not.toContain("which you copied");

    // The next one changes what Ben changed: his would go, and the window on the team still says that there is a newer one after he read it.
    await act(async () => { await show(3, "My habits", "Asha's words"); });
    await until("word of it", () => said().includes("Asha shows version 3 of Habits"));
    await press(ben.button("See it"));
    await until("why not both", () => said().includes("You and Asha changed the same part after that, so there is no version with both."));
    expect(side("Both")).toBeUndefined();
    await press(ben.button("Back"));
    await until("the copy", () => ben.root.querySelector(".bd-work-head"));
    expect(said()).not.toContain("which you copied");
    await press(ben.button("More"));
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.trim() === "Suggest to Asha…"));
    await until("the dialog", dialog);
    expect(dialog()?.textContent).toContain("Asha shows version 3 of Habits. Your copy has version 2.");
    await press(ben.button("See version 3", document));
    await until("the newer one", () => ben.button("Use this version"));
    await press(ben.button("Use this version"));
    await until("it in the copy", () => ben.root.querySelector(".bd-work-version")?.textContent?.includes("Version 4"));
    await until("it to be kept", async () => (await ben.store.project(changed.projectId ?? "")).app?.html.includes("Asha's words"));
    // Undo takes it out again, and the copy is behind again.
    await press(ben.button("Undo"));
    await press(ben.button("More"));
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.trim() === "Suggest to Asha…"));
    await until("the dialog", dialog);
    expect(dialog()?.textContent).toContain("Your copy has version 2.");
    hers.close(); his.close();
  });
  it("opens a teammate's app that Mini hands on, and says so when it is gone", async () => {
    const { team, asha } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    const ben = await builder(team, "ub", "Ben", {}, false);
    await ben.start(draftOf("focus"));
    const key = (await openTeamApps(team.person("ub", "Ben")) as TeamApps).list()[0].key, open = ben.shared.onOpen.mock.calls[0][0];
    await act(async () => { open("../../etc"); }); await settle();
    expect(ben.root.querySelector(".bd-team")).toBeNull();
    await act(async () => { open(key); });
    await until("the app", () => ben.root.querySelector("iframe"));
    expect(ben.root.querySelector("textarea")).toBeNull();
    expect(ben.root.textContent).toContain("You can try the app and read what people say.");
    await press(asha.button("Stop showing it…", document));
    expect(dialog()?.textContent).toContain("Stop showing Habits?");
    await press(asha.button("Stop showing it", dialog() ?? document));
    await until("the word that it is gone", () => ben.root.textContent?.includes("Asha stopped showing this app."));
    expect(asha.shared.gone.mock.calls).toEqual([[key]]);
    await press(ben.button("Apps"));
    await act(async () => { open(key); });
    await until("the plain line", () => ben.root.textContent?.includes("This app isn't shown any more"));
  });
  it("keeps to the team's rules in an app, until its maker turns them off there", async () => {
    const complete = vi.fn(async function* (_: { role: string; content: string }[]) { yield { type: "done" as const }; });
    const team = fakeTeam(), asha = await builder(team, "ua", "Asha", { model: { ...model, complete } }), ben = await builder(team, "ub", "Ben"), vic = await builder(team, "uv", "Vic", {}, false);
    const draft = await ashasApp(asha.store), his = await openTeamApps(team.person("ub", "Ben")) as TeamApps;
    // Nothing about rules while the team has shown nothing: Start stays as it is.
    await ben.start(draftOf("focus"));
    await until("the asks", () => ben.button("Ask for an app"));
    expect(ben.root.querySelector(".bd-team-rules")).toBeNull();
    await his.show({ projectId: "b1", name: "Keys", about: "", number: 1, page: { header, html: page("Keys") } });
    await until("the way to add rules", () => ben.button("Add the rules for Garden's apps"));
    await asha.start(draft);
    expect(asha.root.querySelector(".bd-notes-line")).toBeNull();

    await press(ben.button("Add the rules for Garden's apps"));
    await until("the window", dialog);
    expect(dialog()?.textContent).toContain("in every app that someone makes in Garden");
    await press(ben.button("Write dates like 24 Dec 2026", document));
    const field = dialog()?.querySelector("input");
    expect(field?.value).toBe("Write dates like 24 Dec 2026");
    expect(document.activeElement).toBe(field);
    await act(async () => { field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await settle();
    await until("the rule", () => dialog()?.querySelector(".bd-rules")?.textContent?.includes("Write dates like 24 Dec 2026You"));
    // Removing one has a way back, where the keyboard is.
    // Opened again, the window has the keyboard where a rule is written, not on the button that removes one.
    await press(ben.button("Close", dialog() ?? document));
    await press(ben.button("See or change the rules for Garden's apps"));
    await until("the window again", dialog);
    expect(document.activeElement).toBe(dialog()?.querySelector("input"));
    await press(ben.button("Remove the rule: Write dates like 24 Dec 2026", document));
    await until("it to go", () => dialog()?.textContent?.includes("There are no rules yet."));
    expect(document.activeElement?.textContent).toBe("Put it back");
    await press(ben.button("Put it back", document));
    await until("it to be back", () => dialog()?.querySelector(".bd-rules li"));
    await press(ben.button("Close", dialog() ?? document));
    expect(ben.root.querySelector(".bd-team-rules")?.textContent).toContain("Write dates like 24 Dec 2026.");

    const line = () => asha.root.querySelector<HTMLButtonElement>(".bd-notes-line");
    await until("the line over her box", () => line()?.textContent === "Keeps to the rule for Garden's apps");
    const ask = async (words: string) => {
      const before = complete.mock.calls.length;
      await type(asha.root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea"), words);
      await press(asha.button("Send"));
      await until("the ask to be sent", () => complete.mock.calls.length > before);
      return JSON.stringify(complete.mock.calls[before][0]);
    };
    expect(await ask("Add a total")).toContain("- Write dates like 24 Dec 2026");
    await until("Builder to be done", () => !asha.button("Stop"));
    await press(line());
    await until("the window", dialog);
    await press(asha.button("Bring this app in line…", document));
    expect(dialog()).toBeNull();
    expect(asha.root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea")?.value).toContain("our team's rules for apps");
    await press(line());
    await until("the window again", dialog);
    await press(dialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]'));
    expect(asha.button("Bring this app in line…", document)).toBeUndefined();
    await press(asha.button("Close", dialog() ?? document));
    expect(line()?.textContent).toBe("Garden's rules are off in this app");
    expect(await ask("Add an average")).not.toContain("24 Dec 2026");

    await vic.start(draftOf("focus"));
    await until("the rules at Vic's", () => vic.button("See the rules for Garden's apps"));
    await press(vic.button("See the rules for Garden's apps"));
    await until("the window", dialog);
    expect(dialog()?.textContent).toContain("You can read them, but not change them.");
    expect(dialog()?.querySelector("input")).toBeNull();
    await press(vic.button("Close", dialog() ?? document));
  });
  it("agrees on words and a colour, offered from the team's own apps, and brings an open app in line", async () => {
    const complete = vi.fn(async function* (_: { role: string; content: string }[]) { yield { type: "done" as const }; });
    const team = fakeTeam(), asha = await builder(team, "ua", "Asha", { model: { ...model, complete } }), vic = await builder(team, "uv", "Vic", {}, false), ben = await openTeamApps(team.person("ub", "Ben")) as TeamApps;
    const about = (one: string) => page("Hi").replace("</main>", `</main><script type="application/json" data-mini-tables>${JSON.stringify({ [`${one}s`]: { one, title: "name", fields: { name: "text!" } } })}</script>`), mark = { glyph: "check", colour: "#2f9e58" };
    await ben.show({ projectId: "b1", name: "Invoices", about: "", number: 1, mark, page: { header, html: about("customer") } });
    await ben.show({ projectId: "b2", name: "Visits", about: "", number: 1, mark, page: { header, html: about("client") } });
    const styled = applyStyle(page("Client list"), parseStyle("focus #2b7be9 regular sans soft @mini")), fresh = await asha.store.create("Clients");
    const draft = { ...withApp(fresh, await commit(undefined, { html: styled, header: { ...header, name: "Clients" }, ask: "Clients", status: "done", at: 1 })), name: "Clients" };
    await asha.store.save(draft);

    // From what the two apps have in common: one press each.
    await asha.start(draftOf("focus"));
    await until("the way in", () => asha.button("Add the rules for Garden's apps"));
    await press(asha.button("Add the rules for Garden's apps"));
    await until("the words it found", () => asha.button("Say customer, not client", document));
    await press(asha.button("Say customer, not client", document));
    await until("the word", () => dialog()?.querySelector('[aria-label="Words"]')?.textContent?.includes("Say customer, not clientYou"));
    expect(asha.button("Say customer, not client", document)).toBeUndefined();
    expect(dialog()?.textContent).toContain("2 of the 2 apps here are green already.");
    await press(asha.button("Use green", document));
    await until("the colour", () => dialog()?.textContent?.includes("New apps in Garden are green, unless their maker asks for another colour. You chose it."));
    expect(asha.button("Green", document)?.getAttribute("aria-pressed")).toBe("true");
    // Typed ones; two ways of saying the same are refused in words.
    const box = (name: string) => { const label = [...dialog()?.querySelectorAll("label") ?? []].find((l) => l.textContent?.trim() === name); return label?.querySelector("input") ?? document.getElementById(label?.htmlFor ?? "") as HTMLInputElement | null; };
    await type(box("Say"), "client"); await press(asha.button("Add word", document));
    await until("why not", () => dialog()?.querySelector('[role="alert"]')?.textContent?.includes("The team says “customer” and not “client”."));
    await type(box("Say"), "site"); await type(box("Not"), "place, location"); await press(asha.button("Add word", document));
    await until("the second", () => dialog()?.textContent?.includes("Say site, not place or location"));
    await press(asha.button("Remove the word: site", document));
    await until("the way back", () => document.activeElement?.textContent === "Put it back");
    await press(asha.button("Close", dialog() ?? document));
    expect(asha.root.querySelector(".bd-team-rules")?.textContent).toContain("New apps are green. Say customer, not client.");

    // An app made before it: what it says otherwise, and its colour in one step.
    await act(async () => { render(null, asha.root); }); await asha.start(draft);
    const line = () => asha.root.querySelector<HTMLButtonElement>(".bd-notes-line");
    await until("the line over her box", () => line()?.textContent === "Keeps to the rule for Garden's apps");
    await press(line());
    await until("what it says", () => dialog()?.textContent?.includes("This app says client where Garden says customer."));
    await press(asha.button("Use the team's colour", document));
    await until("the new colour", async () => (await asha.store.load(draft.projectId ?? ""))?.app?.html.includes("focus #2f9e58 regular sans soft @mini"));
    await press(line());
    await until("the window", dialog);
    expect(asha.button("Use the team's colour", document)).toBeUndefined();
    await press(asha.button("Bring this app in line…", document));
    const words = asha.root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea");
    expect(words?.value).toContain("On its screens, say “customer” where it says “client”.");
    await press(asha.button("Send"));
    await until("the ask to be sent", () => complete.mock.calls.length > 0);
    expect(JSON.stringify(complete.mock.calls[0][0])).toContain('- \\"customer\\", not \\"client\\"');
    // Its colour is no question any more once an app is made.
    expect(JSON.stringify(complete.mock.calls[0][0])).not.toContain("The colour of the team's apps");

    // Somebody who may only look reads it all and changes nothing.
    await vic.start(draftOf("focus"));
    await until("it at Vic's", () => vic.button("See the rules for Garden's apps"));
    await press(vic.button("See the rules for Garden's apps"));
    await until("the window", dialog);
    expect(dialog()?.textContent).toContain("Say customer, not client");
    expect(dialog()?.querySelectorAll("input, .bd-soft-pick")).toHaveLength(0);
    await press(vic.button("Close", dialog() ?? document));
  });
  it("says, while someone describes an app, that a teammate has one like it or asked for one", async () => {
    const team = fakeTeam(), ben = await builder(team, "ub", "Ben"), asha = await openTeamApps(team.person("ua", "Asha")) as TeamApps, chen = await openTeamApps(team.person("uc", "Chen")) as TeamApps;
    const box = () => ben.root.querySelector<HTMLTextAreaElement>(".bd-start-box textarea"), line = () => ben.root.querySelector(".bd-start-col > .bd-team-same[data-on]")?.textContent ?? "";
    await asha.show({ projectId: "a1", name: "Meeting room keys", about: "Who has which key", number: 1, page: { header, html: page("Keys") } });
    await asha.ask("Order lunch for the whole office");
    await ben.start(draftOf("focus"));
    await until("the asks", () => ben.root.querySelector(".bd-team-asks .bd-say"));
    await type(box(), "Plan a birthday party");
    await new Promise((r) => setTimeout(r, 600)); await settle();
    expect(line()).toBe("");

    await type(box(), "Something to lend out our meeting room keys");
    await until("the line", () => line().includes("Asha already shows Meeting room keys, which may be what you need."));
    // Not that one: it stays away, and the keyboard is back in the box.
    await press(ben.button("Not what I mean"));
    expect(line()).toBe("");
    expect(document.activeElement).toBe(box());

    // What was asked for: made for her, from his own words.
    await type(box(), "Lunch orders for our office, with prices");
    await until("her ask", () => line().includes("Asha asked the team for an app: “Order lunch for the whole office”"));
    await press(ben.button("Make it for Asha"));
    await until("the note", () => ben.root.querySelector(".bd-start-origin")?.textContent?.includes("Asha asked the team for this."));
    expect(box()?.value).toBe("Lunch orders for our office, with prices");
    expect(line()).toBe("");
    await press(ben.button("Dismiss where this came from"));

    // Once someone makes it, that is what it says, and he can say that he wants it too.
    await chen.making(chen.asks()[0].id, "c1");
    await until("who makes it", () => line().includes("Chen is making an app that Asha asked for"));
    await press(ben.button("I want this too"));
    await until("his word", () => asha.asks()[0].wants.includes("Ben"));

    // Asking for one that is there already says so too.
    await press(ben.button("Ask for an app"));
    await type(ben.root.querySelector<HTMLTextAreaElement>(".bd-team-asks textarea"), "Meeting room keys");
    await until("the line there", () => ben.root.querySelector(".bd-team-asks .bd-team-same[data-on]")?.textContent?.includes("Asha already shows Meeting room keys"));
    await press(ben.root.querySelector<HTMLButtonElement>(".bd-team-asks .bd-team-same button") ?? undefined);
    await until("her app", () => ben.root.textContent?.includes("Meeting room keys") && !ben.root.querySelector(".bd-start"));
  });
  it("asks the team for an app, which a teammate makes and shows", async () => {
    const team = fakeTeam(), asha = await builder(team, "ua", "Asha"), ben = await builder(team, "ub", "Ben"), vic = await builder(team, "uv", "Vic", {}, false);
    const list = (who: typeof asha) => who.root.querySelector(".bd-team-asks");
    await vic.start(draftOf("focus"));
    expect(list(vic)).toBeNull();
    await asha.start(draftOf("focus"));
    await until("the way to ask", () => asha.button("Ask for an app"));
    expect(list(asha)?.textContent).toContain("Say what you need an app for. Anyone in Garden can make it.");
    await press(asha.button("Ask for an app"));
    expect(document.activeElement).toBe(list(asha)?.querySelector("textarea"));
    await type(list(asha)?.querySelector("textarea"), "Who has which key");
    await press(asha.button("Ask the team"));
    await until("her ask", () => list(asha)?.querySelector(".bd-say-text")?.textContent === "Who has which key");
    expect(list(asha)?.querySelector("textarea")).toBeNull();
    expect(asha.button("I want this too: Who has which key")).toBeUndefined();

    await ben.start(draftOf("focus"));
    await until("the ask at Ben's", () => ben.button("I want this too: Who has which key"));
    await press(ben.button("I want this too: Who has which key"));
    await until("his word at hers", () => list(asha)?.textContent?.includes("Ben wants it too."));
    expect(ben.button("I want this too: Who has which key")?.getAttribute("aria-pressed")).toBe("true");
    // Her words come into the box to read first. Nothing says that he makes it before he presses Make it.
    await press(ben.button("Make this: Who has which key"));
    await until("the words", () => ben.root.querySelector<HTMLTextAreaElement>(".bd-start-box textarea")?.value === "Who has which key");
    expect(ben.root.querySelector(".bd-start-origin")?.textContent).toContain("Asha asked the team for this.");
    expect(list(asha)?.textContent).not.toContain("making it");
    await press(ben.button("Make it"));
    await until("the word at Asha's", () => list(asha)?.textContent?.includes("Ben is making it."));

    // Someone who may only look reads it all, and has nothing to press.
    await act(async () => { render(null, vic.root); });
    await vic.start(draftOf("focus"));
    await until("the ask at Vic's", () => list(vic)?.textContent?.includes("Ben is making it."));
    expect(list(vic)?.querySelectorAll("button")).toHaveLength(0);
    // Once he shows it, she finds it there.
    const his = await openTeamApps(team.person("ub", "Ben")) as TeamApps;
    const project = [...team.of("team-apps").values()].map((e) => (e.value as { as?: string }).as).find(Boolean)?.split("~")[1] ?? "";
    expect(his.waitingFor(project)).toEqual(["Asha"]);
    await act(async () => { await his.show({ projectId: project, name: "Keys", about: "", number: 1, page: { header: { ...header, name: "Keys" }, html: page("Keys") } }); });
    await until("the app at Asha's", () => asha.button("Try Keys by Ben"));
    await press(asha.button("Try Keys by Ben"));
    await until("it open", () => asha.root.querySelector("iframe")?.getAttribute("srcdoc")?.includes("<h1>Keys</h1>"));
    await press(asha.button("Apps"));
    await until("the list", () => asha.button("Remove: Who has which key"));
    await press(asha.button("Remove: Who has which key"));
    await until("nothing left", () => !asha.root.querySelector(".bd-team-asks .bd-say"));
    expect([...team.of("team-apps").keys()].filter((k) => /^(ask|want|make)~/.test(k))).toEqual([]);
    his.close();
  });
  it("takes a change that someone suggests to a finished app to whoever makes it, and back", async () => {
    const team = fakeTeam(), asha = await builder(team, "ua", "Asha"), draft = await ashasApp(asha.store), id = draft.id;
    await asha.start(draft);
    // Ben has Habits in his Mini, and not in his Builder: Mini's own "Change in Builder" for it leads here.
    let params: (p: unknown) => void = () => {};
    const ben = await builder(team, "ub", "Ben", { installed: async () => [{ id, version: "1.0.0", name: "Habits" }], onViewParams: (f) => { params = f; return () => {}; } });
    await ben.start(draftOf("focus"));
    await act(async () => { params({ changeApp: id }); });
    await until("the reason and the way on", () => ben.button("Suggest a change…"));
    expect(ben.root.textContent).toContain("A teammate made it");
    await press(ben.button("Suggest a change…"));
    const list = (who: typeof ben) => who.root.querySelector(".bd-team-asks");
    await until("the box", () => list(ben)?.querySelector("textarea"));
    expect(list(ben)?.textContent).toContain("What should change in Habits?");
    expect(document.activeElement).toBe(list(ben)?.querySelector("textarea"));
    expect(ben.root.textContent).not.toContain("isn't among your apps here");
    await type(list(ben)?.querySelector("textarea"), "Weeks start on Sunday");
    await press(ben.button("Suggest it"));
    await until("his suggestion", () => list(ben)?.querySelector(".bd-say")?.textContent?.includes("A change to Habits."));
    expect(list(ben)?.querySelector("textarea")).toBeNull();
    expect(ben.button("Make this: Weeks start on Sunday")).toBeUndefined();

    // Asha has the app open: it is said there, and the words go into its box. Nothing is changed before she sends them.
    await until("the suggestion at Asha's", () => asha.root.textContent?.includes("Ben suggests a change to this app."));
    await press(asha.button("Change this"));
    await until("the words in the box", () => asha.root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea")?.value === "Weeks start on Sunday");
    expect(asha.root.textContent).not.toContain("Ben suggests a change");
    const kept = await asha.store.project(draft.projectId ?? "");
    await asha.store.save(withApp(kept, await commit(kept.app, { html: page("Three"), ask: "Weeks start on Sunday", status: "done", at: 3 })));
    act(() => { render(null, asha.root); });
    await asha.start(await asha.store.project(draft.projectId ?? ""));
    await until("what is left to do", () => asha.root.textContent?.includes("The change that Ben suggested is in the app."));
    await press(asha.button("Tell them"));
    await until("the word at Ben's", () => list(ben)?.textContent?.includes("Asha says that it is in the newest version."));
    expect(asha.root.textContent).not.toContain("The change that Ben suggested");
    await press(ben.button("Remove: Weeks start on Sunday"));
    await until("nothing left", () => !list(ben)?.querySelector(".bd-say"));
    expect([...team.of("team-apps").keys()].filter((k) => /^(ask|want|make)~/.test(k))).toEqual([]);
  });
  it("takes an ask from the app itself into the app's box once, and tells Mini when it is answered", async () => {
    let params: (p: unknown) => void = () => {};
    const answered = vi.fn(), team = fakeTeam(), asha = await builder(team, "ua", "Asha", { onViewParams: (f) => { params = f; return () => {}; }, answered }), draft = await ashasApp(asha.store), id = draft.id;
    // What Mini's own window writes when Ben reports it there, and another one that Chen asked for.
    const his = team.person("ub", "Ben"), ben = await openTeamApps(his) as TeamApps, chen = await openTeamApps(team.person("uc", "Chen")) as TeamApps;
    await ben.ask("Totals are off", { app: id, name: "Habits" }); await chen.ask("A map of it", { app: id, name: "Habits" });
    const key = [...team.of("team-apps").keys()], first = key.find((k) => /^ask~.*~ub$/.test(k)) ?? "", second = key.find((k) => /^ask~.*~uc$/.test(k)) ?? "";
    await asha.start(draftOf("focus"));
    const box = () => asha.root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea");
    await act(async () => { params({ changeApp: id, words: "Totals are off", ask: first, once: "abcd1234abcd1234" }); });
    await until("the words in the box", () => box()?.value === "Totals are off");
    expect(asha.root.textContent).not.toContain("Ben suggests a change");
    // The same view opened again brings the same words: they are not put in twice, over what she writes by then.
    await type(box(), "Totals are off by one");
    await act(async () => { params({ changeApp: id, words: "Totals are off", ask: first, once: "abcd1234abcd1234" }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(box()?.value).toBe("Totals are off by one");
    expect(answered).not.toHaveBeenCalled();
    // The other one is not now, with the reason.
    await press(asha.button("Apps"));
    await until("the list", () => asha.button("Not now: A map of it"));
    await press(asha.button("Not now: A map of it"));
    await until("the reason", () => asha.root.querySelector(".bd-team-asks textarea"));
    await type(asha.root.querySelector<HTMLTextAreaElement>(".bd-team-asks textarea"), "After the summer");
    await press(asha.button("Tell Chen"));
    await until("Mini told", () => answered.mock.calls.length);
    expect(answered.mock.calls).toEqual([[id, second]]);
    expect(team.of("team-apps").get(`make~${second}~ua`)?.value).toMatchObject({ no: "After the summer" });
    ben.close(); chen.close();
  });
  it("opens the box at once for someone who comes from the app itself, and the app for whoever makes it", async () => {
    let hers: (p: unknown) => void = () => {}, his: (p: unknown) => void = () => {};
    const team = fakeTeam(), asha = await builder(team, "ua", "Asha", { onViewParams: (f) => { hers = f; return () => {}; } }), draft = await ashasApp(asha.store), id = draft.id;
    const came = { intent: "builder.suggest", data: { name: "Pay me" }, from: id };
    const ben = await builder(team, "ub", "Ben", { installed: async () => [{ id, version: "1.0.0", name: "Habits" }], onViewParams: (f) => { his = f; return () => {}; } });
    await ben.start(draftOf("focus"));
    await act(async () => { his(came); });
    await until("the box", () => ben.root.querySelector(".bd-team-asks textarea"));
    expect(ben.root.querySelector(".bd-team-asks")?.textContent).toContain("What should change in Habits?");
    expect(ben.root.textContent).not.toMatch(/isn't among your apps here|Pay me/);
    await press(ben.button("Cancel"));
    expect(ben.root.querySelector(".bd-team-asks textarea")).toBeNull();
    // Nor does the reason come up once the box is closed: it was answered.
    expect(ben.root.textContent).not.toContain("isn't among your apps here");
    await asha.start(draftOf("focus"));
    await act(async () => { hers(came); });
    await until("the app itself", () => asha.root.querySelector(".bd-thread-composer"));
    expect(asha.root.querySelector(".bd-team-asks textarea")).toBeNull();
  });
  it("a change being written for one team's app does not go along to another workspace", async () => {
    let his: (p: unknown) => void = () => {}, moved: () => void = () => {};
    const id = "dev.mini.built.habits", a = fakeTeam(), b = fakeTeam();
    let now = a;
    const ben = await builder(a, "ub", "Ben", {
      installed: async () => [{ id, version: "1.0.0", name: "Habits" }], onViewParams: (f) => { his = f; return () => {}; },
      teamApps: () => openTeamApps(now.person("ub", "Ben", {}, true)), onTeam: (f) => { moved = f as () => void; return () => {}; },
    });
    await ben.start(draftOf("focus"));
    await act(async () => { his({ intent: "builder.suggest", data: {}, from: id }); });
    await until("the box", () => ben.root.querySelector(".bd-team-asks textarea"));
    now = b;
    await act(async () => { moved(); });
    await until("the other team", () => ben.button("Ask for an app"));
    expect(ben.root.querySelector(".bd-team-asks textarea")).toBeNull();
    expect(ben.root.textContent).not.toContain("Habits");
  });
  it("keeps what was typed when the ask can't be sent, and makes another app once the note is dismissed", async () => {
    const team = fakeTeam(), ben = await builder(team, "ub", "Ben");
    const asha = await openTeamApps(team.person("ua", "Asha")) as TeamApps;
    await asha.ask("Who has which key");
    await ben.start(draftOf("focus"));
    await until("the ask", () => ben.button("Ask for an app"));
    await press(ben.button("Ask for an app"));
    await type(ben.root.querySelector<HTMLTextAreaElement>(".bd-team-asks textarea"), "A lunch list");
    team.state.refuse = "collab_room_full";
    await press(ben.button("Ask the team"));
    await until("why", () => ben.root.querySelector(".bd-team-asks .mini-banner"));
    expect(ben.root.querySelector<HTMLTextAreaElement>(".bd-team-asks textarea")?.value).toBe("A lunch list");
    team.state.refuse = undefined;
    await press(ben.button("Cancel"));
    await press(ben.button("Make this: Who has which key"));
    await until("the note", () => ben.button("Dismiss where this came from"));
    await press(ben.button("Dismiss where this came from"));
    await press(ben.button("Make it"));
    await settle(); await settle();
    expect(asha.asks()[0].makers).toEqual([]);
    asha.close();
  });
});

describe("where one of these meets another", () => {
  const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  /** Another person's team, to show or say something past the screens. */
  const member = async (team: ReturnType<typeof fakeTeam>, id: string, name: string) => await openTeamApps(team.person(id, name)) as TeamApps;
  const shownHabits = async () => {
    const all = await shown();
    await press(all.asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    return all;
  };
  const fromShelf = async (who: Awaited<ReturnType<typeof builder>>) => {
    await until("the shelf", () => who.root.querySelector(".bd-team-shelf .bd-app-open"));
    await press(who.root.querySelector<HTMLElement>(".bd-team-shelf .bd-app-open"));
    await until("the app", () => who.root.querySelector("iframe"));
  };

  it("never offers a copy the version from before the maker used it", async () => {
    const { team, asha } = await shownHabits();
    await press(asha.button("Close", dialog() ?? document));
    const ben = await builder(team, "ub", "Ben"), [app] = (await member(team, "ub", "Ben")).list();
    const made = await teamCopy(await ben.store.create("Habits"), app, { header, html: page("Two") });
    const changed = withApp(made, await commit(made.app, { html: page("Bigger"), ask: "Make the title bigger.", status: "done", at: 3 }));
    await ben.store.save(changed);
    await ben.start(await ben.store.project(changed.projectId ?? "") as Draft);
    await until("the row to suggest it", async () => { await press(ben.button("More")); const row = rows().find((r) => r.textContent?.trim() === "Suggest to Asha…"); await press(row ?? ben.button("More")); return row; });
    await until("the dialog", dialog);
    await press(ben.button("Suggest it", document));
    await until("it to be with Asha", () => dialog()?.textContent?.includes("Asha has your version 2"));
    await press(ben.button("Close", dialog() ?? document));
    await until("Asha to hear", () => asha.root.textContent?.includes("Ben suggests a version of this app."));
    await press(asha.button("Read")); await until("the dialog", dialog);
    await press(asha.button("Try the version from Ben", document));
    await until("the button", () => asha.button("Use this version") && !asha.button("Use this version")?.disabled);
    await press(asha.button("Use this version"));
    await until("Ben to hear", () => ben.root.textContent?.includes("Asha used the version you suggested."));
    await press(ben.button("Read")); await until("the dialog", dialog);
    expect(dialog()?.textContent).toContain("Asha used it as version 3");
    expect(dialog()?.textContent).not.toContain("Your copy has version");
    expect(ben.button("See version 2", document)).toBeUndefined();
  });
  it("shares out the comments: a teammate does one in a copy, and the version they suggest says so", async () => {
    const { team, asha } = await shownHabits(), chen = await member(team, "uc", "Chen"), key = chen.list()[0].key;
    await press(asha.button("Close", dialog() ?? document));
    await chen.say(chen.list()[0], "Make the title bigger."); await chen.say(chen.list()[0], "Sort the list.");
    const ben = await builder(team, "ub", "Ben");
    await ben.start(draftOf("focus"));
    await fromShelf(ben);
    await until("what can be done", () => ben.button("I'll do this") && !ben.button("Make my own copy")?.disabled);
    await press(ben.button("I'll do this"));
    // A copy of their own, with the comment in the box, and the team knows.
    await until("the box", () => ben.root.querySelector<HTMLTextAreaElement>("textarea")?.value === "Make the title bigger.");
    expect(chen.comments(key).map((c) => c.work?.by)).toEqual(["Ben", undefined]);
    expect(ben.shared.did).toHaveBeenCalledWith("is doing what a comment asks for");
    const copies = async () => (await ben.store.projects()).length, had = await copies();
    await asha.store.projects();
    await whatTheySay(asha);
    expect(dialog()?.textContent).toContain("Ben is doing this.");
    // Only one is left to ask for, so there is no "all".
    expect(asha.button("Change all 2", document)).toBeUndefined();
    await press(asha.button("Close", dialog() ?? document));

    // The second one goes into the same copy.
    await act(async () => { for (const [f] of ben.shared.onOpen.mock.calls) f(key); });
    await until("Asha's app", () => ben.button("Go on with it"));
    expect(ben.button("Leave it to others")).toBeTruthy();
    await press(ben.button("I'll do this"));
    await until("the copy again", () => ben.root.querySelector<HTMLTextAreaElement>("textarea")?.value.includes("Sort the list."));
    expect(await copies()).toBe(had);

    await until("the row to suggest it", async () => { await press(ben.button("More")); const row = rows().find((r) => r.textContent?.trim() === "Suggest to Asha…"); await press(row ?? ben.button("More")); return row; });
    await until("the dialog", dialog);
    expect(dialog()?.textContent).toContain("Which comments does it answer?");
    const boxes = () => [...(dialog()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    expect(boxes().map((b) => b.checked)).toEqual([false, false]);
    await press(boxes()[0]);
    await press(ben.button("Suggest it", document));
    await until("it to be with Asha", () => dialog()?.textContent?.includes("Asha has your version 1"));
    await until("the comment to say so", () => chen.comments(key)[0].work?.made);
    expect(chen.comments(key)[1].work?.made).toBeUndefined();
    await press(ben.button("Close", dialog() ?? document));
    await whatTheySay(asha);
    expect(dialog()?.textContent).toContain("In the version that Ben suggests.");
  });
  it("lets a teammate suggest other words, seen in the app, that the maker puts in with one press", async () => {
    const { team, asha } = await shownHabits(), chen = await member(team, "uc", "Chen"), key = chen.list()[0].key, was = /<h1>(.*?)<\/h1>/.exec((await chen.page(chen.list()[0])).html)?.[1] ?? "";
    await press(asha.button("Close", dialog() ?? document));
    const ben = await builder(team, "ub", "Ben");
    await ben.start(draftOf("focus"));
    await fromShelf(ben);
    await until("the app", () => ben.root.querySelector(".bd-team-frame iframe") && !ben.button("Make my own copy")?.disabled);
    const frame = ben.root.querySelector(".bd-team-frame iframe") as HTMLIFrameElement, channel = /"channel":"([^"]+)"/.exec(frame.getAttribute("srcdoc") ?? "")?.[1], sent = vi.spyOn(frame.contentWindow as Window, "postMessage");
    const said = () => sent.mock.calls.map(([m]) => m as unknown as { type: string; path?: string; was?: string; to?: string }).filter((m) => m.type === "reword").pop();
    const point = async (words: string) => { await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: { miniPreview: 1, channel, payload: JSON.stringify({ type: "pointed", kind: "heading", text: words, path: "body > main > h1", html: "", words }) }, source: frame.contentWindow, origin: "null" })); }); await settle(); };
    // What somebody typed into the app is not the maker's to change.
    await point("Water the plants");
    expect(ben.button("Suggest other words")).toBeUndefined();
    await point(was);
    await press(ben.button("Suggest other words"));
    const box = () => ben.root.querySelector<HTMLInputElement>(".bd-team-say input");
    expect(box()?.value).toBe(was);
    expect(document.activeElement).toBe(box());
    expect(ben.button("Suggest them")?.disabled).toBe(true);
    await type(box(), "Habits & more");
    expect(said()).toMatchObject({ path: "body > main > h1", was, to: "Habits & more" });
    await press(ben.button("Write a comment instead"));
    expect(said()?.to).toBeUndefined();
    await press(ben.button("Suggest other words"));
    await type(box(), "Habits & more");
    await press(ben.button("Suggest them"));
    await until("the comment", () => chen.comments(key).length === 1);
    expect(chen.comments(key)[0]).toMatchObject({ text: `Change “${was}” to “Habits & more”`, words: { was, to: "Habits & more" }, part: { path: "body > main > h1" } });
    expect(ben.shared.did).toHaveBeenCalledWith("suggested other words");
    expect(said()?.to).toBeUndefined();
    await press(ben.button("See it in the app"));
    expect(said()?.to).toBe("Habits & more");
    expect(ben.button("See it in the app")?.getAttribute("aria-pressed")).toBe("true");
    await press(ben.button("See it in the app"));
    expect(said()?.to).toBeUndefined();

    await whatTheySay(asha);
    await press(asha.button("Use these words", document));
    await until("the words to be in", () => asha.button("In your app", document));
    expect(asha.button("In your app", document)?.disabled).toBe(true);
    const mine = async () => (await Promise.all((await asha.store.projects()).map((p) => asha.store.project(p.id)))).some((d) => d.app?.html.includes("<h1>Habits &amp; more</h1>"));
    await until("the app to be kept", mine);
    // The next version answers it already.
    await until("the way to show it", () => [...(dialog()?.querySelectorAll("button") ?? [])].some((b) => /^Show version/.test(b.textContent ?? "")));
    await press([...(dialog()?.querySelectorAll("button") ?? [])].find((b) => /^Show version/.test(b.textContent ?? "")));
    expect(dialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
  });
  it("lets the maker stop showing an app that was deleted", async () => {
    const { team, asha } = await shownHabits();
    await press(asha.button("Close", dialog() ?? document));
    await press(asha.button("Apps"));
    await until("the app's own menu", () => asha.root.querySelector('[aria-label^="More for"], [aria-label*="actions"], .bd-app-more button, button.bd-app-more'));
    await press(asha.root.querySelector<HTMLElement>('[aria-label^="More for"], [aria-label*="actions"], .bd-app-more button, button.bd-app-more'));
    await press(rows().find((r) => /^Delete/.test(r.textContent?.trim() ?? "")));
    const sure = dialog() && [...dialog()?.querySelectorAll("button") ?? []].find((b) => /^Delete/.test(b.textContent ?? ""));
    if (sure) await press(sure);
    await until("the word about it", () => document.body.textContent?.includes("It is still shown in Garden: open it there to stop that"));
    await fromShelf(asha);
    await press(asha.button("Stop showing it…"));
    expect(dialog()?.textContent).toContain("You don't have the app itself on this device");
    await press(asha.button("Stop showing it", dialog() ?? document));
    await until("Start", () => !asha.root.querySelector(".bd-team"));
    expect((await member(team, "ub", "Ben")).list()).toEqual([]);
  });
  it("puts back a comment and an ask that the person took back, with the keyboard on the way back", async () => {
    const team = fakeTeam(), ben = await builder(team, "ub", "Ben");
    const hers = await openTeamApps(team.person("ua", "Asha")) as TeamApps, his = await openTeamApps(team.person("ub", "Ben")) as TeamApps;
    await hers.show({ projectId: "ashas", name: "Habits", about: "", number: 1, page: { header, html: page("One") } });
    const app = his.list()[0];
    await his.say(app, "Bigger, please"); await his.ask("Who brings what");
    await ben.start(draftOf("focus"));
    await until("the ask", () => ben.button("Take back: Who brings what"));
    await press(ben.button("Take back: Who brings what"));
    await until("it to go", () => ben.root.textContent?.includes("Removed “Who brings what”."));
    expect(document.activeElement?.textContent).toBe("Put it back");
    await press(ben.button("Put it back"));
    await until("it to be back", () => ben.button("Take back: Who brings what"));
    expect(ben.button("Put it back")).toBeUndefined();

    await press([...ben.root.querySelectorAll<HTMLElement>(".bd-team-card button")][0]);
    await until("the comment", () => ben.button("Delete"));
    await press(ben.button("Delete"));
    await until("it to go", () => ben.root.textContent?.includes("Removed “Bigger, please”."));
    expect(his.comments(app.key)).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Put it back");
    await press(ben.button("Put it back"));
    await until("it to be back", () => ben.button("Delete"));
    expect(his.comments(app.key).map((c) => c.text)).toEqual(["Bigger, please"]);
    expect(ben.button("Put it back")).toBeUndefined();
    hers.close(); his.close();
  });
  it("takes the keyboard to the way back once that can be pressed", () => {
    const root = document.createElement("div"); document.body.appendChild(root); roots.push(root);
    const draw = (busy: boolean) => act(() => { render(h(TeamGone, { text: "Bigger", busy, onBack: () => {} }), root); });
    draw(true); expect(document.activeElement).toBe(document.body);
    draw(false); expect(document.activeElement?.textContent).toBe("Put it back");
    // Words that end a sentence themselves get no second full stop.
    act(() => { render(h(TeamGone, { text: "Bigger, please.", onBack: () => {} }), root); }); expect(root.textContent).toContain("Removed “Bigger, please”.");
  });
  it("closes a teammate's app when Mini goes to one's own copy, where there is no team", async () => {
    const team = fakeTeam(), asha = await member(team, "ua", "Asha");
    await asha.show({ projectId: "0f0f", name: "Habits", about: "", number: 1, page: { header, html: page("One") } });
    let personal = false, moved = () => {};
    const ben = await builder(team, "ub", "Ben", { teamApps: () => openTeamApps(team.person("ub", "Ben", personal ? { kind: "personal" } : {})), onTeam: (f) => { moved = f; return () => {}; } });
    await ben.start(draftOf("focus"));
    await fromShelf(ben);
    personal = true;
    await act(async () => { moved(); });
    await until("Start without the team", () => !ben.root.querySelector(".bd-team") && !ben.root.textContent?.includes("Getting your team's apps"));
    expect(ben.root.querySelector(".bd-team-shelf")).toBeNull();
  });
  it("keeps a comment being written when its writer may only look from now on, and sends it once they may write again", async () => {
    const team = fakeTeam(), asha = await member(team, "ua", "Asha");
    await asha.show({ projectId: "0f0f", name: "Habits", about: "", number: 1, page: { header, html: page("One") } });
    const ben = await builder(team, "ub", "Ben");
    await ben.start(draftOf("focus"));
    await fromShelf(ben);
    await type(ben.root.querySelector("textarea"), "Bigger title");
    await act(async () => { team.become("ub", false); }); await settle();
    expect(ben.root.querySelector("textarea")?.value).toBe("Bigger title"); expect(ben.button("Comment")).toBeUndefined();
    expect(ben.root.textContent).toContain("You can only look at this now, so your comment can't be sent. Copy your words if you still need them.");
    await act(async () => { team.become("ub", true); }); await settle();
    await press(ben.button("Comment"));
    await until("the comment", () => ben.root.querySelector(".bd-say-text")?.textContent === "Bigger title");
  });
  it("keeps what is typed on while a comment is being sent", async () => {
    const team = fakeTeam(), asha = await member(team, "ua", "Asha");
    await asha.show({ projectId: "0f0f", name: "Habits", about: "", number: 1, page: { header, html: page("One") } });
    let go = () => {};
    const ben = await builder(team, "ub", "Ben", { teamApps: async () => { const mine = await member(team, "ub", "Ben"); return { ...mine, say: async (...a: Parameters<TeamApps["say"]>) => { await new Promise<void>((r) => { go = r; }); await mine.say(...a); } }; } });
    await ben.start(draftOf("focus"));
    await fromShelf(ben);
    const box = () => ben.root.querySelector("textarea");
    await type(box(), "Bigger title"); await press(ben.button("Comment"));
    await type(box(), "Bigger title And blue");
    await act(async () => { go(); });
    await until("the comment", () => ben.root.querySelector(".bd-say-text")?.textContent === "Bigger title");
    await until("the rest to stay", () => box()?.value === "And blue");
    await type(box(), "And blue"); await press(ben.button("Comment")); await act(async () => { go(); });
    await until("the second", () => ben.root.querySelectorAll(".bd-say-text").length === 2);
    await until("an empty box", () => box()?.value === "");
  });
  it("says that a version is shown when only its comments could not be ticked", async () => {
    const { team, asha } = await shownHabits();
    const ben = await member(team, "ub", "Ben"), [app] = ben.list();
    await act(async () => { await ben.say(app, "Call it three"); });
    await press(asha.button("Close", dialog() ?? document));
    // The app goes on, and answers the comment.
    const open = asha.store, [mine] = await open.projects(), draft = await open.project(mine.id);
    const next = withApp(draft, await commit(draft.app, { html: page("Three"), ask: "Call it three", status: "done", at: 5 }));
    await open.save(next);
    const again = await builder(team, "ua", "Asha", { store: open, teamApps: async () => ({ ...await member(team, "ua", "Asha"), setDone: async () => { throw new Error("Your team didn't get this."); } }) });
    await again.start(next);
    await whatTheySay(again);
    await press(again.button("Show version 3…", document));
    await press(again.button("Show version 3", document));
    await until("the version", () => dialog()?.textContent?.includes("The team has version 3"));
    await until("the word about the comments", () => dialog()?.querySelector("[aria-live=assertive]")?.textContent?.includes("Version 3 is shown, but not every comment it answers could be marked as done."));
    expect(ben.list()[0].number).toBe(3);
  });
  it("tells two versions with the same number apart, and asks nothing of someone who may only look", async () => {
    const team = fakeTeam(), asha = await member(team, "ua", "Asha"), ben = await member(team, "ub", "Ben");
    const show = (label: string) => asha.show({ projectId: "0f0f", name: "Habits", about: "", number: 2, page: { header, html: page(label) } });
    await show("Two");
    await ben.say(ben.list()[0], "The title is wrong"); await ben.answer(ben.list()[0], false);
    await show("Two, another way"); await asha.offerHand(asha.list()[0].key, "");
    const chen = await builder(team, "uc", "Chen", {}, false);
    await chen.start(draftOf("focus"));
    await until("the shelf", () => chen.root.querySelector(".bd-team-shelf .bd-app-open"));
    expect(chen.root.querySelector(".bd-team-shelf")?.textContent).toContain("Asha is looking for someone to carry on with it");
    expect(chen.root.querySelector(".bd-team-shelf .bd-app-open")?.getAttribute("title")).toBe("Try Habits");
    await fromShelf(chen);
    expect(chen.root.querySelector(".bd-say-head")?.textContent).toContain("on an earlier version 2");
    expect(chen.root.querySelector(".bd-answers")?.textContent).toBe("Ben wanted changes in an earlier version 2.");
    expect(chen.button("Make my own copy")?.title).not.toContain("suggest");
  });
});

// Mini's Library has one page for the apps a team made, and sends people here for one in the making.
describe("opened from Mini's page of the team's apps", () => {
  const key = "app~habits~ua";
  it("takes the key of a card alone, and nothing that another app hands over", () => {
    expect(teamAppParam({ teamApp: key })).toBe(key);
    for (const bad of [null, "x", {}, { teamApp: 1 }, { teamApp: "say~x~ua" }, { teamApp: "app~../x~ua" }, { teamApp: `${key}~more` }, { teamApp: key, [HANDOFF_KEY]: "h1" }]) expect(teamAppParam(bad)).toBeNull();
  });
  it("shows a teammate's app to try, and the maker what the team says of their own", async () => {
    const { team, asha } = await shown();
    await press(asha.button("Show it", document));
    await until("the version", () => dialog()?.textContent?.includes("The team has version 2"));
    await press(asha.button("Close", dialog() ?? document));
    const card = { key: "" };
    { const look = await openTeamApps(team.person("ub", "Ben", {}, true)); await until("the card", () => look?.list().length); card.key = look?.list()[0]?.key ?? ""; }
    let send: (p: unknown) => void = () => {};
    const ben = await builder(team, "ub", "Ben", { onViewParams: (cb: (p: unknown) => void) => { send = cb; return () => {}; } });
    await ben.start(draftOf("focus"));
    await act(async () => { send({ teamApp: card.key }); });
    await until("Asha's app", () => ben.button("Make my own copy"));
    let sendAsha: (p: unknown) => void = () => {};
    const again = await builder(team, "ua", "Asha", { store: asha.store, onViewParams: (cb: (p: unknown) => void) => { sendAsha = cb; return () => {}; } });
    await again.start(draftOf("focus"));
    await act(async () => { sendAsha({ teamApp: card.key }); });
    await until("what the team says", () => dialog()?.textContent?.includes("The team has version 2"));
  });
  it("one that the maker took back says so", async () => {
    let send: (p: unknown) => void = () => {};
    const ben = await builder(fakeTeam(), "ub", "Ben", { onViewParams: (cb: (p: unknown) => void) => { send = cb; return () => {}; } });
    await ben.start(draftOf("focus"));
    await act(async () => { send({ teamApp: key }); });
    await until("the word", () => ben.root.textContent?.includes("This app isn't shown any more"));
  });
});
