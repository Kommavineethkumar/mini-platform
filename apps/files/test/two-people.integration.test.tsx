// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each: Asha asks for a file in Files, Ben answers with one
// from his own folder and then shares two at once, and Asha's and Vic's pages say so. Then Ben updates a file and says what changed,
// Asha brings the copy she saved up to date, and Ben brings the version before back. Last, words Asha sends from Notes become a file
// that Ben opens, finds in Mini's search, and whose words an agent of his can read. Skipped without MINI_E2E_BINARY
// (tools/e2e/two-people.ts says how to run it).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.files";
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

/** Files' own page, on this person's `mini`. Dialogs are drawn beside the page, so one page has one open at a time. */
async function openFiles(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/App"), import("preact")]);
  const root = document.body.appendChild(document.createElement("div"));
  render(h(App, {}), root);
  // The chunks a page opens later belong to this copy of the app too.
  await Promise.all([import("../src/shelf/ShelfSheet"), import("../src/shelf/ShareDialog"), import("../src/shelf/ShareMany"), import("../src/shelf/ChooseFile"), import("../src/shelf/UpdateDialog")]);
  const button = (text: string, scope: ParentNode = document.body) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => !b.disabled && (b.textContent?.trim() === text || b.getAttribute("aria-label") === text));
  const press = async (text: string, scope?: ParentNode) => { (await until(`the button ${text}`, () => button(text, scope))).click(); };
  const type = async (sel: string, value: string) => { const field = await until(sel, () => document.querySelector<HTMLInputElement>(sel)); field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  return {
    root, button, press, type,
    row: (name: string) => until(`the file ${name}`, () => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name)),
    openShelf: async () => { await press("More", root); (await until("Shared files", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.includes("Shared files")))).click(); await until("the sheet", () => document.querySelector(".shelf-split, .mini-empty-panel")); },
    pane: () => document.querySelector(".shelf-pane")?.textContent ?? "",
    needed: () => document.querySelector(".shelf-needed")?.textContent ?? "",
    files: () => [...document.querySelectorAll(".shelf-row strong")].map((s) => s.textContent),
    close: async () => { render(null, root); root.remove(); await until("no dialog left", () => !document.querySelector(".mini-sheet, .mini-dialog")); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a request, the file that answers it, and two files shared at once", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  const folder = mkdtempSync(join(tmpdir(), "mini-ben-files-"));
  try {
    for (const [name, words] of Object.entries({ "budget.csv": "Item,Cost\nPaper,40\n", "one.txt": "one", "two.txt": "two" })) writeFileSync(join(folder, name), words);
    await t.of("Ben").call("PUT", "/team/workspace-folder", { context: t.of("Ben").context, folder });
    const settings = { labsShelf: true, labsPick: true };
    const [ma, mb, mv] = await Promise.all(["Asha", "Ben", "Vic"].map((who) => t.of(who).mini(APP, settings))) as [Mini, Mini, Mini];
    const room = await mv.collab.room("shelf-asks", { presenceMs: 0 }), list = await mv.collab.room("shelf", { presenceMs: 0 });

    // Asha has no folder here: she can ask all the same.
    let asha = await openFiles(ma);
    await until("no folder", () => asha.root.querySelector("[data-no-folder]"));
    const openWithout = async () => { (await until("Shared files", () => [...asha.root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Shared files")))).click(); };
    await openWithout();
    await asha.press("Ask for a file…");
    await asha.type(".mini-dialog input:not([type=date])", "The March budget");
    expect(room.entries()).toEqual([]);
    await asha.press("Ask");
    await until("Asha's request, sent", () => asha.needed().includes("You asked · just now"));
    await until("the request with Vic", () => room.entries().length === 1);
    expect(room.entries()[0]).toMatchObject({ by: t.of("Asha").id, value: { kind: "ask", what: "The March budget", by: { id: t.of("Asha").id, name: "Asha" } } });
    await asha.close();

    const ben = await openFiles(mb);
    await ben.row("budget.csv");
    await until("the menu knows", async () => { await ben.press("More", ben.root); const sub = document.querySelector('[role="menu"]')?.textContent?.includes("1 needed"); await ben.press("More", ben.root); return sub; });
    await ben.openShelf();
    await until("Asha's request", () => ben.needed().includes("Asha asked"));
    await ben.press("Share a file for this: The March budget");
    (await until("the file to choose", () => [...document.querySelectorAll<HTMLElement>(".shelf-choice")].find((r) => r.textContent?.startsWith("budget.csv")))).click();
    await until("the dialog", () => document.querySelector<HTMLInputElement>(".mini-dialog input")?.value === "For Asha: The March budget");
    expect(list.entries()).toEqual([]);
    await ben.press("Share file");
    await until("the file on the list", () => ben.needed().includes("You shared budget.csv for Asha"));
    await until("the answer with Vic", () => room.entries().length === 2 && list.entries().length === 1);
    expect(JSON.stringify([room.entries(), list.entries()])).not.toContain(folder);

    // Two at once.
    await ben.press("Close");
    for (const name of ["one.txt", "two.txt"]) (await ben.row(name)).dispatchEvent(new MouseEvent("click", { ctrlKey: true, metaKey: true, bubbles: true, cancelable: true }));
    await ben.press("Share with Studio…");
    await ben.press("Share 2 files");
    await until("three files with Vic", () => list.entries().length === 3);
    await until("the dialog gone", () => !document.querySelector(".mini-dialog"));
    await ben.close();

    asha = await openFiles(ma);
    await openWithout();
    await asha.press("Ben shared budget.csv for you");
    await until("the file itself", () => document.querySelector(".shelf-pane table")?.textContent?.includes("Paper"));
    expect(asha.files().sort()).toEqual(["budget.csv", "one.txt", "two.txt"]);
    await asha.press("Done: The March budget");
    await until("closed for everyone", () => !room.entries().some((e) => (e.value as { kind: string }).kind === "ask"));
    await asha.close();

    const vic = await openFiles(mv);
    (await until("Shared files", () => [...vic.root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Shared files")))).click();
    await until("the files with Vic", () => vic.files().length === 3);
    expect(vic.button("Ask for a file…")).toBeUndefined();
    await vic.close();
    room.close(); list.close();
  } finally { vi.doUnmock("@mini/sdk"); rmSync(folder, { recursive: true, force: true }); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("an update with what changed, a saved copy brought up to date, and the version before back again", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  const [hers, his] = ["asha", "ben"].map((who) => mkdtempSync(join(tmpdir(), `mini-${who}-files-`))) as [string, string];
  const V1 = "Kickoff on Monday\nReview on Friday\n", V2 = "Kickoff on Tuesday\nReview on Friday\n";
  try {
    writeFileSync(join(his, "dates.txt"), V1);
    for (const [who, folder] of [["Asha", hers], ["Ben", his]] as const) await t.of(who).call("PUT", "/team/workspace-folder", { context: t.of(who).context, folder });
    const [ma, mb, mv] = await Promise.all(["Asha", "Ben", "Vic"].map((who) => t.of(who).mini(APP, { labsShelf: true }))) as [Mini, Mini, Mini];
    const list = await mv.collab.room("shelf", { presenceMs: 0 }), versions = await mv.collab.room("shelf-versions", { presenceMs: 0 });

    let ben = await openFiles(mb);
    (await ben.row("dates.txt")).click();
    await until("the file open", () => ben.root.textContent?.includes("Kickoff on Monday"));
    await until("the dialog", async () => {
      if (document.querySelector(".mini-dialog")) return true;
      for (const more of [...ben.root.querySelectorAll<HTMLButtonElement>("button[aria-haspopup=menu]")]) {
        more.click();
        const share = await until("a row", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.startsWith("Share with")), 400).catch(() => undefined);
        if (share) { share.click(); return until("it", () => document.querySelector(".mini-dialog")); }
        more.click();
      }
      return false;
    });
    await ben.press("Share file");
    await until("the file with Vic", () => list.entries().length === 1);
    await ben.close();
    const file = async (page: Awaited<ReturnType<typeof openFiles>>) => { await page.openShelf(); (await until("the row", () => document.querySelector<HTMLElement>(".shelf-row"))).click(); };

    let asha = await openFiles(ma);
    await file(asha);
    await asha.press("Save a copy");
    await until("her copy", () => asha.pane().includes("Saved as dates.txt"));
    await asha.close();

    writeFileSync(join(his, "dates.txt"), V2);
    ben = await openFiles(mb);
    await file(ben);
    await ben.press("Update shared copy…");
    await until("what differs", () => document.querySelector(".mini-dialog ins")?.textContent === "Tuesday");
    expect(versions.entries()).toEqual([]);
    await ben.type(".mini-dialog input", "New kickoff day");
    await ben.press("Update shared copy");
    await until("version 2 with Ben", () => ben.pane().includes("Version 2: New kickoff day"));
    await until("both with Vic", () => versions.entries().length === 1 && (list.entries()[0]?.value as { version: number } | undefined)?.version === 2);
    // Where the file is on his computer is in neither.
    expect(JSON.stringify([list.entries(), versions.entries()])).not.toContain(his);
    await ben.close();

    asha = await openFiles(ma);
    await file(asha);
    await until("the line", () => asha.pane().includes("Version 2: New kickoff day"));
    await asha.press("See what changed");
    await until("her copy against his", () => /Your copy.*Version 2/.test(document.querySelector(".cmp-cards")?.textContent ?? "") && document.querySelector(".cmp-text ins")?.textContent === "Tuesday");
    await asha.press("Update my copy");
    await until("her copy, new", () => asha.pane().includes("Your copy dates.txt is now version 2."));
    expect(readFileSync(join(hers, "dates.txt"), "utf8")).toBe(V2);
    await asha.press("Undo");
    await until("her copy, as before", () => asha.pane().includes("Your copy is as it was before."));
    expect(readFileSync(join(hers, "dates.txt"), "utf8")).toBe(V1);
    // Her own words are never written over.
    writeFileSync(join(hers, "dates.txt"), `${V1}Bring cake\n`);
    await asha.press("Update my copy");
    await asha.press("Keep both");
    await until("both of them", () => asha.pane().includes("saved beside your copy as dates 2.txt"));
    expect([readFileSync(join(hers, "dates.txt"), "utf8"), readFileSync(join(hers, "dates 2.txt"), "utf8")]).toEqual([`${V1}Bring cake\n`, V2]);
    await asha.close();

    ben = await openFiles(mb);
    await file(ben);
    await ben.press("Look at version 1");
    await until("version 1", () => document.querySelector(".shelf-inside")?.textContent?.includes("Monday"));
    await ben.press("Bring it back…");
    await ben.press("Bring it back");
    await until("it is back", () => ben.pane().includes("Version 1 is back, as version 3."));
    expect(readFileSync(join(his, "dates.txt"), "utf8")).toBe(V2);
    await until("version 3 with Vic", () => (list.entries()[0]?.value as { version: number } | undefined)?.version === 3);
    // Two versions stay: the first one's bytes went, once version 3 was there.
    const [now, before, ...more] = await until("two versions", () => { const all = (versions.entries()[0]?.value as { versions: { copy: string; pieces: number }[] } | undefined)?.versions; return all?.length === 2 ? all : undefined; });
    expect(more).toEqual([]);
    for (const v of [now, before]) { const copy = await mv.collab.room(`shelf-copy-${v?.copy}`, { presenceMs: 0 }); await until("its bytes", () => copy.entries().length === v?.pieces); copy.close(); }
    await ben.close();

    const vic = await openFiles(mv);
    (await until("Shared files", () => [...vic.root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Shared files")))).click();
    (await until("the row", () => document.querySelector<HTMLElement>(".shelf-row"))).click();
    await until("the line for Vic", () => vic.pane().includes("Version 3: Brought back version 1"));
    await vic.press("Look at version 2");
    await until("version 2", () => document.querySelector(".shelf-inside")?.textContent?.includes("Tuesday"));
    expect(vic.button("Bring it back…")).toBeUndefined();
    await vic.close();
    list.close(); versions.close();
  } finally { vi.doUnmock("@mini/sdk"); for (const folder of [hers, his]) rmSync(folder, { recursive: true, force: true }); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("words from another app become a file on the shelf, and are found in Mini's search and by an agent", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  const hers = mkdtempSync(join(tmpdir(), "mini-asha-files-"));
  const PLAN = "# Launch\n\n- [ ] Call the printer\n- [ ] Book the hall\n";
  /** This person's `mini`, with the two things only a window has: words sent to a view, and an agent's question to it. */
  const windowed = async (who: string) => {
    const m = await t.of(who).mini(APP, { labsShelf: true }), hears = new Set<(intent: unknown) => void>(), answers = new Map<string, (input: unknown, ctx: unknown) => Promise<unknown>>();
    const own = { on: (event: string, cb: (v: never) => void) => { if (event !== "intent") return m.on(event, cb as never); hears.add(cb as never); return () => { hears.delete(cb as never); }; },
      handle: (id: string, fn: never) => { answers.set(id, fn); return m.handle(id, fn); } };
    const mini = new Proxy(m, { get: (of, key) => Reflect.get(key in own ? own : of, key) as unknown });
    return { mini, send: (data: unknown) => { for (const cb of [...hears]) cb({ intent: "share.text", from: "dev.mini.notes", data }); }, ask: (id: string, input: unknown = {}) => answers.get(id)?.(input, { context: m.context, actor: { kind: "agent" } }) };
  };
  try {
    await t.of("Asha").call("PUT", "/team/workspace-folder", { context: t.of("Asha").context, folder: hers });
    const [wa, wb, wv] = await Promise.all(["Asha", "Ben", "Vic"].map(windowed)) as [Awaited<ReturnType<typeof windowed>>, Awaited<ReturnType<typeof windowed>>, Awaited<ReturnType<typeof windowed>>];
    const list = await wv.mini.collab.room("shelf", { presenceMs: 0 });

    const asha = await openFiles(wa.mini);
    await until("her folder", () => asha.root.querySelector('[role="listbox"], .mini-empty-panel'));
    wa.send({ title: "Launch: plan", text: PLAN, back: { view: "main", params: { noteId: "note-1" } } });
    await until("the dialog", () => document.querySelector<HTMLInputElement>(".mini-dialog input")?.value === "Launch- plan.md");
    expect(document.querySelector(".shelf-lines")?.textContent).toBe(PLAN.trim());
    // Without a connection nothing goes, and the words stay.
    // The room hears of a lost connection from the first call that fails, so the button may still be there: pressing it shares nothing.
    await t.of("Asha").offline();
    if (asha.button("Share file")) await asha.press("Share file");
    await until("offline", () => /offline/i.test(document.querySelector(".mini-dialog")?.textContent ?? "") && !document.querySelector(".mini-dialog")?.textContent?.includes("Sharing…"));
    expect(document.querySelector(".shelf-lines")?.textContent).toBe(PLAN.trim());
    expect(list.entries()).toEqual([]);
    await t.of("Asha").online();
    await asha.type(".mini-dialog input", "Launch plan");
    expect(list.entries()).toEqual([]);
    await asha.press("Share file");
    await until("the file, open", () => asha.pane().includes("Launch plan.md") && asha.pane().includes("You sent this from Notes."));
    await until("the file with Vic", () => list.entries().length === 1);
    expect(list.entries()[0]).toMatchObject({ by: t.of("Asha").id, value: { name: "Launch plan.md", version: 1 } });
    expect(JSON.stringify(list.entries())).not.toMatch(/Notes|note-1|printer/);
    await asha.close();

    const ben = await openFiles(wb.mini);
    (await until("Shared files", () => [...ben.root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Shared files")))).click();
    (await until("the row", () => document.querySelector<HTMLElement>(".shelf-row"))).click();
    await until("the words", () => ben.pane().includes("Call the printer"));
    expect(ben.pane()).not.toContain("Notes");
    const read = await wb.ask("files.shared.list.v1") as { files: { id: string; name: string; sharedBy: string }[]; untrusted: unknown };
    expect(read).toMatchObject({ files: [{ name: "Launch plan.md", kind: "Markdown", sharedBy: "Asha" }], untrusted: { source: "teammates" } });
    expect(await wb.ask("files.shared.read.v1", { id: read.files[0]?.id })).toMatchObject({ found: true, text: PLAN });

    // Mini's search reads what Ben's own Mini kept of the list. With the switch off it finds nothing there.
    const search = async () => { try { return JSON.stringify(await t.of("Ben").action("files.launcher.search.v1", { query: "launch" })); } catch { return "nothing"; } };
    expect(await search()).not.toContain("Shared by Asha");
    await t.of("Ben").call("PUT", `/apps/${APP}/settings`, { labsShelf: true });
    await until("the file in the search", async () => { const found = await search(); return found.includes("Shared by Asha") && found.includes(read.files[0]?.id ?? "-"); });
    await ben.close();

    // Vic may only look: told so, and nothing goes.
    const vic = await openFiles(wv.mini);
    await until("no folder", () => vic.root.querySelector("[data-no-folder]"));
    wv.send({ title: "Mine", text: "from Vic" });
    await until("why not", () => document.querySelector(".mini-dialog")?.textContent?.includes("but not add one. Nothing was shared."));
    expect(vic.button("Share file")).toBeUndefined();
    await vic.press("Close");
    expect(list.entries()).toHaveLength(1);
    await vic.close();
    list.close();
  } finally { vi.doUnmock("@mini/sdk"); rmSync(hers, { recursive: true, force: true }); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a file shared into a group, a rename from two sides, and who has opened it", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  const his = mkdtempSync(join(tmpdir(), "mini-ben-files-"));
  try {
    for (const name of ["logo.txt", "facts.txt"]) writeFileSync(join(his, name), name);
    await t.of("Ben").call("PUT", "/team/workspace-folder", { context: t.of("Ben").context, folder: his });
    const [ma, mb, mv] = await Promise.all(["Asha", "Ben", "Vic"].map((who) => t.of(who).mini(APP, { labsShelf: true, labsPick: true }))) as [Mini, Mini, Mini];
    const list = await mv.collab.room("shelf", { presenceMs: 0 }), groups = await mv.collab.room("shelf-groups", { presenceMs: 0 });
    const names = () => groups.entries().flatMap((e) => { const v = e.value as { kind: string; name?: string }; return v.kind === "group" ? [v.name] : []; });
    const heads = () => [...document.querySelectorAll(".shelf-fold > strong")].map((s) => s.textContent);
    const row = async (page: Awaited<ReturnType<typeof openFiles>>, more: string, text: string) => { await page.press(more); (await until(text, () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.startsWith(text)))).click(); };
    const withoutFolder = async (page: Awaited<ReturnType<typeof openFiles>>) => { (await until("Shared files", () => [...page.root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Shared files")))).click(); };
    const open = async (name: string) => { (await until(name, () => [...document.querySelectorAll<HTMLElement>(".shelf-row")].find((r) => r.querySelector("strong")?.textContent === name))).click(); };

    // Two files go into a group that did not exist.
    let ben = await openFiles(mb);
    for (const name of ["logo.txt", "facts.txt"]) (await ben.row(name)).dispatchEvent(new MouseEvent("click", { ctrlKey: true, metaKey: true, bubbles: true, cancelable: true }));
    await ben.press("Share with Studio…");
    const select = await until("the groups", () => document.querySelector<HTMLSelectElement>(".mini-dialog select"));
    select.value = "new"; select.dispatchEvent(new Event("change", { bubbles: true }));
    await ben.type('.mini-dialog input[placeholder="Press kit"]', "Press kit");
    await ben.press("Share 2 files");
    await until("one group with both, with Vic", () => list.entries().length === 2 && groups.entries().length === 3);
    expect(names()).toEqual(["Press kit"]);
    await until("the dialog gone", () => !document.querySelector(".mini-dialog"));
    await ben.close();

    // Asha is told before she opens one, and is noted after two seconds. Vic may only look, and is not.
    const file = list.entries().find((e) => (e.value as { name: string }).name === "logo.txt"), opened = await mv.collab.room(`shelf-opened-${file?.id}`, { presenceMs: 0 });
    const vic = await openFiles(mv);
    await withoutFolder(vic);
    await until("the group with Vic", () => heads().join() === "Press kit");
    await open("logo.txt");
    await until("its words", () => document.querySelector(".shelf-inside")?.textContent?.includes("logo.txt"));
    await new Promise((done) => setTimeout(done, 2300));
    expect(document.querySelector(".shelf")?.textContent).not.toContain("Teammates see which");
    await vic.close();
    const asha = await openFiles(ma);
    await withoutFolder(asha);
    await until("what she is told", () => document.querySelector(".shelf")?.textContent?.includes("Teammates see which shared files you open."));
    await open("logo.txt");
    expect(opened.entries()).toEqual([]);
    await until("her opening", () => opened.entries().length === 1);
    expect(opened.entries()[0]).toMatchObject({ id: t.of("Asha").id, by: t.of("Asha").id, value: { version: 1, by: { name: "Asha" } } });

    // She renames the group while Ben's Mini writes another name: one of the two stays, for everybody.
    await row(asha, "More for the group Press kit", "Rename group…");
    await asha.type(".mini-dialog input", "Media");
    const other = await mb.collab.room("shelf-groups", { presenceMs: 0 }), group = await until("the group", () => other.entries().find((e) => (e.value as { kind: string }).kind === "group"));
    await Promise.all([other.update(group.id, { ...(group.value as object), name: "Presse" }).catch(() => {}), asha.press("Rename")]);
    await until("her dialog gone", () => !document.querySelector(".mini-dialog"));
    await until("the same name on all sides", () => { const his = (other.get(group.id)?.value as { name: string } | undefined)?.name; return his !== "Press kit" && heads().join() === his && names().join() === his; });
    expect(["Media", "Presse"]).toContain(names()[0]);
    await asha.close();
    other.close();

    ben = await openFiles(mb);
    await ben.openShelf();
    await open("logo.txt");
    await until("who opened it", () => ben.pane().includes("Opened by Asha"));
    await ben.press("Opened by Asha");
    await until("when", () => /Asha, .*\d/.test(document.querySelector(".shelf-opened-list")?.textContent ?? ""));
    await open("facts.txt");
    await until("nobody", () => ben.pane().includes("Nobody has opened it yet"));
    await open("logo.txt");
    writeFileSync(join(his, "logo.txt"), "a new logo");
    window.dispatchEvent(new Event("focus"));
    await ben.press("Update shared copy…");
    await ben.press("Update shared copy");
    await until("a new start", () => ben.pane().includes("Nobody has opened this version yet. Opened before the last update by Asha"));
    await until("the update through", () => ben.pane().includes("Updated. Teammates see the new version now."));
    // What is said about a file goes with it.
    await row(ben, "More for logo.txt", "Stop sharing…");
    await ben.press("Stop sharing");
    await until("all of it gone", () => list.entries().length === 1 && opened.entries().length === 0 && groups.entries().length === 2);
    await ben.close();
    for (const room of [list, groups, opened]) room.close();
  } finally { vi.doUnmock("@mini/sdk"); rmSync(his, { recursive: true, force: true }); await t.end(); }
}, 90_000);
