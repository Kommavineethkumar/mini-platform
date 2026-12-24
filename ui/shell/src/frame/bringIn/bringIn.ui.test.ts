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
    vi.spyOn(api, "status").mockResolvedValue({ profile: "/home/pat/.mini" } as never);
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
  it("only says what is wrong with a file it cannot take", async () => {
    openBringIn({ files: [file("paper.pdf", "hello"), file("nothing.txt", "")] });
    await says("Named like a PDF");
    await says("This file is empty");
    expect(button("Close")).toBeDefined();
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
