// @vitest-environment happy-dom
// Showing an app to the team from both sides (docs/design/builder-team-apps.md): the maker shows it from More, a teammate finds it on
// Start, tries it, says something and copies it, and the maker reads that and asks for the change.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { openTeamApps, type TeamApps } from "../src/core/teamApps";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { moreRows } from "../src/ui/Header";
import { shelfLine } from "../src/ui/TeamShelf";
import { newComments, teamNews } from "../src/ui/useTeamApps";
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
  const store = new Store(null), shared = { show: vi.fn(), onOpen: vi.fn((_: (key: string) => void) => () => {}) };
  let seen: unknown = null;
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model, shared,
    teamApps: () => openTeamApps(team.person(id, name, {}, canWrite)), teamSeen: { get: async () => seen, set: async (v) => { seen = v; } }, ...over,
  };
  const start = async (initial: Draft) => { act(() => { render(h(App, { initial, host }), root); }); await settle(); await settle(); };
  /** Everything on this person's screen: their own frame, and the dialog or menu that is open. */
  const button = (words: string, within: ParentNode = root) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === words);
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
    expect(shelfLine(card, { all: 0, fresh: 0, good: 0 })).toBe("Asha · Just now");
    expect(shelfLine(card, { all: 2, fresh: 2, good: 0 })).toBe("Asha · Just now · 2 comments");
    expect(shelfLine({ ...card, by: "You", mine: true }, { all: 3, fresh: 1, good: 0 })).toBe("You · Just now · 1 new comment");
    expect(shelfLine(card, { all: 1, fresh: 0, good: 2 })).toBe("Asha · Just now · 1 comment · 2 say it looks good");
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
  });
  it("lets a teammate try it, comment and make a copy, and brings the comment to the maker", async () => {
    const { team, asha } = await shown();
    await press(asha.button("Show it", document));
    await until("the app to be shown", () => dialog()?.textContent?.includes("The team has version 2"));
    await press(asha.button("Close", dialog() ?? document));

    const ben = await builder(team, "ub", "Ben");
    await ben.start(draftOf("focus"));
    await until("the shelf", () => ben.root.querySelector(".bd-team-shelf"));
    expect(ben.root.querySelector(".bd-team-shelf h2")?.textContent).toBe("Shown in Garden");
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
    await press(asha.button("Stop showing it", document));
    expect(dialog()?.textContent).toContain("Stop showing Habits?");
    await press(asha.button("Stop showing it", dialog() ?? document));
    await until("the word that it is gone", () => ben.root.textContent?.includes("Asha stopped showing this app."));
    await press(ben.button("Apps"));
    await act(async () => { open(key); });
    await until("the plain line", () => ben.root.textContent?.includes("This app isn't shown any more"));
  });
});
