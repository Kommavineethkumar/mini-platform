// @vitest-environment happy-dom
// Ask teammates to look at a change, with nothing pretended: a real Portal, a real Mini for each person, and the Editor's own page
// as Asha, as Ben and as Vic, who may only view. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EditorView } from "@codemirror/view";
import type { Mini, SharedItem } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.editor", FILE = "plan.ts";
const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** The Editor's page on this person's `mini`, with FILE and the comments open. All of what it loads later is on screen before the next page is made. */
async function openEditor(mini: Mini, text: string) {
  await mini.fs.write(FILE, text);
  let named: SharedItem | null = null;
  const did: string[] = [], openers = new Set<(key: string) => unknown>(), { show, onOpen } = mini.shared;
  mini.shared.show = (item) => { named = item; show(item); };
  mini.shared.did = (w) => { did.push(w ?? ""); };
  mini.shared.onOpen = (fn) => { openers.add(fn); const off = onOpen(fn); return () => { openers.delete(fn); off(); }; };
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/App"), import("preact"), import("../src/looks/desk"), import("../src/looks/ChangePane"), import("../src/looks/AskDialog")]);
  const root = document.createElement("div");
  document.body.append(root);
  root.addEventListener("focusin", (e) => { const el = e.target as HTMLElement; if (el.closest(".cm-content")) el.blur(); });
  render(h(App, {}), root);
  const find = (label: string, from: ParentNode) => [...from.querySelectorAll<HTMLButtonElement>("button")].find((b) => (words(b) === label || b.getAttribute("aria-label") === label) && !b.disabled);
  const view = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); return el && EditorView.findFromDOM(el); };
  const page = {
    root, view, did,
    named: () => named,
    link: async (key: string) => { for (const fn of openers) await fn(key); },
    body: () => view()?.state.doc.toString() ?? "",
    button: (label: string) => find(label, root),
    press: async (label: string) => { (await until(`the button ${label}`, () => find(label, root))).click(); },
    // Only one question is open at a time, so it is this person's.
    answer: async (label: string) => { (await until(`${label} in the question`, () => { const d = document.querySelector('[role="dialog"]'); return d && find(label, d); })).click(); },
    more: async (label: string) => {
      await page.press("More");
      const row = (l: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => words(r).startsWith(l));
      await until("the menu", () => row(label) ?? row("More…"));
      if (!row(label)) row("More…")?.click();
      (await until(label, () => row(label))).click();
    },
    pane: () => root.querySelector<HTMLElement>(".ed-lk"),
    says: () => words(root.querySelector(".ed-lk")),
    lines: () => [...root.querySelectorAll(".ed-lk .dr.add .tx, .ed-lk .dr.del .tx")].map((x) => `${x.closest(".dr.add") ? "+" : "-"}${x.textContent}`),
    panel: () => words(root.querySelector(".ed-comments")),
    type: (el: Element | null | undefined, value: string) => { if (!el) throw new Error("No box"); (el as HTMLTextAreaElement).value = value; el.dispatchEvent(new Event("input", { bubbles: true })); },
    close: () => { render(null, root); root.remove(); },
  };
  (await until("the file in the list", () => root.querySelector<HTMLElement>(`.trow[title="${FILE}"]`))).click();
  await until("its text", () => page.body() === text);
  await page.more("Comments");
  await until("the comments", () => /No comments in this file|line \d/i.test(page.panel()));
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha asks Ben to look, he comments and says it needs changes, she shares the next version, and Vic can only read", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  const pages: { close(): void }[] = [], folders = realpathSync(mkdtempSync(join(tmpdir(), "mini-editor-looks-")));
  try {
    for (const p of t.people) await p.call("PUT", "/team/workspace-folder", { context: p.context, folder: mkdtempSync(join(folders, `${p.name}-`)) });
    const mine = "const a = 1;\nif (a) {\n  go(a);\n}\nend();\n", his = "// nothing like it\n";
    const open = async (who: string, text: string) => { const p = await openEditor(await t.of(who).mini(APP, { labsComments: true }), text); pages.push(p); return p; };
    const asha = await open("Asha", mine), ben = await open("Ben", his), vic = await open("Vic", his);
    const edit = (from: string, to: string) => { const at = asha.body().indexOf(from); asha.view()?.dispatch({ changes: { from: at, to: at + from.length, insert: to } }); };

    edit("  go(a);", "  go(a * 2);");
    await asha.more("Ask teammates to look");
    const dialog = await until("the question", () => document.querySelector<HTMLElement>('[role="dialog"]'));
    asha.type(dialog.querySelector("textarea"), "Is twice right?");
    const him = await until("Ben in the list", () => [...dialog.querySelectorAll("label")].find((l) => words(l) === "Ben")?.querySelector("input"));
    him.click();
    expect(ben.panel()).not.toContain("Changes to look at");
    await asha.answer("Share");
    await until("her own change", () => asha.says().includes("Is twice right?"));
    expect(asha.named()?.key).toMatch(/^change:/);

    // It is for Ben. Vic sees it too, and may not answer.
    await until("Ben to have it", () => ben.panel().includes("Changes to look at") && ben.panel().includes("For you"));
    await until("Vic to have it", () => vic.panel().includes("Changes to look at"));
    expect(vic.panel()).not.toContain("For you");
    for (const p of [ben, vic]) { p.root.querySelector<HTMLElement>(".ed-lk-item")?.click(); await until("its lines", () => p.lines().length === 2); }
    expect(ben.lines()).toEqual(["-  go(a);", "+  go(a * 2);"]);
    expect(vic.says()).toContain("You can see the answers here, but not give one.");
    expect(vic.button("Looks good")).toBeUndefined();

    (await until("a line to comment on", () => ben.root.querySelector<HTMLElement>('.ed-lk [data-line="b3"]'))).click();
    ben.type(await until("the box", () => ben.root.querySelector(".ed-lk-new textarea, .ed-lk textarea")), "Why not three?");
    await ben.press("Post comment");
    await until("Asha to read it", () => asha.says().includes("Why not three?"));
    await ben.press("Needs changes…");
    ben.type(await until("the line", () => ben.root.querySelector(".ed-lk-form input")), "Make it three");
    await ben.press("Say it needs changes");
    await until("Asha to see it", () => asha.says().includes("Needs changes") && asha.says().includes("Make it three"));
    await until("Vic to see it", () => vic.says().includes("Make it three"));
    await until("nothing for him", () => !ben.panel().includes("For you"));
    await until("What changed", () => ben.did.length === 2);
    expect(ben.did).toEqual(["commented on it", "said it needs changes"]);

    // The next version of the same change.
    await asha.press("Back"); await asha.press("Edit"); await until("her text again", () => !asha.root.querySelector(".ed-pane .diff")); edit("a * 2", "a * 3");
    asha.root.querySelector<HTMLElement>(".ed-lk-item")?.click();
    await asha.press("Share version 2…");
    await asha.answer("Share");
    await until("Ben to see version 2", () => ben.lines().includes("+  go(a * 3);") && ben.says().includes("Version 2"));
    await until("what he said, for version 1", () => ben.says().includes("You answered for an earlier version"));
    await until("that it is for him again", () => ben.panel().includes("For you"));
    await ben.press("Looks good");
    await until("Asha to see that", () => asha.says().includes("Looks good") && !asha.says().includes("for version 1"));
    await until("What changed", () => asha.did.length === 2);
    expect(asha.did).toEqual(["asked teammates to look", "shared a new version"]);

    // Somebody else's link opens it, and closing takes the lines away for everyone.
    const key = asha.named()?.key ?? "";
    await vic.press("Back"); await vic.link(key); await until("Vic, by the link", () => vic.lines().length === 2);
    await asha.press("Close…"); await asha.answer("Close it");
    await until("closed for Ben", () => ben.says().includes("no longer shared") && ben.lines().length === 0);
    // Nobody's file moved.
    expect(ben.body()).toBe(his); expect(vic.body()).toBe(his);
    expect(await t.of("Ben").mini(APP).then((m) => m.fs.read(FILE))).toBe(his);
    expect(await t.of("Asha").mini(APP).then((m) => m.fs.read(FILE))).toBe(mine);
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); await t.end(); rmSync(folders, { recursive: true, force: true }); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a change as big as may be shared arrives whole", async () => {
  const { bytesOf, changeKey, changesOf, LIMITS, problemWith, ROOM } = await import("../src/looks/model");
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] });
  try {
    const open = async (who: string) => (await t.of(who).mini(APP)).collab.room(ROOM, { validate: problemWith, notifySetConfirmation: true, maxEntryBytes: LIMITS.maxEntry });
    const hers = await open("Asha"), his = await open("Ben"), by = { id: t.of("Asha").id, name: "Asha" };
    // Quotes, line ends and letters of more than one byte take the most room on the way.
    const value = (lines: number) => ({ t: "change" as const, v: 1 as const, path: FILE, n: 1, words: "", to: [], left: 0, parts: [{ a: 1, b: 1, text: Array.from({ length: lines }, (_, i) => `+say("é ${i}");`).join("\n") }], from: "saved" as const, by, at: 1, shared: 1 });
    let lines = 100; while (bytesOf(value(lines + 100)) <= LIMITS.entry) lines += 100;
    const big = value(lines);
    expect(bytesOf(big)).toBeGreaterThan(LIMITS.entry - 4_000);
    await hers.update(changeKey("abcdefghij"), big, { ifSeq: 0 });
    const got = await until("Ben to have it", () => changesOf([...his.entries()], "nobody")[0]);
    expect(got.parts).toEqual(big.parts);
  } finally { await t.end(); }
}, 90_000);
