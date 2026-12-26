// @vitest-environment happy-dom
// "Bring something in" on screen: what each file is and where it goes, one press, an honest result; and a file dropped on an
// empty pane opens it, while a drop something else takes is left alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const carry = vi.hoisted(() => ({
  hasFolder: vi.fn(async (): Promise<boolean | null> => true),
  addNotes: vi.fn(async (files: File[]) => files.map(() => ({ ok: true as const, note: "Added to Notes.", open: { label: "Open the note", go: vi.fn() } }))),
  addBookmarks: vi.fn(), keepCopy: vi.fn(), handToApp: vi.fn(),
}));
vi.mock("./carry", () => carry);

import { api, type ShellApp } from "../../api/client";
import { apps, contexts, toasts } from "../../state/store";
import { PALETTE_COMMANDS } from "../commands";
import { zipFile } from "@mini/bring/zip";
import { broughtBackup } from "../../state/broughtBackup";
import { BringInMount } from "./Mount";
import { bringInOpen, closeBringIn, openBringIn, rows } from "./store";

const app = (key: string) => ({ id: `dev.mini.${key}`, enabled: true, scope: { kind: "user" }, manifest: { id: `dev.mini.${key}`, name: key, views: [{ id: "main", title: key }], capabilities: [] } }) as unknown as ShellApp;
const file = (name: string, body: string) => new File([body], name);
const NOTE = () => file("meeting.md", "# Garden"), TABLE = () => file("Budget.csv", "a,b\n1,2\n"), LOGINS = () => file("Chrome Passwords.csv", "name,url,username,password\nmail,https://m.example,rosa,INVENTED-1\n");

let root: HTMLElement;
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const text = () => dialog()?.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((b) => b.textContent?.trim() === name);
const says = (what: string) => vi.waitFor(() => { expect(text()).toContain(what); }, 8000); // the sheet is its own chunk, loaded on first use
const press = (name: string) => { const b = button(name); if (!b) throw new Error(`no "${name}" in ${text()}`); b.click(); };

beforeEach(() => {
  vi.clearAllMocks();
  apps.value = ["notes", "vault", "files", "reader"].map(app);
  toasts.value = [];
  root = document.createElement("div"); document.body.append(root);
  act(() => render(h(BringInMount, {}), root));
});
afterEach(() => { closeBringIn(); render(null, root); root.remove(); document.body.innerHTML = ""; });

