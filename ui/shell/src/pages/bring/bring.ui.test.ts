// @vitest-environment happy-dom
// "Bring your things": what the person sees for each file, and that a press is what opens an app. Handing over is bringHand.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const hand = vi.hoisted(() => vi.fn(async (..._a: unknown[]): Promise<{ ok: boolean; reason?: string }> => ({ ok: true })));
vi.mock("../../state/bringHand", () => ({ handFiles: hand }));

import { zipFile } from "@mini/bring/zip";
import { bring, clearBrought } from "../../state/bringList";
import { broughtBackup, takeBackup } from "../../state/broughtBackup";
import { apps, route } from "../../state/store";
import { BringPage } from ".";

let root: HTMLDivElement;
const navigate = vi.fn();
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "user" }, version: "1.0.0", manifest: { id, name, views: [{ id: "main", slots: ["pane"] }], actions: [], capabilities: [] } });
const file = (path: string, data: BlobPart = "x") => ({ file: new File([data], path.replace(/^.*\//, "")), path });
/** The files the app got, by their paths. */
const handed = () => ((hand.mock.calls[0]?.[1] ?? []) as { path: string }[]).map((f) => f.path);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const drop = async (...files: { file: File; path: string }[]) => { await act(async () => { await bring(files); }); await settle(); };
const rows = () => [...root.querySelectorAll<HTMLElement>(".bt-thing")];
const words = (el: Element | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const button = (name: string, within: Element = root) => { const b = [...within.querySelectorAll("button")].find((x) => words(x) === name); if (!b) throw new Error(`no ${name} in ${words(within)}`); return b; };
const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await settle(); };

beforeEach(async () => {
  root = document.createElement("div");
  document.body.append(root);
  hand.mockClear(); navigate.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.teamboard", "Board"), app("dev.mini.vault", "Vault"), app("dev.mini.bills", "Bills"), app("dev.mini.schedule", "Schedule", false)] as never;
  act(() => { render(h(BringPage as never, { navigate, openApp: vi.fn(), toast: vi.fn() } as never), root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearBrought(); broughtBackup.value = null; apps.value = []; vi.unstubAllGlobals(); });

const TRELLO = JSON.stringify({ cards: [{}, {}], lists: [] });

describe("what it says", () => {
  it("names each thing and the app it goes to, and opens nothing by itself", async () => {
    await drop(file("board.json", TRELLO), file("Vault/a.md"), file("Vault/b.md"));
    expect(rows().map((r) => words(r.querySelector(".bt-tx") ?? undefined))).toEqual(["Trello board, 2 cardsboard.jsonGoes to Board.", "Notes in Markdown, 2 notesVaultGoes to Notes."]);
    expect(document.activeElement?.id).toBe("bt-found");
    expect(hand).not.toHaveBeenCalled();
  });
  it("says it is not sure, with the likely apps, one that is here first", async () => {
    await drop(file("t.csv", "Name,Price\nLamp,2\n"));
    expect(words(rows()[0])).toContain("Mini is not sure what this is. It may be for Spending, Bills or Belongings.");
    button("Open in Bills");
  });
  it("warns about a password file and shows nothing of it", async () => {
    await drop(file("p.csv", "name,url,username,password\nZebra,https://zebra.example,ann,hunter2\n"));
    expect(words(rows()[0])).toContain("Saved passwords, 1 entry");
    expect(words(rows()[0])).toContain("Anyone who opens this file can read the passwords in it.");
    expect(root.innerHTML).not.toMatch(/zebra|hunter2/i);
  });
  it("names what could not be read", async () => {
    await drop(file("bad.zip", "PK"));
    expect(words(root)).toContain("1 could not be read");
    expect(words(root)).toContain("bad.zip This file is damaged");
  });
  it("says what a file nobody here reads needs", async () => {
    await drop(file("Spanish.apkg"));
    expect(words(rows()[0])).toContain("Notes in Plain Text");
    expect(rows()[0]?.querySelectorAll("button")).toHaveLength(1);
  });
});

describe("a press", () => {
  it("hands that app its files, and says so on the row", async () => {
    await drop(file("board.json", TRELLO));
    await press(button("Open in Board"));
    expect(hand).toHaveBeenCalledTimes(1);
    expect(hand.mock.calls[0]?.[0]).toBe("dev.mini.teamboard");
    expect(handed()).toEqual(["board.json"]);
    expect(words(rows()[0])).toContain("Opened in Board. Finish it there.");
    button("Open again");
  });
  it("shows why an app did not take them", async () => {
    hand.mockResolvedValueOnce({ ok: false, reason: "You can only look at this board." });
    await drop(file("board.json", TRELLO));
    await press(button("Open in Board"));
    expect(words(rows()[0]?.querySelector('[role="alert"]') ?? undefined)).toBe("You can only look at this board.");
  });
  it("gives each app its own part of a ZIP", async () => {
    await drop(file("takeout.zip", zipFile([["Takeout/Keep/a.json", JSON.stringify({ textContent: "Milk", isTrashed: false })], ["Takeout/Tasks/Tasks.json", JSON.stringify({ kind: "tasks#taskLists", items: [{ title: "Home", items: [{ title: "a" }] }] })]])));
    expect(rows()).toHaveLength(2);
    await press(button("Open in Board"));
    expect(handed()).toEqual(["Takeout/Tasks/Tasks.json"]);
  });
  it("leads to the Library for an app that is not here or is turned off, and installs nothing", async () => {
    await drop(file("cards.txt", "a\tb\nc\td\ne\tf\n"), file("c.ics", "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"));
    expect(words(rows()[0])).toContain("Goes to Flashcards, which is not installed.");
    await press(button("Open Library", rows()[0]));
    expect(navigate).toHaveBeenLastCalledWith("library", { tab: "apps", show: "dev.mini.flashcards" });
    expect(words(rows()[1])).toContain("Goes to Schedule, which is turned off.");
    await press(button("Open Library", rows()[1]));
    expect(navigate).toHaveBeenLastCalledWith("library", { appId: "dev.mini.schedule" });
    expect(hand).not.toHaveBeenCalled();
  });
  it("takes a backup of Mini to Settings, where it is opened", async () => {
    await drop(file("mini-backup-2026-12-24.minibackup"));
    await press(button("Open in Settings"));
    expect(route.value).toBe("settings/privacy");
    expect(takeBackup()?.name).toBe("mini-backup-2026-12-24.minibackup");
    expect(takeBackup()).toBeNull();
  });
  it("clears the list", async () => {
    await drop(file("a.md"));
    await press(button("Clear the list"));
    expect(rows()).toHaveLength(0);
    button("How to get your things out of another app");
  });
});
