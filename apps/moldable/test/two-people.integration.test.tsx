// @vitest-environment happy-dom
// Shared notebook pages with a real Portal and a real Mini for each person: Asha and Ben, and Vic, who may only look. First the room
// itself (src/teamBook.ts), then Moldable's own page as each of them. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how
// to run it).
import type { ChildProcess, spawn as Spawn } from "node:child_process";
import type { Mini, SharedItem } from "@mini/sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { newSnippet, type SnippetKind } from "../src/core/notebook";
import { openTeamBook, PAGES_ROOM, type TeamBook } from "../src/teamBook";
import { runKey } from "../src/core/pageRuns";
import { PINS_ROOM } from "../src/teamPins";
import { TOGETHER_TEMPLATES } from "../src/core/samples";
import { openTeamValue, valueRoom } from "../src/teamValue";
import { openTeamViews, VIEWS_ROOM } from "../src/teamViews";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.moldable";
type Args = Parameters<typeof Spawn>;
/** The Portal's process, so that one test can take the connection away and bring it back. */
const portal = vi.hoisted(() => ({ p: undefined as ChildProcess | undefined, args: undefined as unknown, spawn: undefined as unknown }));
vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  const spawn = (...args: Args) => {
    const p = real.spawn(...args);
    if ((args[1] as string[])[0] === "portal") Object.assign(portal, { p, args, spawn: real.spawn });
    return p;
  };
  return { ...real, default: { ...real, spawn }, spawn };
});
const stopPortal = () => new Promise<void>((done) => { portal.p?.once("exit", () => done()); portal.p?.kill("SIGTERM"); });
const startPortal = async () => {
  const p = (portal.spawn as typeof Spawn)(...(portal.args as Args));
  portal.p = p;
  let text = "";
  for (const s of [p.stdout, p.stderr]) s?.on("data", (d) => { text += d; });
  await until("the Portal again", () => /Mini portal running at/.test(text));
};

const text = (source: string) => newSnippet("text", source), script = (source: string) => newSnippet("script", source);
const words = (b: TeamBook, id: string) => b.page(id)?.snippets.map((s) => s.source);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Moldable's own page as this person, on its Notebook or its Tools. Every page has its own copy of the app. */
async function openPage(mini: Mini, tab = "Notebook", ready = "Nothing shared yet") {
  // What Mini's own window hears of an item and passes on from a teammate: the test plays that part.
  let named: SharedItem | null = null;
  const openers = new Set<(key: string) => unknown>(), { show, onOpen } = mini.shared;
  mini.shared.show = (item) => { named = item; show(item); };
  mini.shared.onOpen = (fn) => { openers.add(fn); const off = onOpen(fn); return () => { openers.delete(fn); off(); }; };
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { makeServices }, { h, render }] = await Promise.all([import("../src/ui/App"), import("../src/host"), import("preact")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, { services: await makeServices() }), root);
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const find = (want: string, sel = "button", from: ParentNode = root) => [...from.querySelectorAll<HTMLButtonElement>(sel)].find((b) => name(b) === want && !b.disabled);
  const press = async (want: string, sel?: string, from?: () => ParentNode | null | undefined) => {
    (await until(`${want}`, () => find(want, sel, from ? from() ?? document.createElement("i") : root))).click();
    await new Promise((r) => setTimeout(r, 0));
  };
  const page = {
    root, find, press, named: () => named,
    link: (key: string) => { for (const fn of openers) fn(key); },
    says: (want: string, ms?: number) => until(`“${want}”`, () => root.textContent?.includes(want), ms).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); }),
    row: async (title: string) => { (await until(`the page ${title}`, () => [...root.querySelectorAll<HTMLElement>('.sf-pages [role="option"]')].find((o) => o.querySelector(".sf-opt-title")?.textContent === title))).click(); },
    /** An item of a menu; menus and dialogs are drawn at the end of the document. */
    item: (want: string) => press(want, '[role="menuitem"]', () => document.body),
    inDialog: (want: string) => press(want, "button", () => document.querySelector('[role="dialog"]')),
    snippets: () => [...root.querySelectorAll<HTMLElement>(".sf-snip")],
    field: (i: number) => page.snippets()[i]?.querySelector("textarea"),
    type: async (i: number, value: string) => {
      const f = await until("a field", () => page.field(i));
      f.focus();
      f.value = value;
      f.dispatchEvent(new Event("input", { bubbles: true }));
    },
    close: () => { render(null, root); root.remove(); },
  };
  await press(tab, '[role="tab"]');
  // What the page loads later has to be loaded before the next person's copy of the app takes its place.
  await page.says(ready);
  return page;
}

