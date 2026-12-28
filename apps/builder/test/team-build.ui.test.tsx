// @vitest-environment happy-dom
// Two people build one app (docs/design/builder-team-apps.md, "Building it together"), each in their own Builder: what one makes is there
// for the other to look at, nothing changes in anyone's app without a press, and nobody's work is lost when both change it at once.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import { sanitize } from "../src/core/app/sanitize";
import type { BuildChange, BuildVersion, TeamBuild } from "../src/core/teamBuild";
import { Store } from "../src/core/persist";
import { openTeamApps } from "../src/core/teamApps";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { buildLine } from "../src/ui/BuildTogether";
import { fakeTeam } from "./fakeTeam";

const header: AppHeader = { name: "Habits", description: "Tick what you did.", icon: "check", permissions: [] };
const START = sanitize(`<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Habits</title>\n</head>\n<body>\n<main>\n<h1>Habits</h1>\n<p>List</p>\n<p>More</p>\n<p>Foot</p>\n</main>\n</body>\n</html>`).html;
const roots: HTMLElement[] = [];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
async function until<T>(what: string, check: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (let i = 0; i < 160; i++) { const v = await check(); if (v) return v; await settle(); }
  throw new Error(`Timed out waiting for ${what}: ${roots.map((r) => r.querySelector(".bd-mates, .bd-theirs")?.textContent ?? "no bar").join(" | ")}`);
}
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { b.click(); }); await settle(); };
afterEach(() => { for (const r of roots.splice(0)) { act(() => { render(null, r); }); r.remove(); } });

type Team = ReturnType<typeof fakeTeam>;
/** What the model writes back: `change` of the page that the person has. */
function person(team: Team, id: string, name: string, canWrite = true) {
  const root = document.createElement("div"); document.body.appendChild(root); roots.push(root);
  const store = new Store(null);
  const model: HostModel = { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
  const host: Host = {
    store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model,
    teamApps: () => openTeamApps(team.person(id, name, {}, canWrite)), shared: { show: vi.fn(), onOpen: vi.fn(() => () => {}) },
  };
  const all = (within: ParentNode) => [...within.querySelectorAll<HTMLButtonElement>("button")];
  const button = (words: string, within: ParentNode = root) => all(within).find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === words) ?? all(within).find((b) => b.textContent?.trim() === words);
  const bar = () => root.querySelector(".bd-mates")?.textContent ?? "";
  const start = async (initial: Draft) => { act(() => { render(null, root); render(h(App, { initial, host }), root); }); await settle(); await settle(); };
  const kept = async (): Promise<Draft> => { const list = await store.projects(); const last = [...list].sort((a, b) => b.updatedAt - a.updatedAt)[0]; return store.project(last?.id ?? ""); };
  /** A change as a turn makes it, without a model: the app is opened again with it. */
  const change = async (from: string, to: string, ask: string) => {
    const d = await until("the app to be kept", async () => { const k = await kept(); return k.build ? k : undefined; }), app = await commit(d.app, { html: (d.app?.html ?? "").replace(from, to), ask, status: "done" }), next = withApp(d, app);
    await store.save(next); await start(next);
  };
  return { root, store, start, button, bar, kept, change, html: async () => (await kept()).app?.html ?? "" };
}
type Person = ReturnType<typeof person>;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');

async function two() {
  const team = fakeTeam(), asha = person(team, "ua", "Asha"), ben = person(team, "ub", "Ben");
  const fresh = await asha.store.create("Habits"), draft: Draft = { ...withApp(fresh, await commit(undefined, { html: START, header, ask: "A habit tracker", status: "done" })), name: "Habits" };
  await asha.store.save(draft);
  await asha.start(draft);
  const row = (words: string) => until(words, async () => { await press(asha.button("More")); const r = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.trim() === words); if (!r) await press(asha.button("More")); return r; });
  await press(await row("Show to the team…"));
  await until("the dialog", () => dialog());
  await press(asha.button("Show it", document));
  const build = await until("the way to build it together", () => asha.button("Build it together…", document));
  // The button that was pressed is gone: the keyboard is on the window, and not on whatever took the button's place.
  expect(document.activeElement).toBe(dialog());
  await press(build);
  expect(dialog()?.textContent).toContain("before it is in the app");
  await press(asha.button("Build it together", document));
  await until("Asha's bar", () => asha.bar().includes("You have the newest version."));
  await ben.start(await ben.store.create("Untitled app"));
  await until("the app on Ben's first screen", async () => { const b = [...ben.root.querySelectorAll<HTMLElement>(".bd-team-card button")][0]; if (b) return b; await press(ben.button("Apps") ?? ben.button("Builder") ?? null).catch(() => {}); return undefined; }).then(press);
  await press(await until("the way to build it with Asha", () => ben.button("Build it with Asha")));
  await until("Ben's bar", () => ben.bar().includes("You have the newest version."));
  return { team, asha, ben };
}
const segment = (who: Person, group: string, words: string) => [...who.root.querySelectorAll<HTMLElement>(`[aria-label="${group}"] [role="radio"]`)].find((b) => b.textContent?.trim() === words);

