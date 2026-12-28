// @vitest-environment happy-dom
// The Keyboard shortcuts sheet, rendered for real from the key table: a row per binding with keys, in its group, each key as
// the platform writes it. Nothing in the sheet is written by hand, so a binding added to the table shows up on its own.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { PlatformKind } from "@mini/kit";
import { BINDINGS, findBindings, shownKeys, spokenKeys, type CommandId, type KeyBinding } from "../src/keys";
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
  group: s.querySelector("h2")?.textContent,
  rows: [...s.querySelectorAll("dl > div")].map((r) => ({ label: r.querySelector("dt")!.textContent, keys: [...r.querySelectorAll("dd .kbd")].map((k) => k.textContent) })),
}));
const row = (label: string) => sections().flatMap((s) => s.rows).find((r) => r.label === label);
const expectedLabel = (b: KeyBinding) => (b.view ? `${b.label} ${b.view === "page" ? "Page view" : "Reading view"}` : b.label);

describe("shownKeys", () => {
  it("writes a command's keys as each platform does", () => {
    const want: [CommandId, string[], string[]][] = [
      ["next", ["N", "]", "→"], ["N", "]", "→"]],
      ["sizeUp", ["+", "=", "⌘+"], ["+", "=", "Ctrl++"]],
      ["rotateRight", ["⇧R"], ["Shift+R"]],
      ["escape", ["Esc"], ["Esc"]],
      ["find", ["⌘F", "/"], ["Ctrl+F", "/"]],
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
      expect(s.rows.map((r) => r.label), s.group).toEqual(want.map(expectedLabel));
    }
  });

  it("writes Find in PDF's chord as the platform does", async () => {
    await mount("mac");
    expect(row("Find in PDF")?.keys).toEqual(["⌘F", "/"]);
    await mount("windows");
    expect(row("Find in PDF")?.keys).toEqual(["Ctrl+F", "/"]);
  });

  it("marks a page-only binding with Page view, and only those", async () => {
    await mount("mac");
    expect(row("Reset zoom Page view")?.keys).toEqual(["0", "⌘0"]);
    expect(row("Rotate right Page view")?.keys).toEqual(["⇧R"]);
    // Line spacing shapes the reading view only, so it is marked for that view.
    expect(row("Line spacing Reading view")?.keys).toEqual(["L"]);
    const marked = [...sheet().querySelectorAll(".shortcut-note")].map((n) => n.textContent);
    expect(marked.length).toBe(BINDINGS.filter((b) => b.view && b.keys.length > 0).length);
    expect(new Set(marked)).toEqual(new Set(["Page view", "Reading view"]));
  });

  it("shows a binding added to the table without any other change", async () => {
    const extra: KeyBinding = { id: "addedForTest" as CommandId, keys: ["Mod+Shift+k"], label: "A command added later", group: "Find" };
    (BINDINGS as KeyBinding[]).push(extra);
    added.push(extra);
    await mount("mac");
    const find = sections().find((s) => s.group === "Find")!;
    expect(find.rows.at(-1)).toEqual({ label: "A command added later", keys: ["⇧⌘K"] });
  });

  it("heads each group with an h2, the sheet's title not being a heading (17c-k)", async () => {
    await mount("mac");
    expect([...sheet().querySelectorAll("section > h2")].map((h) => h.textContent)).toEqual(["Navigate", "View", "Find", "Tools"]);
    expect(sheet().querySelectorAll("h3").length).toBe(0);
  });

  it("hides each drawn key from a screen reader and says it in words beside it (17c-k)", async () => {
    for (const platform of ["mac", "windows"] as const) {
      await mount(platform);
      const shown = ["Navigate", "View", "Find", "Tools"].flatMap((g) => BINDINGS.filter((b) => b.group === g && b.keys.length > 0));
      const dds = [...sheet().querySelectorAll("dl > div > dd")];
      expect(dds.length, platform).toBe(shown.length);
      shown.forEach((b, i) => {
        const kbds = [...dds[i].querySelectorAll(".kbd")];
        expect(kbds.length, b.id).toBe(b.keys.length);
        const said = kbds.map((kbd) => {
          const hidden = kbd.closest('[aria-hidden="true"]');
          expect(hidden && dds[i].contains(hidden), `${b.id}: a hidden wrapper inside the dd`).toBe(true);
          const sr = hidden!.nextElementSibling;
          expect(sr?.classList.contains("sr-only"), `${b.id}: a .sr-only sibling`).toBe(true);
          return sr!.textContent;
        });
        expect(said, `${b.id} on ${platform}`).toEqual(spokenKeys(b.id, platform));
      });
    }
    await mount("mac");
    expect([...[...sheet().querySelectorAll("dl > div")].find((r) => r.querySelector("dt")!.textContent === "Next page")!.querySelectorAll("dd .sr-only")].map((s) => s.textContent))
      .toEqual(["N", "right bracket", "Right arrow"]);
  });
});

