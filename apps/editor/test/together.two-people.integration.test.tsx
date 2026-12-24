// @vitest-environment happy-dom
// Edit together, with nothing pretended: a real Portal, a real Mini for each person, and the Editor's own page as Asha, whose file it
// is, as Ben, who types in it with her, and as Vic, who may only view. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.editor", FILE = "cart.js", TEXT = "const total = 1;\nshow(total);\n";
const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** The Editor's page on this person's `mini`. Every page has its own copy of the app. */
async function openEditor(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/App"), import("preact")]);
  // What a page loads later would come from the newest page's copy, so all of it is here first.
  await Promise.all([import("../src/together/desk"), import("../src/together/Together"), import("../src/editorCore")]);
  const root = document.createElement("div");
  document.body.append(root);
  // happy-dom reports a selection change in the middle of a CodeMirror update, which a focused editor refuses.
  root.addEventListener("focusin", (e) => { const el = e.target as HTMLElement; if (el.closest(".cm-content")) el.blur(); });
  render(h(App, {}), root);
  const button = (label: string, from: ParentNode = root) => [...from.querySelectorAll<HTMLButtonElement>("button")].find((b) => (words(b) === label || b.getAttribute("aria-label") === label) && !b.disabled);
  const view = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no text is open"); return v; };
  return {
    root, view, button,
    body: () => (root.querySelector(".cm-editor") ? view().state.doc.toString() : ""),
    bar: () => words(root.querySelector(".ed-tg-bar")),
    open: async () => { (await until("the file in the list", () => root.querySelector<HTMLElement>(`.trow[title="${FILE}"]`))).click(); },
    press: async (label: string, from: ParentNode = root) => { (await until(`the button ${label}`, () => button(label, from))).click(); },
    type: (at: number, insert: string) => view().dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, userEvent: "input.type" }),
    close: () => { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha lets the team into her file, Ben types in it with her, and Vic reads along", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  const pages: { close(): void }[] = [], folders = realpathSync(mkdtempSync(join(tmpdir(), "mini-editor-together-")));
  try {
    for (const p of t.people) await p.call("PUT", "/team/workspace-folder", { context: p.context, folder: mkdtempSync(join(folders, `${p.name}-`)) });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP, { labsTogether: true }); if (who === "Asha") await mini.fs.write(FILE, TEXT); const p = await openEditor(mini); pages.push(p); return { ...p, mini }; };
    const asha = await open("Asha");
    await asha.open();
    await until("her text", () => asha.body() === TEXT);
    await asha.press("More");
    (await until("Edit together in More", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => words(r).startsWith("Edit together")))).click();
    await asha.press("Start", document);
    await until("the bar", () => asha.bar().includes("Nobody else is here yet"));

    const ben = await open("Ben"), vic = await open("Vic");
    await ben.press("Join Asha in cart.js");
    await until("the text at Ben's", () => ben.body() === TEXT);
    await vic.press("Join Asha in cart.js");
    await until("the text at Vic's", () => vic.body() === TEXT);
    await until("who is here", () => /Ben and Vic are here|Vic and Ben are here/.test(asha.bar()));
    expect(vic.bar()).toContain("You can read along in Asha's cart.js, but not type.");
    expect(vic.view().state.readOnly).toBe(true);

    // Both type at once, letter by letter, in the same line and in others.
    const hers = "// Asha was here\n", his = "// and Ben\n";
    for (let i = 0; i < Math.max(hers.length, his.length); i++) {
      if (i < hers.length) asha.type(asha.view().state.selection.main.head, hers[i] ?? "");
      if (i < his.length) ben.type(i ? ben.view().state.selection.main.head : ben.body().length, his[i] ?? "");
      if (i % 3 === 0) await new Promise((r) => { setTimeout(r, 60); });
    }
    const both = `${hers}${TEXT}${his}`;
    await until("one text for all", () => asha.body() === both && ben.body() === both && vic.body() === both);
    await until("Ben's caret at Asha's", () => asha.root.querySelector(".cm-peer") && words(asha.root.querySelector(".ed-tg-bar")).includes("Ben"));

    // Ben's undo takes back his own words only.
    while (undo(ben.view())) { /* all of it */ }
    await until("hers alone", () => asha.body() === `${hers}${TEXT}` && vic.body() === asha.body());
    // It is on her disk once she saves, and never in his folder.
    expect(await asha.mini.fs.read(FILE)).toBe(TEXT);
    await asha.press("Save");
    await until("her file", async () => (await asha.mini.fs.read(FILE)) === `${hers}${TEXT}`);
    await expect(ben.mini.fs.read(FILE)).rejects.toThrow();

    await asha.press("Stop");
    await until("Ben to hear of it", () => ben.bar().includes("Asha stopped editing together. This is the text as it was."));
    expect(ben.body()).toBe(`${hers}${TEXT}`);
    expect(asha.bar()).toBe("");
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); await t.end(); rmSync(folders, { recursive: true, force: true }); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a text that was pasted over many times stays small in the team's storage, and who comes late or comes back has all of it", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] });
  const pages: { close(): void }[] = [], folders = realpathSync(mkdtempSync(join(tmpdir(), "mini-editor-together-")));
  try {
    for (const p of t.people) await p.call("PUT", "/team/workspace-folder", { context: p.context, folder: mkdtempSync(join(folders, `${p.name}-`)) });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP, { labsTogether: true }); if (who === "Asha") await mini.fs.write(FILE, TEXT); const p = await openEditor(mini); pages.push(p); return { ...p, mini }; };
    const asha = await open("Asha");
    await asha.open();
    await until("her text", () => asha.body() === TEXT);
    await asha.press("More");
    (await until("Edit together in More", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => words(r).startsWith("Edit together")))).click();
    await asha.press("Start", document);
    await until("the bar", () => asha.bar().includes("Nobody else is here yet"));
    const ben = await open("Ben");
    await ben.press("Join Asha in cart.js");
    await until("the text at Ben's", () => ben.body() === TEXT);

    let last = "";
    for (let i = 0; i < 8; i++) {
      const paste = `// round ${i}\n${`${`row(${i}, "é 😀 \\"quoted\\""); `.repeat(40)}\n`.repeat(100)}`, v = asha.view();
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: paste }, userEvent: "input.paste" });
      last = paste;
      await until(`round ${i} at Ben's`, () => ben.body() === last, 30_000);
    }
    // What the team's storage has: a snapshot newer than the start, and far less than all that was pasted.
    const lobby = await asha.mini.collab.room("together"), id = lobby.entries()[0]?.id.slice(2) ?? "", room = await asha.mini.collab.room(`together.${id}`);
    await until("a snapshot", () => ((room.get("head")?.value as { v?: number } | undefined)?.v ?? 0) > 20, 30_000);
    await until("the old steps to be cleared", () => JSON.stringify(room.entries().map((e) => e.value)).length < 2_000_000, 30_000);
    lobby.close(); room.close();

    // Ben leaves and comes back: he starts from that snapshot.
    await ben.press("Leave");
    await until("Ben to be gone", () => ben.bar() === "");
    await ben.press("Join Asha in cart.js");
    await until("all of it", () => ben.bar() !== "" && ben.body() === last);
    ben.type(0, "// back\n");
    await until("his line at Asha's", () => asha.body() === `// back\n${last}`);
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); await t.end(); rmSync(folders, { recursive: true, force: true }); }
}, 180_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("one face put in place of another reaches the others, and so does what is typed next", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] });
  const pages: { close(): void }[] = [], folders = realpathSync(mkdtempSync(join(tmpdir(), "mini-editor-together-")));
  const text = `// 😀\n${"const row = 1;\n".repeat(60)}`;
  try {
    for (const p of t.people) await p.call("PUT", "/team/workspace-folder", { context: p.context, folder: mkdtempSync(join(folders, `${p.name}-`)) });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP, { labsTogether: true }); if (who === "Asha") await mini.fs.write(FILE, text); const p = await openEditor(mini); pages.push(p); return p; };
    const asha = await open("Asha");
    await asha.open();
    await until("her text", () => asha.body() === text);
    await asha.press("More");
    (await until("Edit together in More", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => words(r).startsWith("Edit together")))).click();
    await asha.press("Start", document);
    await until("the bar", () => asha.bar().includes("Nobody else is here yet"));
    const ben = await open("Ben");
    await ben.press("Join Asha in cart.js");
    await until("the text at Ben's", () => ben.body() === text);

    // The whole text laid out again, as a formatter does it: only the face differs, and the two begin with the same half.
    const next = text.replace("😀", "😃"), v = asha.view();
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: next } });
    asha.type(0, "// still here\n");
    await until("both at Ben's", () => ben.body() === `// still here\n${next}`, 15_000);
    // The same from the keyboard, where only the half that differs is changed.
    const at = ben.body().indexOf("😃");
    ben.view().dispatch({ changes: { from: at + 1, to: at + 2, insert: "😄".slice(1) }, userEvent: "input.type" });
    ben.type(0, "// Ben too\n");
    await until("both at Asha's", () => asha.body() === `// Ben too\n// still here\n${text.replace("😀", "😄")}`, 15_000);
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); await t.end(); rmSync(folders, { recursive: true, force: true }); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("what Ben typed with no connection is there again after his window closed", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] });
  const pages: { close(): void }[] = [], folders = realpathSync(mkdtempSync(join(tmpdir(), "mini-editor-together-")));
  try {
    for (const p of t.people) await p.call("PUT", "/team/workspace-folder", { context: p.context, folder: mkdtempSync(join(folders, `${p.name}-`)) });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP, { labsTogether: true }); if (who === "Asha") await mini.fs.write(FILE, TEXT); const p = await openEditor(mini); pages.push(p); return { ...p, mini }; };
    const asha = await open("Asha");
    await asha.open();
    await until("her text", () => asha.body() === TEXT);
    await asha.press("More");
    (await until("Edit together in More", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => words(r).startsWith("Edit together")))).click();
    await asha.press("Start", document);
    await until("the bar", () => asha.bar().includes("Nobody else is here yet"));
    const ben = await open("Ben");
    await ben.press("Join Asha in cart.js");
    await until("the text at Ben's", () => ben.body() === TEXT);
    ben.type(0, "// Ben\n");
    await until("his line at Asha's", () => asha.body() === `// Ben\n${TEXT}`);

    await t.of("Ben").offline();
    ben.type(0, "// on the train\n");
    // Nobody told him yet that he is offline; it is kept within a moment all the same.
    await until("his words on his device", async () => (await ben.mini.kv.list("mini.editor.together.words.v1:")).length === 1, 15_000);
    ben.close();
    await t.of("Ben").online();

    const again = await open("Ben");
    await until("Join", () => again.button("Join Asha in cart.js"), 30_000);
    await again.press("Join Asha in cart.js");
    await until("his words", () => again.bar().includes("You wrote something here before, and it did not reach your team."), 15_000);
    expect(again.body()).toBe(`// Ben\n${TEXT}`);
    expect(asha.body()).toBe(again.body());
    const key = await until("the words, kept until he takes them", async () => { const k = await again.mini.kv.list("mini.editor.together.words.v1:"); return k.length === 1 ? k[0] : undefined; });
    expect(await again.mini.kv.get(key)).toMatchObject({ name: FILE, owner: "Asha", aside: expect.stringContaining("// on the train") });
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); await t.end(); rmSync(folders, { recursive: true, force: true }); }
}, 90_000);