describe.skipIf(!process.env.MINI_E2E_BINARY)("shared notebook pages with a real Portal", () => {
  let t: Awaited<ReturnType<typeof team>>;
  beforeAll(async () => { t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] }); }, 90_000);
  afterAll(async () => { vi.doUnmock("@mini/sdk"); if (portal.p && portal.p.exitCode === null) portal.p.kill("SIGKILL"); await t?.end(); }, 30_000);

  it("the room keeps everyone's words, says who is where, and is empty again afterwards", async () => {
    const [asha, ben, vic] = await Promise.all(["Asha", "Ben", "Vic"].map(async (n) => openTeamBook((await t.of(n).mini(APP)).collab)));
    if (!asha || !ben || !vic) throw new Error("not open");
    const everyone = (what: string, ok: (b: TeamBook) => boolean, ms = 30_000) => Promise.all([asha, ben, vic].map((b) => until(what, () => ok(b), ms)));

    // Shared, there for the others, and a viewer can only read it.
    const id = await asha.share({ title: "Plan", snippets: [text("one"), script("two\nthree\nfour")] });
    await everyone("the page", (b) => same(words(b, id), ["one", "two\nthree\nfour"]));
    const [first, second] = asha.page(id)?.snippets.map((s) => s.id) ?? [];
    if (!first || !second) throw new Error("no snippets");
    expect(ben.page(id)?.by).toBe("Asha");
    expect([ben.canWrite, vic.canWrite]).toEqual([true, false]);
    await expect(vic.share({ title: "Mine", snippets: [] })).rejects.toThrow("you can look at shared pages, but not change them");

    // Different snippets, and different lines of one.
    asha.write(id, first, "one, by Asha"); asha.write(id, second, "TWO\nthree\nfour"); ben.write(id, second, "two\nthree\nFOUR");
    await Promise.all([asha.flush(), ben.flush()]);
    await everyone("both changes", (b) => same(words(b, id), ["one, by Asha", "TWO\nthree\nFOUR"]));

    // The same words at once: both are kept, in one order, and one of the two is told.
    asha.write(id, first, "one from Asha"); ben.write(id, first, "one from Ben");
    await Promise.all([asha.flush(), ben.flush()]);
    await everyone("three snippets in one order", (b) => words(b, id)?.length === 3 && same(words(b, id), words(asha, id)));
    expect(words(asha, id)?.slice(0, 2).sort()).toEqual(["one from Asha", "one from Ben"]);
    expect([...asha.notes.values(), ...ben.notes.values()].filter((n) => n.includes("so both are kept"))).toHaveLength(1);

    // Two people move and add at once: one order for all, and nothing is lost.
    const was = asha.page(id)?.snippets.map((s) => s.id) ?? [];
    asha.move(id, second, -1); ben.move(id, first, 1);
    const added = ben.insert(id, "text", "added", 1);
    await everyone("one order with all four", (b) => { const now = b.page(id)?.snippets.map((s) => s.id) ?? []; return same(now, asha.page(id)?.snippets.map((s) => s.id)) && same([...now].sort(), [...was, added].sort()); });

    // Who is on the page, and where they write.
    ben.at(id, second);
    await until("Ben in the script", () => asha.writer(id, second)?.name === "Ben");
    ben.at(id);
    await until("Ben out of it", () => !asha.writer(id, second));

    // With the Portal away words wait and say so. Asha, away too, deletes the snippet Ben changes: whichever
    // of the two arrives first, his words stay.
    await stopPortal();
    ben.write(id, second, "from the train"); await ben.flush();
    await until("Ben's page to wait", () => ben.status === "offline" && ben.waiting(id), 60_000);
    asha.removePart(id, second);
    await startPortal();
    await until("Asha to have it", () => words(asha, id)?.includes("from the train"), 90_000);
    await everyone("Ben's words, once", (b) => words(b, id)?.filter((w) => w === "from the train").length === 1);
    await until("nothing to wait", () => ben.status === "live" && !ben.waiting(id), 30_000);

    // Removed, it is gone from the Portal too, and Ben, who had it open, still has what he saw.
    const raw = await (await t.of("Vic").mini(APP)).collab.room(PAGES_ROOM, { presenceMs: 0 });
    await until("the Portal's copy", () => JSON.stringify(raw.entries()).includes("from the train"));
    ben.at(id);
    await asha.removePage(id);
    await until("it to go", () => !ben.page(id) && !vic.page(id), 30_000);
    expect(ben.gone.get(id)).toMatchObject({ open: true, page: { title: "Plan" } });
    expect(ben.gone.get(id)?.page.snippets.map((s) => s.source)).toContain("from the train");
    await until("an empty room", () => raw.entries().length === 0 && Object.keys(raw.arrangement()).length === 0);
    raw.close();
    await Promise.all([asha, ben, vic].map((b) => b.close()));
  }, 300_000);

  it("Asha shares a copy, both write in it, Vic only reads, a script runs on a press, and Ben keeps a copy", async () => {
    const minis = [await t.of("Asha").mini(APP), await t.of("Ben").mini(APP), await t.of("Vic").mini(APP)] as const;
    const raw = await minis[1].collab.room<{ title?: string; kind?: SnippetKind; source?: string }>(PAGES_ROOM, { presenceMs: 0 });
    const asha = await openPage(minis[0]), ben = await openPage(minis[1]), vic = await openPage(minis[2]);
    await asha.press("New page");
    const title = await until("the title", () => asha.root.querySelector<HTMLInputElement>(".sf-toolbar input"));
    title.value = "Launch"; title.dispatchEvent(new Event("input", { bubbles: true }));
    await asha.type(0, "Ship on Friday");
    await asha.press("Add snippet"); await asha.item("Script");
    await until("the script", () => asha.snippets().length === 2);
    expect(asha.named()).toBeNull();
    await asha.type(1, "40 + 2");

    // The dialog says what goes. Nothing went before the press, on opening the notebook or while she wrote.
    await asha.press("More", "article .sf-toolbar button"); await asha.item("Share a copy…");
    const dialog = await until("the dialog", () => document.querySelector('[role="dialog"]')?.textContent);
    expect(dialog).toContain("The title “Launch” and 1 text and 1 script, as written");
    expect(raw.entries()).toEqual([]);
    await asha.inDialog("Share the copy");
    await asha.says("Shared by Asha. Everyone in Studio sees what you change here. Scripts run only when you press Run.");
    await until("the entries", () => raw.entries().length === 3);
    expect(raw.entries().map((e) => Object.keys(e.value).sort().join()).sort()).toEqual(["by,title,v", "kind,made,source,v", "kind,made,source,v"]);

    // Ben is seen where he writes; what he runs is his alone, and nothing ran by itself.
    // It is named to Mini as soon as it is the team's, so Ben can come by a link to it.
    const launch = await until("the page's name", () => asha.named());
    expect(launch).toEqual({ key: raw.entries().find((e) => e.value.title)?.id.slice(2), title: "Launch" });
    ben.link(launch.key); await ben.says("Shared by Asha.");
    expect(ben.named()).toEqual(launch);
    await ben.type(1, "40 + 3");
    await asha.says("Ben is writing here");
    await until("Ben's change on Asha's page", () => asha.field(1)?.value === "40 + 3");
    await ben.press("Run", ".sf-snip button");
    await ben.says("Done in");
    await until("its value", () => ben.root.querySelector(".mo-peek code")?.textContent === "43");
    expect(asha.root.querySelector(".sf-result")).toBeNull();
    await asha.type(1, "1 + 1");
    await ben.says("Changed since you ran it.");

    // Asha copies the script and deletes the first one; Undo brings it back, beside what Ben has written since.
    const more = (page: typeof asha, i: number) => page.press("More", "button", () => page.snippets()[i]);
    await more(asha, 1); await asha.item("Duplicate");
    await until("the copy on Ben's page", () => ben.snippets().length === 3);
    await more(asha, 1); await asha.item("Delete snippet");
    await until("two on Ben's page", () => ben.snippets().length === 2);
    await ben.type(1, "Ben's own words");
    await until("Ben's words", () => asha.field(1)?.value === "Ben's own words");
    await asha.press("Undo");
    await until("all three on Ben's page", () => same([1, 2].map((i) => ben.field(i)?.value), ["1 + 1", "Ben's own words"]));

    // Vic reads and runs it, and is offered nothing that changes it.
    await vic.row("Launch"); await vic.says("Your access to Studio is view only: you can read and run this page, but not change it.");
    await until("all three on Vic's page", () => vic.snippets().length === 3 && vic.field(1)?.value === "1 + 1");
    expect(["Add snippet", "New shared page", "Undo"].map((n) => vic.find(n))).toEqual([undefined, undefined, undefined]);
    expect(vic.snippets().map((s) => s.querySelector('[aria-label="More"]'))).toEqual([null, null, null]);
    expect(vic.field(1)?.readOnly).toBe(true);
    await vic.press("Run", ".sf-snip button"); await until("its value", () => vic.root.querySelector(".mo-peek code")?.textContent === "2");

    // Removed for everyone; Ben had it open and keeps a copy of his own.
    await asha.press("More", "article .sf-toolbar button"); await asha.item("Remove for everyone…"); await asha.inDialog("Remove for everyone");
    await ben.says("removed “Launch”");
    await until("no name for it", () => !asha.named() && !ben.named());
    await until("an empty room", () => raw.entries().length === 0);
    asha.link(launch.key); await asha.says("That page is no longer shared");
    await ben.press("Keep a copy");
    await until("Ben's copy", () => ben.root.querySelector('[role="listbox"][aria-label="Page list"]')?.textContent === "Launch");
    await ben.says("Nothing shared yet");
    expect(raw.entries()).toEqual([]);
    raw.close();
    for (const p of [asha, ben, vic]) p.close();
  }, 120_000);

  it("Asha pins a result, Ben and Vic read it without running anything, Ben compares it with his, and she takes it away", async () => {
    const minis = [await t.of("Asha").mini(APP), await t.of("Ben").mini(APP), await t.of("Vic").mini(APP)] as const;
    const book = await openTeamBook(minis[0].collab), raw = await minis[1].collab.room<{ by: string; mark: string }>(PINS_ROOM, { presenceMs: 0 });
    const id = await book.share({ title: "Cities", snippets: [script("[{ city: 'Paris', n: 3 }, { city: 'Rome', n: 5 }]")] });
    const everyone = [await openCities(minis[0]), await openCities(minis[1]), await openCities(minis[2])] as const;
    const [asha, ben, vic] = everyone;
    async function openCities(mini: Mini) { const page = await openPage(mini, "Notebook", "Cities"); await page.row("Cities"); await until("the script", () => page.field(0)); return page; }
    const pins = (page: typeof asha) => page.root.querySelector('[aria-label="Pinned results"]');
    const cells = (from: ParentNode | null | undefined) => [...(from?.querySelectorAll("td") ?? [])].map((c) => c.textContent).join();

    await asha.press("Run", ".sf-snip button"); await asha.press("Pin this result…");
    await until("the copy", () => cells(document.querySelector('[role="dialog"]')) === "Paris,3,Rome,5");
    expect(raw.entries()).toEqual([]);
    await asha.inDialog("Pin the result");
    await until("the pin for everyone", () => everyone.every((page) => cells(pins(page)) === "Paris,3,Rome,5"));
    const [entry] = raw.entries();
    expect(entry?.id).toBe(`r/${entry?.by}/${id}/${book.page(id)?.snippets[0]?.id}`);
    expect(entry?.value).toEqual({ v: 1, by: "Asha", mark: expect.any(String), spec: { kind: "table", columns: ["city", "n"], rows: [{ cells: ["Paris", "3"] }, { cells: ["Rome", "5"] }] } });
    expect(pins(vic)?.textContent).toContain("Pinned by Asha");
    for (const page of [ben, vic]) expect([page.root.querySelector(".sf-result"), page.find("Compare with mine"), page.find("Remove my pin")]).toEqual([null, undefined, undefined]);

    // Vic, who may only look, runs and compares; he is not offered to pin.
    await vic.press("Run", ".sf-snip button"); await vic.press("Compare with mine"); await vic.says("Both are the same.");
    expect(vic.find("Pin this result…")).toBeUndefined();

    // Ben changes the script: her pin says that it is for an older version, for her too, and his result differs.
    await ben.type(0, "[{ city: 'Oslo', n: 1 }]");
    await until("an older version everywhere", () => everyone.every((page) => pins(page)?.textContent?.includes("for an older version of this snippet")));
    await ben.press("Run", ".sf-snip button"); await ben.press("Compare with mine");
    await until("both", () => cells(pins(ben)) === "Paris,3,Rome,5,Oslo,1");
    await ben.press("Pin this result…"); await until("the copy", () => cells(document.querySelector('[role="dialog"]')) === "Oslo,1"); await ben.inDialog("Pin the result");
    await until("two pins for Vic", () => [...(pins(vic)?.querySelectorAll(".mini-disc-title") ?? [])].map((x) => x.textContent).join() === "Pinned by Ben,Pinned by Asha");

    await asha.press("Remove my pin");
    await until("his alone", () => everyone.every((page) => page.root.querySelectorAll(".sf-pin").length === 1) && raw.entries().length === 1);
    await ben.press("Remove my pin");
    await until("no pins", () => everyone.every((page) => !pins(page)) && raw.entries().length === 0);
    raw.close();
    for (const p of everyone) p.close();
    await book.removePage(id); await book.close();
  }, 120_000);

  it("Ben tells how a page ran for him, Asha and Vic read it and go to what failed, and it is for an older version once she mends it", async () => {
    const minis = [await t.of("Asha").mini(APP), await t.of("Ben").mini(APP), await t.of("Vic").mini(APP)] as const;
    const book = await openTeamBook(minis[0].collab), raw = await minis[0].collab.room<{ by: string; mark: string }>(PINS_ROOM, { presenceMs: 0 });
    const id = await book.share({ title: "Checks", snippets: [text("Before we ship"), script("1 + 1"), script("throw new Error('No /Users/ben/acme/cities.csv here')")] });
    const openChecks = async (mini: Mini) => { const page = await openPage(mini, "Notebook", "Checks"); await page.row("Checks"); await until("the scripts", () => page.field(1)); return page; };
    const everyone = [await openChecks(minis[0]), await openChecks(minis[1]), await openChecks(minis[2])] as const, [asha, ben, vic] = everyone;
    const line = (page: typeof asha) => page.root.querySelector(".sf-ran .mini-disc-title")?.textContent;

    await ben.press("Run page"); await ben.press("Share how it ran…");
    const goes = await until("what goes", () => document.querySelector('[role="dialog"] [aria-label="What everyone sees"]')?.textContent);
    expect(goes).toBe("Snippet 3 failed for Ben: No cities.csv here1 of 2 snippets failed");
    expect(raw.entries()).toEqual([]);
    await ben.inDialog("Share how it ran");
    await until("the line for everyone", () => same([asha, ben, vic].map(line), ["Ben", "you", "Ben"].map((who) => `Snippet 3 failed for ${who}: No cities.csv here`)));
    const [entry] = raw.entries();
    expect(entry?.id).toBe(runKey(String(entry?.by), id));
    expect(entry?.value).toEqual({ v: 1, by: "Ben", mark: expect.any(String), scripts: 2, stopped: 1, examples: 0, passed: 0, failed: [{ part: book.page(id)?.snippets[2]?.id, n: 3, error: "No cities.csv here" }] });

    // Nothing ran for the others; Vic, who may only look, runs it for himself and is not offered to tell.
    for (const page of [asha, vic]) expect(page.root.querySelector(".sf-result")).toBeNull();
    vic.root.querySelector<HTMLElement>(".sf-ran .mini-disc-head")?.click();
    await vic.press("Go to snippet 3");
    expect(document.activeElement).toBe(vic.snippets()[2]);
    await vic.press("Run page"); await vic.says("Script stopped");
    expect([vic.find("Share how it ran…"), vic.find("Remove how it ran for me")]).toEqual([undefined, undefined]);

    // Asha mends the script and tells that it runs for her: Ben's line is for an older version, and stays inside.
    await asha.type(2, "2 + 2");
    await until("an older version everywhere", () => everyone.every((page) => page.root.querySelector(".sf-ran .mini-disc-sub")?.textContent?.includes("for an older version")));
    await asha.press("Run page"); await asha.press("Share how it ran…"); await asha.inDialog("Share how it ran");
    await until("her line for everyone", () => same([asha, ben, vic].map(line), ["Ran for you", "Ran for Asha", "Ran for Asha"]));
    expect(vic.root.querySelectorAll(".sf-ran-people > li")).toHaveLength(2);

    for (const page of [ben, asha]) { page.root.querySelector<HTMLElement>(".sf-ran .mini-disc-head")?.click(); await page.press("Remove how it ran for me"); }
    await until("no line", () => everyone.every((page) => !line(page)) && raw.entries().length === 0);
    raw.close();
    for (const p of everyone) p.close();
    await book.removePage(id); await book.close();
  }, 120_000);

  it("Asha asks for a budget, Ben answers, each one's run uses it, a changed answer is told, and one given while away arrives", async () => {
    const minis = [await t.of("Asha").mini(APP), await t.of("Ben").mini(APP), await t.of("Vic").mini(APP)] as const;
    const asha = await openTeamBook(minis[0].collab), id = await asha.share({ title: "Costs", snippets: [script("budget * 2")] });
    const pages = [await openPage(minis[0], "Notebook", "Costs"), await openPage(minis[1], "Notebook", "Costs"), await openPage(minis[2], "Notebook", "Costs")] as const;
    const [a, b, v] = pages;
    for (const p of pages) { await p.row("Costs"); await p.says("Shared by Asha."); }
    const type = (el: HTMLInputElement, value: string) => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); };
    const field = (p: typeof a) => until("the answer's field", () => p.root.querySelector<HTMLInputElement>(".sf-ask input"), 30_000);
    const answer = async (p: typeof a, value: string) => { type(await field(p), value); await p.press("Save the answer"); };
    const value = (p: typeof a, want: string) => until(`the value ${want}`, () => p.root.querySelector(".mo-peek code")?.textContent === want, 30_000).catch((e) => { throw new Error(`${e.message}\n${p.root.textContent}`); });

    await a.press("Add snippet"); await a.item("Question for the team…");
    type(await until("the question", () => document.querySelector<HTMLInputElement>('[role="dialog"] input')), "Budget");
    await a.inDialog("Add the question");
    await b.says("Scripts read the answer as budget.", 30_000); await v.says("No answer yet", 30_000);
    expect(v.root.querySelector(".sf-ask input")).toBeNull();

    await answer(b, "1,200");
    await a.says("Last changed by Ben", 30_000); await v.says("1,200", 30_000);
    for (const p of pages) { await p.press("Run page"); await value(p, "2400"); }
    await answer(a, "1500");
    for (const p of [b, v]) { await p.says("was 1,200 when this ran, and it is 1,500 now.", 30_000); await value(p, "2400"); }
    await v.press("Run page"); await value(v, "3000");

    // Away, Ben's answer waits and says so. Back again, it is there for everyone.
    await until("everyone to have hers", async () => (await field(b)).value === "1500", 30_000);
    await stopPortal();
    await answer(b, "1700");
    await b.says("waiting for a connection", 60_000);
    await startPortal();
    await until("one answer for all", async () => (await field(a)).value === (await field(b)).value && !b.root.textContent?.includes("waiting for a connection") && v.root.textContent?.includes("1,700"), 90_000);

    await asha.removePage(id);
    await asha.close();
    for (const p of pages) p.close();
  }, 300_000);

  it("Asha changes a page while Ben and Vic are elsewhere: each is told on coming back, Ben puts her old words back, and Vic only reads", async () => {
    const minis = [await t.of("Asha").mini(APP), await t.of("Ben").mini(APP), await t.of("Vic").mini(APP)] as const;
    const book = await openTeamBook(minis[0].collab), raw = await minis[1].collab.room(PAGES_ROOM, { presenceMs: 0 });
    const id = await book.share({ title: "Budget", snippets: [text("Rent\nFood\nTravel"), script("throw new Error('ran')"), text("An old idea")] });
    const [first, , third] = book.page(id)?.snippets.map((s) => s.id) ?? [];
    if (!first || !third) throw new Error("no snippets");
    const openBudget = async (mini: Mini) => { const page = await openPage(mini, "Notebook", "Budget"); await page.row("Budget"); await until("the snippets", () => page.snippets().length > 1); return page; };
    const line = (page: Awaited<ReturnType<typeof openBudget>>) => page.root.querySelector(".sf-news-line p")?.textContent;
    const lines = (page: Awaited<ReturnType<typeof openBudget>>) => [...page.root.querySelectorAll(".sf-diff p")].map((p) => p.textContent);
    const kept = async (mini: Mini) => mini.kv.list("seen:");

    // Both read it with Asha there, and leave. What they saw is on their own device, and what an earlier test left there goes.
    for (const mini of [minis[1], minis[2]]) {
      const page = await openBudget(mini);
      book.at(id, first); book.at(id);
      await until("the page as it was seen, and Asha's name", async () => { const keys = await kept(mini); return keys.length === 1 && keys[0]?.endsWith(`:${id}`) && (await mini.kv.list("seen-names:")).length === 1; });
      expect(line(page)).toBeUndefined();
      page.close();
    }
    book.write(id, first, "Rent\nFood and drink\nTravel"); book.removePart(id, third); book.insert(id, "text", "A new idea", 9);
    await book.flush();
    await until("her changes at the Portal", () => JSON.stringify(raw.entries()).includes("Food and drink") && !JSON.stringify(raw.entries()).includes("An old idea"));

    const ben = await openBudget(minis[1]), vic = await openBudget(minis[2]);
    for (const page of [ben, vic]) {
      await until("the line", () => /^Asha changed 1 snippet and added 1 since .+\. 1 was removed\.$/.test(line(page) ?? ""));
      await page.press("Show changes");
      (await until("the mark", () => page.snippets()[0]?.querySelector<HTMLElement>(".sf-news-mark button"))).click();
      await until("both versions", () => same(lines(page), ["Rent", "\u2212Removed: Food", "+Added: Food and drink", "Travel"]));
      expect(page.root.querySelector(".sf-news-gone")?.textContent).toContain("An old idea");
    }
    expect(vic.find("Put this back")).toBeUndefined();

    // Asha changes it once more while Ben looks: the press is not offered over words he has not seen.
    book.write(id, first, "Rent\nFood, drink\nTravel"); await book.flush();
    await ben.says("Asha changed it again.");
    await ben.press("Show the newest"); await ben.press("Put this back", "button", () => ben.snippets()[0]);
    await until("the old words with Asha", () => words(book, id)?.[0] === "Rent\nFood\nTravel");
    expect(raw.get(`s/${id}/${first}`)?.by).toBe(raw.scope.self?.id);
    await ben.press("Undo");
    await until("hers again", () => words(book, id)?.[0] === "Rent\nFood, drink\nTravel");
    await ben.press("Put this back", "button", () => ben.root.querySelector(".sf-news-gone"));
    await until("the removed one with Asha", () => words(book, id)?.includes("An old idea"));

    // Nothing ran, and nothing of this is in the room.
    for (const page of [ben, vic]) expect(page.root.querySelector(".sf-result")).toBeNull();
    expect(JSON.stringify(raw.entries())).not.toMatch(/seen/);
    await vic.press("Mark as seen");
    await until("no line", () => !line(vic));

    // No longer shared, it leaves their devices too.
    await book.removePage(id);
    for (const mini of [minis[1], minis[2]]) await until("nothing kept", async () => (await kept(mini)).length === 0);
    raw.close();
    for (const p of [ben, vic]) p.close();
    await book.close();
  }, 120_000);

  it("Asha shares a view, Ben and Vic read it and add copies that run only once turned on, and a new version waits for Ben", async () => {
    const minis = [await t.of("Asha").mini(APP), await t.of("Ben").mini(APP), await t.of("Vic").mini(APP)] as const;
    const raw = await minis[1].collab.room<{ title: string; about: string; source: string }>(VIEWS_ROOM, { presenceMs: 0 });
    const asha = await openPage(minis[0], "Tools"), ben = await openPage(minis[1], "Tools"), vic = await openPage(minis[2], "Tools");
    const script = (page: typeof asha) => page.root.querySelector<HTMLTextAreaElement>(".sf-tool-edit .mo-editor-input");
    /** Types, and lets the page draw it, as it has long done when a person presses the next button. */
    const write = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 0)); };
    const views = (page: typeof asha) => page.root.querySelector('section[aria-label="Shared with Studio"]')?.textContent ?? "";
    const pick = async (page: typeof asha) => (await until("the shared view", () => page.root.querySelector<HTMLButtonElement>(".sf-shared-row"))).click();
    const V1 = 'defineView({ title: "Counted", when: (v) => Array.isArray(v), build: (v) => text("one " + v.length) });';

    // She writes one and shares it; nothing went before the press.
    asha.root.querySelector<HTMLButtonElement>('ul[aria-label="Templates"] button')?.click();
    const name = await until("the name", () => asha.root.querySelector<HTMLInputElement>(".sf-tool-edit input"));
    await write(name, "Counted"); await write(await until("the script", () => script(asha)), V1);
    await asha.press("Save");
    await asha.press("More", ".sf-tool-edit button"); await asha.item("Share with Studio…");
    const about = await until("the words about it", () => document.querySelector<HTMLInputElement>('[role="dialog"] input'));
    await write(about, "How many there are");
    expect(raw.entries()).toEqual([]);
    await asha.inDialog("Share the view");
    await until("the entry", () => raw.entries().length === 1);
    expect(raw.entries()[0]?.value).toEqual({ v: 1, title: "Counted", about: "How many there are", source: V1, by: "Asha" });
    const key = raw.entries()[0]?.id ?? "";
    expect(key.split("/")[1]).toBe(raw.entries()[0]?.by);

    // Ben reads it, by a link, adds it, and it is off; Vic, who may only look, can do the same and no more.
    ben.link(key); await ben.says("Shared by Asha. Read the script before you add it.");
    expect(ben.named()).toEqual({ key, title: "Counted" });
    await pick(vic); await vic.says("How many there are");
    for (const page of [ben, vic]) {
      expect(page.find("Stop sharing…")).toBeUndefined();
      await page.press("Add a copy");
      await until("a copy that is off", () => page.root.querySelector('[role="switch"]')?.getAttribute("aria-checked") === "false");
      await until("no name for it", () => !page.named());
    }
    await vic.press("More", ".sf-tool-edit button");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent?.trim())).not.toContain("Share with Studio…");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    ben.root.querySelector<HTMLButtonElement>('[role="switch"]')?.click();
    await until("Ben's copy on", () => ben.root.querySelector('[role="switch"]')?.getAttribute("aria-checked") === "true");

    // Her next version reaches the team on her press, and Ben's copy on his.
    await write(await until("the script", () => script(asha)), V1.replace("one", "two")); await asha.press("Save");
    await asha.press("Share the new version…"); await asha.inDialog("Share the new version");
    await ben.says("Asha shared a newer version of this view.");
    expect(script(ben)?.value).toBe(V1);
    await ben.press("See it"); await ben.says("Your copy is on, so the new script is used at once.");
    await ben.press("Update my copy");
    await until("the new script", () => script(ben)?.value === V1.replace("one", "two"));

    // She stops: it leaves the list, and the copies stay.
    await asha.press("More", ".sf-tool-edit button"); await asha.item("Stop sharing…"); await asha.inDialog("Stop sharing");
    await until("an empty room", () => raw.entries().length === 0);
    await until("empty lists", () => [ben, vic].every((page) => views(page).includes("Nothing shared yet")));
    expect([script(ben)?.value, script(vic)?.value]).toEqual([V1.replace("one", "two"), V1]);
    raw.close();
    for (const p of [asha, ben, vic]) p.close();
  }, 120_000);

  it("Asha and Ben use one view together, Vic looks on, what waited offline arrives, and she clears it", async () => {
    const minis = [await t.of("Asha").mini(APP), await t.of("Ben").mini(APP), await t.of("Vic").mini(APP)] as const;
    const source = TOGETHER_TEMPLATES.find((x) => x.id === "bring")?.source ?? "";
    // Asha shares it from another of her windows; sharing from the page itself is in the test before.
    const views = await openTeamViews(minis[0].collab);
    const key = await views.share("abcdef12", { title: "Picnic", about: "", source, together: true });
    const raw = await minis[2].collab.room<{ value: unknown }>(valueRoom(key), { presenceMs: 0 });
    const pages = { asha: await openPage(minis[0], "Tools", "Picnic"), ben: await openPage(minis[1], "Tools", "Picnic"), vic: await openPage(minis[2], "Tools", "Picnic") };
    const rows = (page: typeof pages.asha) => [...page.root.querySelectorAll<HTMLElement>(".sf-pick")].map((p) => [".sf-pick-label", ".sf-pick-detail"].map((c) => p.querySelector(c)?.textContent).join(": "));
    const shows = (who: keyof typeof pages, ...want: string[]) => until(`${who}: ${want}`, () => same(rows(pages[who]).sort(), [...want].sort()), 60_000).catch((e) => { throw new Error(`${e.message}\n${pages[who].root.textContent}`); });
    const pick = async (who: keyof typeof pages, label: string) => { (await until(label, () => [...pages[who].root.querySelectorAll<HTMLButtonElement>("button.sf-pick")].find((b) => b.querySelector(".sf-pick-label")?.textContent === label))).click(); };
    const add = async (who: keyof typeof pages, what: string) => {
      const f = await until("the field", () => pages[who].root.querySelector<HTMLInputElement>(".sf-pick-ask input"));
      f.value = what; f.dispatchEvent(new Event("input", { bubbles: true }));
      await until("a button to press", () => pages[who].find("Add"));
      f.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await until("the field to be empty", () => !f.value);
    };
    for (const page of Object.values(pages)) {
      page.link(key);
      await page.says("Add a copy and turn it on to use it with them.");
      expect(page.find("Open together")).toBeUndefined();
      await page.press("Add a copy");
      (await until("the switch", () => page.root.querySelector<HTMLButtonElement>('[role="switch"][aria-label^="Picnic"]'))).click();
      await page.press("Open together");
      await page.says("Nothing here yet.");
      expect(page.named()).toEqual({ key, title: "Picnic" });
    }
    expect(raw.entries()).toEqual([]);

    // Both add at once and both stay; each sees who took what, and Vic can press nothing.
    await Promise.all([add("asha", "Cake"), add("ben", "Plates")]);
    for (const who of ["asha", "ben", "vic"] as const) await shows(who, "Cake: Nobody yet", "Plates: Nobody yet");
    await pick("ben", "Cake");
    await shows("asha", "Cake: Ben brings it", "Plates: Nobody yet"); await shows("vic", "Cake: Ben brings it", "Plates: Nobody yet"); await shows("ben", "Cake: You bring it", "Plates: Nobody yet");
    expect(pages.vic.root.querySelectorAll("button.sf-pick, .sf-pick-ask")).toHaveLength(0);
    expect(pages.vic.root.textContent).toContain("You can see this, but not change it.");
    const look = await openTeamValue(minis[2].collab, key);
    await expect(look.change(new Map([["k/forged", 1]]))).rejects.toThrow("Your access is view only");
    look.close();

    // Without the Portal it waits, and says so; back again, it is there for everyone.
    await stopPortal();
    await pick("ben", "Plates");
    await pages.ben.says("You are offline. Your changes wait for a connection.", 60_000);
    await startPortal();
    for (const who of ["asha", "vic"] as const) await shows(who, "Cake: Ben brings it", "Plates: Ben brings it");
    await until("nothing to wait", () => !pages.ben.root.textContent?.includes("offline"), 60_000);

    // Only she may clear it. The view stays, and stopping leaves nothing behind either.
    expect(pages.ben.find("Clear what the team put in…")).toBeUndefined();
    await until("Asha to be back", () => !pages.asha.root.textContent?.includes("offline"), 60_000);
    await pages.asha.press("Clear what the team put in…"); await pages.asha.inDialog("Clear for everyone");
    await until("an empty room", () => raw.entries().length === 0, 30_000);
    await pages.ben.says("Nothing here yet.", 30_000);
    await add("ben", "Forks"); await shows("asha", "Forks: Nobody yet");
    await pages.asha.press("Stop sharing…"); await pages.asha.inDialog("Stop sharing");
    await pages.ben.says("That view is no longer shared", 30_000);
    await until("an empty room again", () => raw.entries().length === 0, 30_000);
    raw.close(); views.close();
    for (const p of Object.values(pages)) p.close();
  }, 300_000);
});
