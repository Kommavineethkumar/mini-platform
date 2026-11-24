// @vitest-environment happy-dom
// The Keyboard shortcuts sheet, rendered for real from the key table: a row per binding with keys, in its group, each key as
// the platform writes it. Nothing in the sheet is written by hand, so a binding added to the table shows up on its own.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { PlatformKind } from "@mini/kit";
import { BINDINGS, shownKeys, type CommandId, type KeyBinding } from "../src/keys";
import { Shortcuts } from "../src/Shortcuts";

const host = document.createElement("div");
document.body.append(host);
const added: KeyBinding[] = [];
afterEach(() => {
  render(null, host);
  // Put the table back as it was if a case added a binding to it.
  const table = BINDINGS as KeyBinding[];
  for (const b of added.splice(0)) table.splice(table.indexOf(b), 1);
});

const mount = async (platform: PlatformKind) => { await act(async () => { render(<Shortcuts onClose={vi.fn()} platform={platform} />, host); }); };
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Keyboard shortcuts"]')!;
/** Each group's heading and its rows: the row's text before its keys, and its keys one by one. */
const sections = () => [...sheet().querySelectorAll("section")].map((s) => ({
  group: s.querySelector("h3")?.textContent,
  rows: [...s.querySelectorAll("dl > div")].map((r) => ({ label: r.querySelector("dt")!.textContent, keys: [...r.querySelectorAll("dd .kbd")].map((k) => k.textContent) })),
}));
const row = (label: string) => sections().flatMap((s) => s.rows).find((r) => r.label === label);

describe("shownKeys", () => {
  it("writes a command's keys as each platform does", () => {
    const want: [CommandId, string[], string[]][] = [
      ["next", ["N", "]", "→"], ["N", "]", "→"]],
      ["sizeUp", ["+", "="], ["+", "="]],
      ["rotateRight", ["⇧R"], ["Shift+R"]],
      ["escape", ["Esc"], ["Esc"]],
      ["find", ["⌘F"], ["Ctrl+F"]],
    ];
    for (const [id, mac, windows] of want) {
      expect(shownKeys(id, "mac"), id).toEqual(mac);
      expect(shownKeys(id, "windows"), id).toEqual(windows);
    }
    expect(shownKeys("saveCopy", "mac")).toEqual([]);
  });
});

describe("Keyboard shortcuts sheet", () => {
  it("is a sheet titled Keyboard shortcuts", async () => {
    await mount("mac");
    expect(sheet()).toBeTruthy();
    expect(sheet().querySelector(".tt")?.textContent).toBe("Keyboard shortcuts");
  });

  it("has one row per binding with keys, each key one Kbd, and none for a binding without keys", async () => {
    await mount("mac");
    const rows = sections().flatMap((s) => s.rows);
    expect(rows.length).toBe(BINDINGS.filter((b) => b.keys.length > 0).length);
    expect(row("Rotate left")).toBeUndefined();
    expect(row("Save a copy")).toBeUndefined();
    expect(row("Next page")?.keys).toEqual(["N", "]", "→"]);
    expect(row("Properties")?.keys).toEqual(["⌘I"]);
  });

  it("puts the groups in order, each with its rows in the table's order", async () => {
    await mount("windows");
    const got = sections();
    expect(got.map((s) => s.group)).toEqual(["Navigate", "View", "Find", "Tools"]);
    for (const s of got) {
      const want = BINDINGS.filter((b) => b.group === s.group && b.keys.length > 0);
      expect(s.rows.map((r) => r.keys), s.group).toEqual(want.map((b) => shownKeys(b.id, "windows")));
      expect(s.rows.map((r) => r.label), s.group).toEqual(want.map((b) => (b.view === "page" ? `${b.label} Page view` : b.label)));
    }
  });

  it("writes Find in PDF's chord as the platform does", async () => {
    await mount("mac");
    expect(row("Find in PDF")?.keys).toEqual(["⌘F"]);
    await mount("windows");
    expect(row("Find in PDF")?.keys).toEqual(["Ctrl+F"]);
  });

  it("marks a page-only binding with Page view, and only those", async () => {
    await mount("mac");
    expect(row("Reset zoom Page view")?.keys).toEqual(["0"]);
    expect(row("Rotate right Page view")?.keys).toEqual(["⇧R"]);
    expect(row("Line spacing")?.keys).toEqual(["L"]);
    const marked = [...sheet().querySelectorAll(".shortcut-note")].map((n) => n.textContent);
    expect(marked.length).toBe(BINDINGS.filter((b) => b.view === "page" && b.keys.length > 0).length);
    expect(new Set(marked)).toEqual(new Set(["Page view"]));
  });

  it("shows a binding added to the table without any other change", async () => {
    const extra: KeyBinding = { id: "addedForTest" as CommandId, keys: ["Mod+Shift+k"], label: "A command added later", group: "Find" };
    (BINDINGS as KeyBinding[]).push(extra);
    added.push(extra);
    await mount("mac");
    const find = sections().find((s) => s.group === "Find")!;
    expect(find.rows.at(-1)).toEqual({ label: "A command added later", keys: ["⇧⌘K"] });
  });
});