describe("building one app together", () => {
  it("shows what a teammate made before it is in the app, and adds and brings it in with a press each", async () => {
    const { asha, ben } = await two();
    expect(await ben.html()).toBe(await asha.html());
    await ben.change("<p>Foot</p>", "<p>Made by us</p>", "Change the footer");
    await until("Asha to see it", () => asha.bar().includes("Ben made “Change the footer”. It isn't in the app yet."));
    expect(await asha.html()).toContain("Foot");
    await press(asha.button("See it"));
    await until("the look at it", () => asha.root.querySelector(".bd-theirs iframe"));
    expect(asha.root.querySelector(".bd-theirs")?.textContent).toContain("Ben made “Change the footer”");
    expect(asha.root.querySelector<HTMLIFrameElement>(".bd-theirs iframe")?.srcdoc).toContain("Made by us");
    expect(await asha.html()).toContain("Foot");
    await press(asha.button("Back to your app"));
    await press(await until("Ben's way to add it", () => ben.button("Add mine to the app")));
    await until("Asha to hear of it", () => asha.bar().includes("Ben added “Change the footer”."));
    expect(await asha.html()).toContain("Foot");
    await press(asha.button("Bring it in"));
    await until("Asha to have it", () => asha.bar().includes("You have the newest version."));
    await until("it to be kept", async () => (await asha.html()).includes("Made by us"));
    expect(ben.bar()).toContain("You have the newest version.");
  });
  it("puts both changes together when both are made at once", async () => {
    const { asha, ben } = await two();
    await Promise.all([ben.change("<p>Foot</p>", "<p>Made by us</p>", "Change the footer"), asha.change("<h1>Habits</h1>", "<h1>My habits</h1>", "Rename it")]);
    const [a, b] = await until("both ways to add", () => { const x = asha.button("Add mine to the app"), y = ben.button("Add mine to the app"); return x && y && !x.disabled && !y.disabled ? [x, y] as const : undefined; });
    await act(async () => { a.click(); b.click(); });
    const [first, second, theirs] = await until("one to be first", () => (asha.bar().includes("Ben added") ? [ben, asha, "Ben"] as const : ben.bar().includes("Asha added") ? [asha, ben, "Asha"] as const : undefined));
    expect(theirs).toBeTruthy();
    await press(await until("the way to bring it in", () => { const x = second.button("Bring it in"); return x?.disabled ? undefined : x; }));
    await until("both in the second one's", async () => { const t = await second.html(); return t.includes("My habits") && t.includes("Made by us"); });
    await press(await until("the way to add both", () => second.button("Add mine to the app")));
    await press(await until("the first to hear", () => first.button("Bring it in")));
    await until("both in the first one's", async () => { const t = await first.html(); return t.includes("My habits") && t.includes("Made by us"); });
  });
  it("lets the person choose where both changed the same, before anything changes", async () => {
    const { asha, ben } = await two();
    await ben.change("<h1>Habits</h1>", "<h1>Our habits</h1>", "Call it Our habits");
    await press(await until("Ben's way to add it", () => ben.button("Add mine to the app")));
    await asha.change("<h1>Habits</h1>", "<h1>My habits</h1>", "Call it My habits");
    await press(await until("the way to bring it in", () => asha.button("Bring it in")));
    const look = await until("the choice", () => { const l = asha.root.querySelector(".bd-theirs-place"); return l && asha.root.querySelector(".bd-theirs"); });
    expect(look.textContent).toContain("Yours: My habitsBen: Our habits");
    expect(asha.button("Bring it in")?.disabled).toBe(true);
    expect(await asha.html()).toContain("My habits");
    await press(segment(asha, "The words here", "Yours"));
    expect(asha.root.querySelector<HTMLIFrameElement>(".bd-theirs iframe")?.srcdoc).toContain("My habits");
    await press(asha.button("Bring it in"));
    await press(await until("the way to add it", () => asha.button("Add mine to the app")));
    await press(await until("Ben to hear", () => ben.button("See it")));
    await until("what Ben is told", () => ben.root.querySelector(".bd-theirs")?.textContent?.includes("Asha kept their own where two of you had changed the same."));
    await press(ben.button("Bring it in"));
    await until("Ben to have it", async () => (await ben.html()).includes("My habits"));
    const turns = (await ben.kept()).app;
    expect(Object.values(turns?.snapshots ?? {}).some((s) => s.includes("Our habits"))).toBe(true);
  });
  it("puts a teammate's change in one's own app, or in everyone's", async () => {
    const { asha, ben } = await two();
    await ben.change("<p>Foot</p>", "<p>Made by us</p>", "Change the footer");
    await press(await until("the way to look", () => asha.button("See it")));
    await press(await until("the way to add it", () => { const b = asha.button("Add it to the app"); return b && asha.root.querySelector(".bd-theirs iframe") && !b.disabled ? b : undefined; }));
    await until("Asha to have it", async () => (await asha.html()).includes("Made by us"));
    await until("Ben to be told nothing is left to add", () => ben.bar().includes("You have the newest version."));
    await ben.change("<p>More</p>", "<p>Even more</p>", "Say more");
    await press(await until("the way to look again", () => asha.button("See it")));
    await press(await until("the way to put it in", () => { const b = asha.button("Put it in mine"); return b?.disabled ? undefined : b; }));
    await until("only Asha's to have it", async () => (await asha.html()).includes("Even more"));
    await until("Asha to be able to add it", () => asha.button("Add mine to the app"));
    expect(asha.bar()).toContain("“Say more (by Ben)” is only in yours.");
  });
  it("is stopped by its maker for everyone, or left, and each keeps their app", async () => {
    const { team, asha, ben } = await two();
    await press(asha.button("Who builds this app"));
    expect(dialog()?.textContent).toContain("Ben");
    await press(asha.button("Stop building it together…", document));
    await press(asha.button("Stop for everyone", document));
    await until("Ben to hear", () => ben.bar().includes("This app isn't built together any more."));
    await until("Asha's own bar to go", () => !asha.root.querySelector(".bd-mates"));
    expect([...team.rooms].find(([n]) => n.startsWith("team-build-"))?.[1].size).toBe(0);
    await press(ben.button("OK"));
    expect(ben.root.querySelector(".bd-mates")).toBeNull();
    expect(await ben.html()).toContain("Habits");
  });
  it("is only shown to someone who may not change things here", async () => {
    const { team } = await two(), vic = person(team, "uv", "Vic", false);
    await vic.start(await vic.store.create("Untitled app"));
    const card = await until("the app on Vic's first screen", async () => { const b = vic.root.querySelector<HTMLElement>(".bd-team-card button"); if (b) return b; await press(vic.button("Apps") ?? vic.button("Builder") ?? null).catch(() => {}); return undefined; });
    expect(vic.root.textContent).not.toContain("Build it with Asha");
    await press(card);
    await until("the app", () => vic.button("Back to all apps") ?? vic.button("Try it together") ?? vic.root.querySelector<HTMLElement>(".bd-team"));
    expect(vic.button("Build it with Asha")).toBeUndefined();
  });
  it("says one thing at a time, the most pressing first", () => {
    const v = (n: number, by: string, note: string, mine = false): BuildVersion => ({ n, owner: by, by, mine, version: `v${n}`, note, at: 0, has: [] });
    const say = (o: { behind?: BuildVersion[]; changed?: boolean; note?: string; changes?: BuildChange[]; making?: string; offline?: boolean }) => buildLine({
      standing: { behind: o.behind ?? [], changed: o.changed ?? false, note: o.note ?? "", apart: false }, changes: o.changes ?? [],
      here: [{ id: "b", by: "Ben", hue: 1, ...(o.making ? { doing: o.making } : {}) }], build: { offline: () => o.offline ?? false } as TeamBuild,
    });
    const bens: BuildChange = { owner: "b", by: "Ben", mine: false, n: 1, version: "x", note: "Red", at: 0 };
    expect(say({ behind: [v(2, "Ben", "Blue")], changes: [bens], changed: true, offline: true }).text).toContain("You are offline.");
    expect(say({ behind: [v(2, "Ben", "Blue")], changes: [bens], changed: true })).toMatchObject({ text: "Ben added “Blue”.", bring: "Bring it in" });
    expect(say({ behind: [v(3, "Cara", "Big"), v(2, "Ben", "Blue")] })).toMatchObject({ text: "Cara and Ben added 2 changes.", bring: "Bring them in" });
    expect(say({ behind: [v(2, "You", "Blue", true)] })).toMatchObject({ bring: "Bring it back" });
    expect(say({ changes: [bens], making: "Green" })).toMatchObject({ text: "Ben made “Red”. It isn't in the app yet.", see: { kind: "change", owner: "b" } });
    expect(say({ making: "Green", changed: true }).text).toBe("Ben is making “Green”.");
    expect(say({ changed: true, note: "Red" }).text).toContain("“Red” is only in yours.");
    expect(say({ changed: true, note: "One thing and another; ".repeat(4) }).text).toContain("Your changes are only in yours.");
    expect(say({}).text).toBe("You have the newest version. Ben is here too.");
  });
});
