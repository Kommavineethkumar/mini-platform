// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each: Asha asks for a file in Files, Ben answers with one
// from his own folder and then shares two at once, and Asha's and Vic's pages say so. Skipped without MINI_E2E_BINARY
// (tools/e2e/two-people.ts says how to run it).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  await Promise.all([import("../src/shelf/ShelfSheet"), import("../src/shelf/ShareDialog"), import("../src/shelf/ShareMany"), import("../src/shelf/ChooseFile")]);
  const button = (text: string, scope: ParentNode = document.body) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => !b.disabled && (b.textContent?.trim() === text || b.getAttribute("aria-label") === text));
  const press = async (text: string, scope?: ParentNode) => { (await until(`the button ${text}`, () => button(text, scope))).click(); };
  const type = async (sel: string, value: string) => { const field = await until(sel, () => document.querySelector<HTMLInputElement>(sel)); field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  return {
    root, button, press, type,
    row: (name: string) => until(`the file ${name}`, () => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name)),
    openShelf: async () => { await press("More", root); (await until("Shared files", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.includes("Shared files")))).click(); await until("the sheet", () => document.querySelector(".shelf-split, .mini-empty-panel")); },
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
