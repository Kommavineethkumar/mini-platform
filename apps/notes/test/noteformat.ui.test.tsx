// @vitest-environment happy-dom
// "Format the words you choose" (labs) in the Notes view: off, on and flipped while open, when the bar comes and goes, its
// buttons, the keys, the link field, "Turn into", and the times the text is not the person's to change.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.cbs.add(cb); return () => mocks.cbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { FormatBar } from "../src/format/FormatBar";
import { parse, seen, letters, BOLD } from "../src/format/parse";
import { Markdown } from "../src/markdown";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const NOTE = "# Open studio\n\nMaya looks after the guest list.\nTheo the lights.\n\n| Item | Who |\n| --- | --- |\n| Bread | Theo |\n\n`npm start` runs it";
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(4); };
const start = async (on = true, more: Record<string, unknown> = {}) => {
  mocks.settings = { ...(on ? { labsFormat: true } : {}), ...more };
  mocks.api.list.mockResolvedValue([
    { id: "n_1", text: NOTE, title: "Open studio", pinned: false, createdAt: 1, updatedAt: 5 },
    { id: "n_2", text: "Floor plan\n", title: "Floor plan", pinned: false, createdAt: 1, updatedAt: 4 }, { id: "n_3", text: "Guest list\n", title: "Guest list", pinned: false, createdAt: 1, updatedAt: 3 },
  ]);
  await act(async () => { render(<App />, host); }); await tick();
};
const flip = async (on: boolean) => { mocks.settings = { labsFormat: on }; await act(async () => { for (const cb of [...mocks.cbs]) cb(mocks.settings); }); await tick(); };
const box = (): HTMLTextAreaElement => { const ta = host.querySelector("textarea"); if (!ta) throw new Error("no note is open"); return ta; };
const select = (from: number, to: number) => { const ta = box(); ta.focus(); ta.setSelectionRange(from, to); document.dispatchEvent(new Event("selectionchange")); };
/** Drag over `words` with the pointer and let go. */
const drag = async (words: string) => {
  const ta = box(), i = ta.value.indexOf(words);
  await act(async () => { ta.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); select(i, i + words.length); });
  const during = bar();
  await act(async () => { window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
  await wait(10);
  return during;
};
const caret = async (words: string, after = 1) => { const i = box().value.indexOf(words) + after; await act(async () => { select(i, i); }); await tick(); };
const key = async (k: string, more: KeyboardEventInit = {}, at: Element = box()) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); await act(async () => { at.dispatchEvent(e); }); await tick(); return e.defaultPrevented; };
const mod = (k: string, more: KeyboardEventInit = {}) => key(k, { ctrlKey: true, ...more });
const bar = () => document.querySelector<HTMLElement>(".format-bar");
const buttons = () => [...(bar()?.querySelectorAll("button") ?? [])];
const nameOf = (b: Element) => b.getAttribute("aria-label") ?? b.querySelector(".t")?.textContent ?? b.textContent ?? "";
const press = async (name: string) => { const b = [...document.querySelectorAll<HTMLElement>(".format-bar button, .format-bar [role=option], [role=menuitem]")].find((x) => nameOf(x) === name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await tick(); };
const pressed = () => buttons().filter((b) => b.getAttribute("aria-pressed") === "true").map(nameOf);
const chosen = () => { const ta = box(); return ta.value.slice(ta.selectionStart, ta.selectionEnd); };
const field = () => { const f = bar()?.querySelector("input"); if (!f) throw new Error("no link field"); return f; };
const type = async (words: string) => { await act(async () => { const f = field(); f.value = words; f.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick(); };
const said = () => [...host.querySelectorAll('.panes [role="status"]')].map((e) => e.textContent).join("");

beforeEach(() => { vi.clearAllMocks(); mocks.api.update.mockImplementation(async (id: string, p: object) => ({ id, text: NOTE, title: "Open studio", pinned: false, createdAt: 1, updatedAt: 9, ...p })); });
afterEach(() => { render(null, host); });

describe("the switch", () => {
  it("off: no bar, and the keys are left alone", async () => {
    await start(false); await drag("guest list"); await wait(250);
    expect(bar()).toBeNull();
    expect(await mod("b")).toBe(false);
    expect(box().value).toBe(NOTE);
  });
  it("flipped while words are chosen: the text and the selection stay", async () => {
    await start(false); await drag("guest list");
    await flip(true); await drag("guest list");
    expect(bar()).not.toBeNull();
    await flip(false);
    expect(bar()).toBeNull();
    expect(await mod("b")).toBe(false);
    expect(chosen()).toBe("guest list");
  });
});

describe("when the bar is there", () => {
  it("after the drag, not during it; gone with the selection", async () => {
    await start();
    expect(await drag("guest list")).toBeNull();
    expect(bar()?.getAttribute("role")).toBe("toolbar");
    expect(buttons().map(nameOf)).toEqual(["Bold", "Italic", "Strikethrough", "Code", "Link", "Turn into"]);
    expect(said()).toContain("goes to the format buttons");
    await caret("Theo");
    expect(bar()).toBeNull();
  });
  it("after the keys have rested, and for ones the person pressed only", async () => {
    await start();
    await act(async () => { select(15, 19); }); await wait(260);
    expect(bar()).toBeNull();
    await key("ArrowRight", { shiftKey: true }); await act(async () => { select(15, 20); }); await tick();
    expect(bar()).toBeNull();
    await wait(260);
    expect(bar()).not.toBeNull();
  });
  it("Escape puts it away until something else is chosen, and does not leave the text", async () => {
    await start(); await drag("guest list");
    expect(await key("Escape")).toBe(true);
    expect(bar()).toBeNull();
    expect(chosen()).toBe("guest list");
    await act(async () => { document.dispatchEvent(new Event("selectionchange")); }); await wait(260);
    expect(bar()).toBeNull();
    expect(await key("Escape")).toBe(false);
    await drag("Theo");
    expect(bar()).not.toBeNull();
  });
  it("in code only Code; in a table no Turn into; nothing for a line across the page", async () => {
    await start(); await drag("start");
    expect(buttons().map(nameOf)).toEqual(["Code"]);
    expect(pressed()).toEqual(["Code"]);
    await drag("Bread");
    expect(buttons().map(nameOf)).toEqual(["Bold", "Italic", "Strikethrough", "Code", "Link"]);
    await drag("| --- |");
    expect(bar()).toBeNull();
  });
  it("the bar takes Escape and Alt+F10 before the table's own buttons do", async () => {
    await start(true, { labsNoteTables: true }); await drag("Bread");
    expect(document.querySelector(".table-bar")).not.toBeNull();
    await key("F10", { altKey: true });
    expect(bar()?.contains(document.activeElement)).toBe(true);
    await key("Escape", {}, document.activeElement ?? box());
    expect(document.activeElement).toBe(box());
    await key("Escape");
    expect(bar()).toBeNull();
    expect(document.querySelector(".table-bar")).not.toBeNull();
    // Tab chooses the next cell: the bar goes from the last one, and none jumps up at this one.
    await drag("Bread"); expect(bar()).not.toBeNull();
    await key("Tab"); await act(async () => { document.dispatchEvent(new Event("selectionchange")); }); await wait(260);
    expect(chosen()).toBe("Theo");
    expect(bar()).toBeNull();
  });
  it.each([[{ readOnly: true }], [{ disabled: true }]])("not where the text cannot change (%o)", async (how) => {
    await start(); const ta = box(); Object.assign(ta, how);
    await drag("guest list");
    expect(bar()).toBeNull();
    expect(await mod("b")).toBe(false);
  });
  it("blocked: nothing shows and nothing is listened to", async () => {
    const ta = document.createElement("textarea"); ta.value = "one two"; document.body.append(ta);
    const own = document.createElement("div"); document.body.append(own);
    await act(async () => { render(<FormatBar taRef={{ current: ta }} text={ta.value} notes={[]} noteId="n" blocked />, own); });
    const e = new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true });
    ta.setSelectionRange(0, 3); ta.dispatchEvent(e);
    expect([e.defaultPrevented, ta.value, bar()]).toEqual([false, "one two", null]);
    render(null, own); own.remove(); ta.remove();
  });
});

describe("the buttons and the keys", () => {
  it("more lines than a text box takes at once: it says so and changes nothing", async () => {
    await start(); const ta = box(), long = "a line\n".repeat(1100);
    await act(async () => { ta.value = long; ta.dispatchEvent(new InputEvent("input", { bubbles: true })); });
    await drag(long.trimEnd());
    expect([bar()?.textContent, buttons().length]).toEqual(["Choose up to 1,000 lines to format them.", 0]);
    await mod("b");
    expect(ta.value).toBe(long);
  });
  it("bold goes on and off, the words stay chosen, and the bar stays with them", async () => {
    await start(); await drag("guest list");
    await press("Bold");
    expect(box().value).toContain("after the **guest list**.");
    expect([chosen(), pressed(), said()]).toEqual(["guest list", ["Bold"], "Bold on."]);
    await press("Bold");
    expect(box().value).toBe(NOTE);
    expect([chosen(), pressed(), said()]).toEqual(["guest list", [], "Bold off."]);
  });
  it("the keys do the same, with a bar or without one", async () => {
    await start(); await drag("guest list");
    expect(await mod("b")).toBe(true);
    await mod("i"); await mod("X", { shiftKey: true });
    expect(box().value).toContain("**~~_guest list_~~**");
    expect(pressed()).toEqual(["Bold", "Italic", "Strikethrough"]);
    await caret("lights", 3); await mod("и", { code: "KeyB" });
    expect(box().value).toContain("the **lights**.");
    expect([box().selectionStart, box().selectionEnd]).toEqual([box().value.indexOf("lights") + 3, box().value.indexOf("lights") + 3]);
    await mod("*", { shiftKey: true, code: "Digit8" });
    expect(box().value).toContain("\n- Theo the **lights**.");
  });
  it("other keys, other modifiers and a composing keyboard are left alone", async () => {
    await start(); await drag("guest list");
    for (const e of [{ key: "k", ctrlKey: true }, { key: "b", ctrlKey: true, altKey: true }, { key: "b", metaKey: true }, { key: "b", ctrlKey: true, isComposing: true }, { key: "b" }]) expect(await key(e.key, e)).toBe(false);
    expect(box().value).toBe(NOTE);
  });
  it("the arrows go through the bar and Escape gives the words back", async () => {
    await start(); await drag("guest list"); await key("F10", { altKey: true });
    const at = () => nameOf(document.activeElement ?? document.body);
    expect(at()).toBe("Bold");
    await key("ArrowRight", {}, document.activeElement ?? box()); expect(at()).toBe("Italic");
    await key("End", {}, document.activeElement ?? box()); expect(at()).toBe("Turn into");
    await key("Escape", {}, document.activeElement ?? box());
    expect([document.activeElement, chosen()]).toEqual([box(), "guest list"]);
  });
  it("Turn into: what the line is has the check, another choice changes it", async () => {
    await start(); await drag("Maya looks after the guest list.\nTheo");
    await press("Turn into");
    expect(document.querySelector("[role=menuitem].sel .t")?.textContent).toBe("Plain text");
    await press("To-do list");
    expect(box().value).toContain("\n- [ ] Maya looks after the guest list.\n- [ ] Theo the lights.\n");
    expect([chosen(), said()]).toEqual(["Maya looks after the guest list.\n- [ ] Theo", "To-do list."]);
  });
});

describe("a link", () => {
  it("asks where to, and puts it on the words", async () => {
    await start(); await drag("guest list"); await press("Link");
    expect(bar()?.getAttribute("role")).toBe("dialog");
    expect(document.activeElement).toBe(field());
    // A note of that name is there already: one Enter links to it.
    expect(field().value).toBe("guest list");
    await type("example.com/list"); await key("Enter", {}, field());
    expect(box().value).toContain("[guest list](https://example.com/list)");
    expect([chosen(), pressed(), document.activeElement]).toEqual(["guest list", ["Link"], box()]);
  });
  it("finds a note by its title, with the arrows and with Enter", async () => {
    await start(); await drag("lights"); await mod("u");
    expect(field().value).toBe("");
    await type("l");
    expect([...document.querySelectorAll(".format-notes .t")].map((x) => x.textContent)).toEqual(["Guest list", "Floor plan"]);
    await key("ArrowDown", {}, field());
    expect(field().getAttribute("aria-activedescendant")).toBe("format-notes-1");
    await key("Enter", {}, field());
    expect(box().value).toContain("the [[Floor plan|lights]].");
    await press("Link"); expect(field().value).toBe("Floor plan");
    await press("Remove");
    expect(box().value).toBe(NOTE);
    expect(chosen()).toBe("lights");
  });
  it("says what it needs when it cannot tell, and Escape gives everything back", async () => {
    await start(); await drag("lights"); await press("Link");
    await type("nowhere in particular"); await key("Enter", {}, field());
    expect(bar()?.querySelector("[role=alert]")?.textContent).toBe("Type an address like example.com, or the title of a note.");
    await key("Escape", {}, field());
    expect([box().value, chosen(), document.activeElement]).toEqual([NOTE, "lights", box()]);
    expect(bar()?.getAttribute("role")).toBe("toolbar");
  });
  it("a note that changed meanwhile is not written over", async () => {
    await start(); await drag("lights"); await press("Link"); await type("example.com");
    const ta = box(); await act(async () => { ta.value = `${NOTE} more`; ta.dispatchEvent(new InputEvent("input", { bubbles: true })); });
    await key("Enter", {}, field());
    expect(ta.value).toBe(`${NOTE} more`);
    expect(said()).toContain("nothing was linked");
  });
  it("from the caret it goes on the word, and writing goes on after it", async () => {
    await start(); await caret("lights", 2); await mod("u");
    await type("example.com"); await key("Enter", {}, field());
    const at = box().value.indexOf("example.com)") + "example.com)".length;
    expect(box().value).toContain("[lights](https://example.com)");
    expect([box().selectionStart, box().selectionEnd, bar()]).toEqual([at, at, null]);
  });
});

describe("what the bar reads is what the preview draws", () => {
  it.each([
    "a **b _c_ d** e", "*a ~~b~~* __c__ d_e_f _g_", "see [the **big** plan](https://a.b) and [[Note|it]] or [[Other]]", "`a **b**` #tag https://a.b/c, 2 * 3 * 4", "**a** *b* ***c*** ~~d~~", "‏سلام **عليكم** 🎉 _é_",
  ])("%s", (line) => {
    const el = document.createElement("div"), read = parse(line);
    act(() => { render(<Markdown text={line} />, el); });
    expect(el.textContent).toBe(seen(line, read.leaves).words);
    const bold = letters(line, read.leaves).filter((l) => l.bits & BOLD).map((l) => l.char).join("");
    expect([...el.querySelectorAll("strong")].map((s) => s.textContent).join("").replace(/\s/g, "")).toBe(bold);
  });
});