describe("the sheet", () => {
  it("is found in the command bar by the words a person would try", () => {
    const row = PALETTE_COMMANDS.find((c) => c.name === "bringIn.open");
    for (const word of ["import", "open a file", "bring in", "upload", "my files", "pdf", "calendar", "passwords", "bookmarks"]) expect(row?.keywords).toContain(word);
  });
  it("says what one file is, takes it with one press, and shows it", async () => {
    openBringIn({ files: [NOTE()] });
    await says("Note. Added to Notes.");
    press("Add to Notes");
    await vi.waitFor(() => expect(bringInOpen.value).toBe(false));
    expect(carry.addNotes).toHaveBeenCalledOnce();
    const out = await carry.addNotes.mock.results[0]?.value;
    expect(out[0].open.go).toHaveBeenCalledOnce();
    expect(toasts.value.at(-1)?.text).toBe("Added to Notes.");
  });
  it("hands passwords to Vault and to nothing else, and never shows what is in them", async () => {
    carry.handToApp.mockResolvedValue({ ok: true, note: "" });
    openBringIn({ files: [LOGINS()] });
    await says("1 login. Vault says what it found");
    expect(document.body.innerHTML).not.toContain("INVENTED");
    expect(document.body.innerHTML).not.toContain("rosa");
    expect(text()).not.toContain("workspace folder");
    press("Continue in Vault");
    await vi.waitFor(() => expect(carry.handToApp).toHaveBeenCalledExactlyOnceWith("vault", expect.any(File)));
    expect(carry.keepCopy).not.toHaveBeenCalled();
  });
  it("does the quiet ones first, keeps saying what became of each, and offers the rest later", async () => {
    carry.keepCopy.mockResolvedValue({ ok: false, note: "The disk is full." });
    carry.handToApp.mockResolvedValue({ ok: true, note: "" });
    openBringIn({ files: [LOGINS(), NOTE(), TABLE(), file("other.md", "x"), LOGINS()] });
    await says("Table, 1 row");
    press("Bring in 3 files");
    await says("The disk is full.");
    expect(carry.addNotes.mock.calls[0]?.[0]).toHaveLength(2);
    expect(carry.handToApp).not.toHaveBeenCalled();
    press("Continue in Vault"); // the primary: the first that asks for a look
    await vi.waitFor(() => expect(bringInOpen.value).toBe(false));
    const left = toasts.value.at(-1);
    expect(left?.text).toBe("1 file still to bring in");
    left?.onAction?.();
    await says("1 login");
    expect(rows.value).toHaveLength(1);
  });
  it("offers to add an app that is not here, and a folder that is not chosen", async () => {
    apps.value = [app("files")];
    carry.hasFolder.mockResolvedValue(false);
    openBringIn({ files: [LOGINS(), TABLE()] });
    await says("It goes to Vault, which is not added yet.");
    await says("you have not chosen one yet");
    expect(button("Continue in Vault")).toBeUndefined();
    expect([...(dialog()?.querySelectorAll(".btn.primary") ?? [])].map((b) => b.textContent)).toEqual(["Add Vault"]);
  });
  it("makes the folder a file needs as part of the press, says so first, and shows the file", async () => {
    carry.hasFolder.mockResolvedValue(false);
    const go = vi.fn();
    carry.keepCopy.mockResolvedValue({ ok: true, note: "Kept as Budget.csv in your workspace folder.", open: { label: "Open in Files", go } });
    contexts.value = { local: [{ id: "local:ws_1", name: "Personal" }], accounts: [], active: { workspace: "local:ws_1" } } as never;
    vi.spyOn(api, "seedPlace").mockResolvedValue({ folder: "/home/pat/.mini/workspaces/personal" });
    const seed = vi.spyOn(api, "seedWorkspace").mockRejectedValueOnce(new Error("The disk is full.")).mockResolvedValue({ id: "local:ws_1", name: "Personal", folder: "/x" });
    try {
      openBringIn({ files: [TABLE()] });
      await says("Mini makes that folder first, at ~/.mini/workspaces/personal, with two short notes in it.");
      expect(button("Use a folder I have")).toBeDefined();
      expect(seed).not.toHaveBeenCalled();
      press("Open in Files");
      await says("The folder could not be made. The disk is full.");
      expect(carry.keepCopy).not.toHaveBeenCalled();
      press("Try again");
      await says("Mini makes that folder first");
      press("Open in Files");
      await vi.waitFor(() => expect(go).toHaveBeenCalledOnce());
      expect(seed).toHaveBeenLastCalledWith("local:ws_1");
      expect(carry.keepCopy).toHaveBeenCalledOnce();
    } finally { contexts.value = null; vi.restoreAllMocks(); }
  });
  it("says it is not sure also when the app it would go to is not here", async () => {
    apps.value = [app("spending")];
    openBringIn({ files: [file("things.csv", "Name,Price\nLamp,20\n")] });
    await says("Mini is not sure which app this is for. It goes to Files, which is not added yet.");
    expect(button("Add to Spending")).toBeDefined();
  });
  it("opens with the keyboard on Choose files", async () => {
    openBringIn();
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Choose files"));
    expect(button("Choose a folder")).toBeDefined();
  });
  it("only says what is wrong with a file it cannot take", async () => {
    openBringIn({ files: [file("paper.pdf", "hello"), file("nothing.txt", "")] });
    await says("Named like a PDF");
    await says("This file is empty");
    expect(button("Close")).toBeDefined();
  });
});

