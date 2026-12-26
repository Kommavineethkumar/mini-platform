// @vitest-environment happy-dom
// Suggest a change, with nothing pretended: a real Portal, a real Mini for each person, and the Editor's own page as Asha, as Ben
// and as Vic, who may only view, each with their own copy of one file. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import type { Mini, SharedItem } from "@mini/sdk";
import { parseItemLink } from "@mini/types/itemLink";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.editor", FILE = "plan.ts";
const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/**
 * The Editor's page on this person's `mini`, with FILE and the comments open. Every page has its own copy of the app, and what a
 * page loads later would come from the newest one: so all of it is on screen before the next page is made.
 */
async function openEditor(mini: Mini, text: string) {
  await mini.fs.write(FILE, text);
  // What Mini's window hears and sends for a shared item: the test plays that part.
  let named: SharedItem | null = null;
  const openers = new Set<(key: string) => unknown>(), { show, onOpen } = mini.shared;
  mini.shared.show = (item) => { named = item; show(item); };
  mini.shared.onOpen = (fn) => { openers.add(fn); const off = onOpen(fn); return () => { openers.delete(fn); off(); }; };
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/App"), import("preact")]);
  const root = document.createElement("div");
  document.body.append(root);
  // happy-dom reports a selection change in the middle of a CodeMirror update, which a focused editor refuses.
  root.addEventListener("focusin", (e) => { const el = e.target as HTMLElement; if (el.closest(".cm-content")) el.blur(); });
  render(h(App, {}), root);
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (words(b) === label || b.getAttribute("aria-label") === label) && !b.disabled);
  const view = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); return el && EditorView.findFromDOM(el); };
  const page = {
    root, view, button,
    named: () => named,
    front: () => root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title") ?? null,
    /** A teammate's link to an item, as Mini passes it on. */
    link: async (key: string) => { for (const fn of openers) await fn(key); },
    body: () => view()?.state.doc.toString() ?? "",
    press: async (label: string) => { (await until(`the button ${label}`, () => button(label))).click(); },
    type: (sel: string, value: string) => { const el = root.querySelector<HTMLTextAreaElement>(sel); if (!el) throw new Error(`No ${sel}`); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); },
    panel: () => words(root.querySelector(".ed-comments")),
    rows: () => [...root.querySelectorAll(".ed-cm-suggested .dr")].map((r) => `${r.querySelector(".sg")?.getAttribute("aria-label") ?? "Same"}: ${r.querySelector(".tx")?.textContent ?? ""}`),
    key: (init: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })),
    close: () => { render(null, root); root.remove(); },
  };
  (await until("the file in the list", () => root.querySelector<HTMLElement>(`.trow[title="${FILE}"]`))).click();
  await until("its text", () => page.body() === text);
  await page.press("More");
  (await until("Comments in More", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => words(r).startsWith("Comments")))).click();
  await until("the comments", () => /No comments in this file|line \d/i.test(page.panel()));
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha suggests a change, Ben applies it in his copy, and Vic can only read", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  const pages: { close(): void }[] = [], folders = realpathSync(mkdtempSync(join(tmpdir(), "mini-editor-two-")));
  try {
    // Each person has a folder of their own for the workspace, as each has on their computer.
    for (const p of t.people) await p.call("PUT", "/team/workspace-folder", { context: p.context, folder: mkdtempSync(join(folders, `${p.name}-`)) });
    const mine = "const a = 1;\nif (a) {\n  go(a);\n}\nend();\n", his = `// Ben's own line\n${mine}`;
    const open = async (who: string, text: string) => { const p = await openEditor(await t.of(who).mini(APP, { labsComments: true }), text); pages.push(p); return p; };
    // Only Asha's page hears the keys, so hers is alone when they are pressed.
    const asha = await open("Asha", mine);
    asha.view()?.dispatch({ selection: { anchor: mine.indexOf("  go") } });
    await asha.press("Comment on this line");
    await asha.press("Suggest a change");
    await until("the code box", () => asha.root.querySelector(".ed-cm-suggest textarea"));
    asha.type(".ed-cm-suggest textarea", "  // twice\n  go(a * 2);");
    await until("what will be sent", () => asha.panel().includes("the lines you suggest"));
    await asha.press("Post comment");
    await until("her own suggestion", () => asha.rows().length === 3);
    expect(asha.panel()).not.toContain("Not sent yet");

    // Ben's copy has a line more, and Vic's says something else there.
    const ben = await open("Ben", his), vic = await open("Vic", mine.replace("go(a)", "stop(a)"));
    const read = async (p: typeof ben) => { (await until("the comment", () => p.root.querySelector<HTMLElement>(".ed-cm-head"))).click(); await until("the change", () => p.rows().length === 3); };
    await read(ben); await read(vic);
    expect(ben.rows()).toEqual(["Removed:   go(a);", "Added:   // twice", "Added:   go(a * 2);"]);
    expect(vic.button("Apply")).toBeUndefined();
    expect(vic.button("Copy")).toBeDefined();

    await ben.press("Apply");
    const after = his.replace("  go(a);", "  // twice\n  go(a * 2);");
    expect(ben.body()).toBe(after);
    await until("Asha to read it", () => asha.panel().includes("Applied by Ben"));
    await until("Vic to read it", () => vic.panel().includes("Applied by Ben"));
    expect(ben.panel()).toContain("Applied by you");
    expect(ben.panel()).not.toContain("Not sent yet");
    // Nothing was saved for him, and nobody else's copy moved.
    expect(asha.body()).toBe(mine);
    expect(await t.of("Ben").mini(APP).then((m) => m.fs.read(FILE))).toBe(his);

    // Asha has a copy of her own, and applies it there too: neither writes over the other.
    await asha.press("Apply");
    await until("both of them", () => vic.panel().includes("Applied by Ben and Asha") || vic.panel().includes("Applied by Asha and Ben"));
    // Ben undoes it in the text: he is taken off the list, and may apply it again.
    const v = ben.view();
    if (!v) throw new Error("Ben's text is gone");
    undo(v);
    expect(ben.body()).toBe(his);
    await until("only Asha", () => /Applied by Asha(?! and)/.test(vic.panel()));
    await until("Apply again", () => ben.button("Apply"));

    await asha.press("Resolve");
    await until("resolved for Ben", () => ben.panel().includes("Nothing open in this file") || ben.panel().includes("Resolved by Asha"));
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); await t.end(); rmSync(folders, { recursive: true, force: true }); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha's file with comments has a name that opens it in Ben's own copy, and what is new leads him from file to file", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] });
  const pages: { close(): void }[] = [], folders = realpathSync(mkdtempSync(join(tmpdir(), "mini-editor-two-")));
  try {
    for (const p of t.people) await p.call("PUT", "/team/workspace-folder", { context: p.context, folder: mkdtempSync(join(folders, `${p.name}-`)) });
    const mini = async (who: string) => t.of(who).mini(APP, { labsComments: true }), hers = await mini("Asha"), his = await mini("Ben");
    const notes = "one\ntwo\nthree\n";
    await hers.fs.write("notes.txt", notes); await his.fs.write("notes.txt", `zero\n${notes}`);
    await hers.fs.write("src/cart.js", "total();\n", { createDirs: true });
    const asha = await openEditor(hers, "const a = 1;\n"); pages.push(asha);
    const ben = await openEditor(his, "const a = 1;\n"); pages.push(ben);
    const comment = async (path: string, line: string, words: string) => {
      await asha.link(path);
      await until(path, () => asha.front() === path && asha.body().includes(line));
      asha.view()?.dispatch({ selection: { anchor: asha.body().indexOf(line) } });
      // Nothing is said of the file before she posts.
      expect(asha.named()).toBeNull();
      await asha.press("Comment on this line");
      await until("the box", () => asha.root.querySelector(".ed-cm-new textarea"));
      asha.type(".ed-cm-new textarea", words);
      await asha.press("Post comment");
      await until("the file's name", () => asha.named()?.key === path);
    };
    await comment("notes.txt", "two", "Is this two?");
    await comment("src/cart.js", "total", "Tax is missing");
    expect(asha.named()).toEqual({ key: "src/cart.js", title: "cart.js" });

    // Ben sees what is new elsewhere, and goes there: his copy has a line more.
    await until("what is new", () => ben.panel().includes("In other files2 new"));
    expect(ben.named()).toBeNull();
    await ben.press("Next new comment");
    await until("notes.txt", () => ben.front() === "notes.txt" && ben.panel().includes("Is this two?"));
    await until("its name", () => ben.named()?.key === "notes.txt");
    expect(ben.panel()).toContain("Line 3");
    // The other file is only in hers.
    await ben.press("Next new comment");
    await until("cart.js to read", () => ben.panel().includes("cart.js is not in your copy of this folder. These are its comments.") && ben.panel().includes("Tax is missing"));
    expect(ben.front()).toBe("notes.txt");

    // The names Asha's Editor gave open the same things from a link.
    await ben.link("plan.ts"); await until("plan.ts", () => ben.front() === "plan.ts");
    expect(ben.named()).toBeNull();
    await ben.link("notes.txt"); await until("notes.txt again", () => ben.front() === "notes.txt" && ben.named()?.key === "notes.txt");
    await ben.link("src/cart.js"); await until("cart.js again", () => ben.panel().includes("cart.js is not in your copy"));
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); await t.end(); rmSync(folders, { recursive: true, force: true }); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha names Ben in a comment, he finds it, and it becomes one task on the real Board", async () => {
  const BOARD = "dev.mini.teamboard", t = await team({ people: ["Asha", "Ben"], apps: [APP, BOARD] });
  const pages: { close(): void }[] = [], folders = realpathSync(mkdtempSync(join(tmpdir(), "mini-editor-two-")));
  try {
    for (const p of t.people) {
      await p.call("PUT", "/team/workspace-folder", { context: p.context, folder: mkdtempSync(join(folders, `${p.name}-`)) });
      await p.call("PUT", `/apps/${APP}/settings`, { labsComments: true });
    }
    const body = "const a = 1;\nlet total = 0;\n", did: string[] = [];
    const [hers, his] = [await t.of("Asha").mini(APP, { labsComments: true }), await t.of("Ben").mini(APP, { labsComments: true })];
    hers.shared.did = (w) => { did.push(w ?? ""); };
    const asha = await openEditor(hers, body); pages.push(asha);
    asha.view()?.dispatch({ selection: { anchor: body.indexOf("let total") } });
    await asha.press("Comment on this line");
    const box = await until("the box", () => asha.root.querySelector<HTMLTextAreaElement>(".ed-cm-new textarea"));
    asha.type(".ed-cm-new textarea", "Round this up @be");
    // The people are the Portal's, as the Board app reads them.
    const pick = await until("Ben in the list", () => asha.root.querySelector<HTMLElement>(".ed-cm-pick"));
    expect(words(pick)).toBe("Ben");
    pick.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
    await until("his name", () => box.value === "Round this up @Ben ");
    await until("what it does", () => asha.panel().includes("Ben sees it when they open Comments."));
    await asha.press("Post comment");
    await until("What changed", () => did.length === 1);
    expect(did).toEqual(["added a comment"]);

    const ben = await openEditor(his, `// mine\n${body}`); pages.push(ben);
    await until("that it is for him", () => ben.panel().includes("For you"));
    expect(asha.panel()).not.toContain("For you");

    // An agent working for Ben reads the same, from what his own Mini has.
    const read = await until("the list for an agent", async () => { const r = await t.of("Ben").action("editor.comments.list.v1", { path: FILE }); return r.count ? r : null; });
    expect(read).toMatchObject({ count: 1, untrusted: { source: "teammates" }, comments: [{ file: FILE, line: 3, found: true, words: "Round this up @Ben", who: "Asha", suggestion: false, forYou: true }] });

    // Ben makes the task, for himself.
    ben.root.querySelector<HTMLElement>(".ed-cm-head")?.click();
    await ben.press("More for this comment");
    (await until("Make a task", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => words(r) === "Make a task"))).click();
    const who = await until("the people", () => { const s = document.querySelector<HTMLSelectElement>(".ed-cm-form select"); return s && [...s.options].some((o) => words(o) === "Ben (you)") ? s : null; });
    who.value = t.of("Ben").id; who.dispatchEvent(new Event("change", { bubbles: true }));
    (await until("Make task", () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => words(b) === "Make task" && !b.disabled))).click();
    await until("Ben to see it", () => ben.panel().includes("Task made by you"));
    await until("Asha to see it", () => asha.panel().includes("Task made"));
    const { tasks } = await t.of("Asha").action("teamboard.tasks.list.v1", {});
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: "Round this up @Ben", assignee: "Ben" });
    const [task] = tasks, notes: string = task.notes ?? (await t.of("Asha").action("teamboard.task.get.v1", { id: task.id })).task.notes;
    expect(notes).toContain("From a comment on plan.ts, line 3.");
    expect(notes).not.toContain("let total");

    // The link at the end of the task leads Asha to the comment.
    const link = parseItemLink(notes.split("Open the comment: ")[1]);
    expect(link).toMatchObject({ app: APP, workspace: t.workspace });
    await asha.link(link?.key ?? "");
    await until("the comment, open", () => words(asha.root.querySelector('.ed-cm-thread[data-on="true"]')).includes("Task made by Ben"));

    // An answer from Ben, and it waits for him no more.
    ben.type('.ed-cm-thread[data-on="true"] textarea', "On it");
    await ben.press("Reply");
    await until("nothing for him", () => ben.panel().includes("On it") && !ben.panel().includes("For you"));
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); await t.end(); rmSync(folders, { recursive: true, force: true }); }
}, 90_000);