describe("Find a shortcut (APP-READER-12)", () => {
  const one = <T extends Element>(sel: string): T => {
    const el = sheet().querySelector<T>(sel);
    if (!el) throw new Error(`no ${sel} in the sheet`);
    return el;
  };
  const field = () => one<HTMLInputElement>('input[aria-label="Find a shortcut"]');
  const status = () => one<HTMLElement>('[role="status"]');
  const type = async (text: string) => {
    await act(async () => {
      field().value = text;
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const labels = () => sections().flatMap((s) => s.rows.map((r) => r.label));

  it("is a field at the top of the sheet, above the first group, and takes focus when the sheet opens", async () => {
    await mount("mac");
    expect(field()).toBeTruthy();
    expect(field().placeholder).toBe("Find a shortcut");
    const first = one("section");
    expect(field().compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.activeElement).toBe(field());
  });

  it("keeps only the rows the query finds, under their own group headings", async () => {
    await mount("mac");
    await type("pres");
    expect(sections()).toEqual([{ group: "View", rows: [{ label: "Present Page view", keys: ["⇧P"] }] }]);
    await type("zoom");
    expect(sections().map((s) => s.group)).toEqual(["View"]);
    expect(labels()).toEqual(["Zoom in, or larger text", "Zoom out, or smaller text", "Reset zoom Page view"]);
  });

  it("finds a binding by its key as the platform writes it", async () => {
    await mount("mac");
    await type("⌘F");
    expect(sections()).toEqual([{ group: "Find", rows: [{ label: "Find in PDF", keys: ["⌘F", "/"] }] }]);
    await mount("windows");
    await type("ctrl+f");
    expect(sections()).toEqual([{ group: "Find", rows: [{ label: "Find in PDF", keys: ["Ctrl+F", "/"] }] }]);
  });

  it("finds the same shortcut when typing its common modifier names with or without spaces", async () => {
    await mount("windows");
    for (const spelling of ["Ctrl F", "Ctrl + F", "Control+F"]) {
      await type(spelling);
      expect(labels()).toEqual(["Find in PDF"]);
    }
    await mount("mac");
    for (const spelling of ["Cmd F", "Command+F", "⌘ F"]) {
      await type(spelling);
      expect(labels()).toEqual(["Find in PDF"]);
    }
  });

  it("shows exactly the rows findBindings keeps, group by group, for any query", async () => {
    await mount("windows");
    for (const q of ["", "page", "view", "tools", "arrow", "shift", "?", "p", "nothing-like-this"]) {
      await type(q);
      const found = findBindings(q, "windows");
      const want = ["Navigate", "View", "Find", "Tools"].flatMap((g) => found.filter((b) => b.group === g));
      expect(labels(), q).toEqual(want.map(expectedLabel));
    }
  });

  it("says how many it found, and says so on screen when it found none", async () => {
    await mount("mac");
    expect(status().textContent).toBe("");
    await type("zoom");
    expect(status().textContent).toBe("3 shortcuts");
    expect(status().classList.contains("sr-only")).toBe(true);
    await type("pres");
    expect(status().textContent).toBe("1 shortcut");
    await type("  teleport ");
    expect(sheet().querySelectorAll("section").length).toBe(0);
    expect(status().textContent).toBe("No shortcut matches “teleport”.");
    expect(status().classList.contains("sr-only")).toBe(false);
  });

  it("brings every row back when the field is emptied", async () => {
    await mount("mac");
    await type("pres");
    await type("");
    expect(sections().flatMap((s) => s.rows).length).toBe(BINDINGS.filter((b) => b.keys.length > 0).length);
  });

  it("closes on Escape from the field, once the query is empty", async () => {
    const onClose = vi.fn();
    await act(async () => { render(<Shortcuts onClose={onClose} platform="mac" />, host); });
    await type("pres");
    const pressEscape = () => act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await pressEscape();
    expect(field().value).toBe("");
    expect(onClose).not.toHaveBeenCalled();
    await pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