describe("exports from other apps", () => {
  const TRELLO = () => file("board.json", JSON.stringify({ cards: [{}, {}], lists: [] }));
  const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const handed = () => ((carry.handToApp.mock.calls[0]?.[1] ?? []) as { path: string }[]).map((f) => f.path);
  beforeEach(() => { apps.value = ["notes", "vault", "files", "teamboard", "schedule"].map(app); carry.handToApp.mockResolvedValue({ ok: true, note: "" }); carry.hasFolder.mockResolvedValue(true); });

  it("knows a Trello board and hands it to Board's own import", async () => {
    openBringIn({ files: [TRELLO()] });
    await says("Trello board, 2 cards. Board shows what it found and asks before it adds anything.");
    press("Continue in Board");
    await vi.waitFor(() => expect(carry.handToApp).toHaveBeenCalledExactlyOnceWith("board", expect.any(Array)));
    expect(handed()).toEqual(["board.json"]);
    expect(carry.keepCopy).not.toHaveBeenCalled();
  });
  it("knows the ZIP that ChatGPT gives out and hands it to the Agent's own import", async () => {
    apps.value = ["agent", "files"].map(app);
    openBringIn({ files: [new File([zipFile([["chat.html", "<html>"], ["conversations.json", JSON.stringify([{ title: "Soup", mapping: {}, current_node: "a" }])]])], "chatgpt.zip")] });
    await says("Chats from ChatGPT, 1 chat. Agent shows what it found and asks before it adds anything.");
    press("Continue in Agent");
    await vi.waitFor(() => expect(carry.handToApp).toHaveBeenCalledExactlyOnceWith("agent", expect.any(Array)));
    expect(handed()).toEqual(["chatgpt.zip"]);
  });
  it("knows highlights and references by what is in them, also in a two-byte encoding, and other such text is refused as before", async () => {
    const two = (t: string) => { const b = new Uint8Array(2 + t.length * 2); b.set([0xff, 0xfe]); for (let i = 0; i < t.length; i++) b[2 + i * 2] = t.charCodeAt(i); return b; };
    const clips = "Dune (Lee, Ann)\n- Your Highlight on page 1 | Added on x\n\nWords\n==========\n";
    openBringIn({ files: [file("My Clippings.txt", clips), new File([two(clips)], "Clippings 2.txt"), file("lib.bib", "@article{lee,\n title = {A}\n}\n"), new File([two("just words")], "plain.txt")] });
    await vi.waitFor(() => expect(rows.value.every((r) => r.state === "ready")).toBe(true), 8000);
    expect(rows.value.map((r) => [r.name, r.words?.what, r.words?.places[0]?.app])).toEqual([["My Clippings.txt", "Highlights from Kindle, 1 entry", "notes"], ["Clippings 2.txt", "Highlights from Kindle, 1 entry", "notes"], ["lib.bib", "References in BibTeX, 1 reference", "reader"],
      ["plain.txt", expect.stringContaining("isn't saved as UTF-8"), undefined]]);
  });
  it("lists each thing in a Google Takeout, gives each app its part, and leaves the rest where it is", async () => {
    openBringIn({ files: [new File([zipFile([
      ["Takeout/Keep/a.json", JSON.stringify({ textContent: "Milk", isTrashed: false })], ["Takeout/Tasks/Tasks.json", JSON.stringify({ kind: "tasks#taskLists", items: [{ title: "Home", items: [{ title: "a" }] }] })],
      ["Takeout/Calendar/Home.ics", ics], ["Takeout/Mail/All.mbox", "\u0000"],
    ])], "takeout.zip")] });
    await says("Google Tasks, 1 task");
    expect(rows.value.map((r) => r.words?.what)).toEqual(["Google Keep notes", "Google Tasks, 1 task", "Google Calendar, 1 event", "Other files. No app here takes these, so they stay where they are."]);
    press("Continue in Notes");
    await vi.waitFor(() => expect(carry.handToApp).toHaveBeenCalledOnce());
    expect(carry.handToApp.mock.calls[0]?.[0]).toBe("notes");
    expect(handed()).toEqual(["Takeout/Keep/a.json"]);
    await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("2 files still to bring in"));
  });
  it("brings a folder of notes in as one, and keeps a project a workspace", async () => {
    const inside = (names: string[]) => async () => names.map((path) => ({ file: file(path.replace(/^.*\//, ""), "x"), path }));
    openBringIn({ folders: [{ name: "Vault", inside: inside(["Vault/a.md", "Vault/b.md"]) }, { name: "app", inside: inside(["app/README.md", "app/a.ts", "app/b.ts", "app/c.ts"]) }] });
    await says("Notes in Markdown, 2 notes");
    await says("Make the folder a workspace");
    await vi.waitFor(() => expect(rows.value.map((r) => r.words?.places[0]?.id)).toEqual(["hand", "workspace"]));
  });
  it("one file in a folder shows the way to its app, as the others do, and no offer about the folder", async () => {
    openBringIn({ folders: [{ name: "Moving", inside: async () => [TRELLO(), file("home.ics", ics)].map((f) => ({ file: f, path: `Moving/${f.name}` })) }] });
    await says("home.ics");
    const links = [...document.querySelectorAll(".bi-row")].map((row) => [...row.querySelectorAll(".bi-acts button")].map((b) => b.textContent));
    expect(links).toEqual([["Continue in Board"], ["Continue in Schedule"]]);
    expect(text()).not.toContain("a workspace");
    document.querySelector<HTMLButtonElement>(".bi-row .bi-acts button")?.click();
    await vi.waitFor(() => expect(carry.handToApp).toHaveBeenCalledExactlyOnceWith("board", expect.any(Array)));
  });
  it("gives a pile of files a row for each thing, not for each file", async () => {
    openBringIn({ files: Array.from({ length: 60 }, (_, i) => file(`${i}.md`, "x")) });
    await says("Notes in Markdown, 60 notes");
    expect(rows.value).toHaveLength(1);
  });
  it("a list of passwords Vault cannot read is offered to no app", async () => {
    openBringIn({ files: [file("team.csv", "who,pwd\nrosa,INVENTED\n")] });
    await says("Vault can’t read this list");
    expect(button("Close")).toBeDefined();
    expect(document.body.innerHTML).not.toContain("INVENTED");
  });
  it("says why a ZIP cannot be opened, and can still keep it", async () => {
    openBringIn({ files: [file("bad.zip", "PK\u0003\u0004 not really a ZIP file at all")] });
    await says("This file is damaged, so it could not be opened.");
    expect(button("Keep it")).toBeDefined();
  });
  it("takes a backup of Mini to Settings", async () => {
    openBringIn({ files: [file("mini-backup-2026-12-24.minibackup", "MINIBACKUP")] });
    await says("Backup of Mini. Settings opens it");
    press("Continue in Settings");
    await vi.waitFor(() => expect(broughtBackup.value?.name).toBe("mini-backup-2026-12-24.minibackup"));
    expect(bringInOpen.value).toBe(false);
    broughtBackup.value = null;
  });
  it("takes a backup out of a chosen folder to Settings", async () => {
    openBringIn({ folders: [{ name: "Old computer", inside: async () => [{ file: file("mine.minibackup", "MINIBACKUP"), path: "Old computer/mine.minibackup" }] }] });
    await says("Backup of Mini");
    press("Continue in Settings");
    await vi.waitFor(() => expect(broughtBackup.value?.name).toBe("mine.minibackup"));
    broughtBackup.value = null;
  });
});

describe("a drop on an empty pane", () => {
  const drop = (at: Element, type = "drop") => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, "dataTransfer", { value: { types: ["Files"], files: [NOTE()], items: [], dropEffect: "" } });
    at.dispatchEvent(e);
    return e;
  };
  const place = (html: string) => { const d = document.createElement("div"); d.innerHTML = html; document.body.append(d); return d.querySelector("[data-at]") as Element; };

  it("opens the sheet with the file", async () => {
    const at = place('<div class="home-slot"><p data-at>Good morning</p></div>');
    expect(drop(at, "dragover").defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(document.querySelector(".bi-over")).not.toBeNull());
    expect(drop(at).defaultPrevented).toBe(true);
    await says("meeting.md");
    expect(document.querySelector(".bi-over")).toBeNull();
  });
  it("leaves a drop that lands in an app, in a text box, or that something took", () => {
    for (const html of ['<section class="pane"><p data-at></p></section>', '<div class="home-slot"><textarea data-at></textarea></div>']) expect(drop(place(html)).defaultPrevented).toBe(false);
    const taken = place('<div class="home-slot"><p data-at></p></div>');
    taken.addEventListener("drop", (e) => e.preventDefault());
    drop(taken);
    expect(bringInOpen.value).toBe(false);
  });
});
