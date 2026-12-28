// @vitest-environment happy-dom
// Looking at a linked note (part of "How your notes connect") in the Notes view: off, the ways in and out, what the card holds,
// a chain, a to-do ticked with Undo, a missing note, view only words, and a switch or a note that goes while it is open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number };
const mocks = vi.hoisted(() => ({
  db: [] as Row[], settings: {} as Record<string, unknown>, ws: "local:ws_1", cbs: new Map<string, Set<(v: unknown) => void>>(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), search: vi.fn(async () => [] as unknown[]), create: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return { workspace: mocks.ws }; }, get settings() { return mocks.settings; }, view: { params: {}, slot: "pane" },
    kv: { get: async () => null, set: async () => {}, list: async () => [] },
    on: (name: string, cb: (v: unknown) => void) => { const s = mocks.cbs.get(name) ?? new Set(); s.add(cb); mocks.cbs.set(name, s); return () => s.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, updateSettings: vi.fn(),
  },
}));
import { App } from "../src/App";
import { LinkPeek, type LinkPeekProps } from "../src/connections/LinkPeek";
import type { NoteView } from "../src/core";
import { modKey } from "@mini/kit";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
// Nothing is laid out here: a link is said to be a line of text near the top of a window with room under it.
const real = Element.prototype.getBoundingClientRect;
Element.prototype.getBoundingClientRect = function () { return this.classList.contains("md-wiki") ? { left: 100, top: 100, right: 180, bottom: 120, width: 80, height: 20, x: 100, y: 100, toJSON() {} } as DOMRect : real.call(this); };
Object.defineProperty(HTMLTextAreaElement.prototype, "clientHeight", { configurable: true, get: () => 400 });

const host = document.createElement("div");
document.body.append(host);
const wait = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const until = async (ok: () => unknown) => { for (let i = 0; i < 100 && !ok(); i++) await wait(20); expect(ok()).toBeTruthy(); };
const note = (id: string, text: string, updatedAt: number): Row => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^# /, "") || "Untitled", pinned: false, createdAt: 1, updatedAt });
const flip = async (on: boolean) => { mocks.settings = { labsConnections: on }; await act(async () => { for (const cb of [...(mocks.cbs.get("settings") ?? [])]) cb(mocks.settings); }); await wait(); };
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const card = () => $(".link-peek"), name = () => $(".link-peek h3")?.textContent;
const link = (words: string) => { const l = [...document.querySelectorAll<HTMLElement>(".preview .md-wiki")].find((e) => e.textContent === words); if (!l) throw new Error(`no link ${words}`); return l; };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await wait(); };
const button = (words: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent === words);
const row = (title: string) => [...host.querySelectorAll(".item")].find((i) => i.querySelector(".title")?.textContent === title);
const key = async (el: Element, k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); await act(async () => { el.dispatchEvent(e); }); await wait(); return e; };
let step = 0;
const point = async (el: Element, init: Record<string, unknown> = {}) => { step++; await act(async () => { const e = new MouseEvent("pointermove", { bubbles: true, clientX: step, clientY: step }); Object.assign(e, { pointerType: "mouse" }, init); el.dispatchEvent(e); }); };
const text = (id: string) => mocks.db.find((n) => n.id === id)?.text;
const start = async (on = true, mode = "Preview") => {
  mocks.settings = on ? { labsConnections: true } : {};
  await act(async () => { render(<App />, host); }); await wait();
  await press(row("Offsite")); await press(button(mode, host));
  // The card's code comes after the switch is seen.
  await wait(30);
};
const hold = async (words: string) => { link(words).focus(); await key(link(words), " "); await until(card); };

beforeEach(() => {
  vi.clearAllMocks(); mocks.cbs.clear(); mocks.ws = "local:ws_1";
  mocks.db = [
    note("n_off", "# Offsite\nBring the [[Packing list]], ask the [[Caterer]] and read [[House#Rules|the rules]]. Later: [[Coach]].", 50),
    note("n_pack", "# Packing list\n#travel\n- [ ] Coats\n- [x] Leads\n\nSee [[House]].", 30), note("n_food", "# Caterer\nCooks for twelve.", 40),
    note("n_food_old", "# caterer\nCooked for ten.", 4), note("n_house", "# House\nSix rooms.\n## Rules\nNo shoes.\n\nCall the [[Caterer]].", 20),
  ];
  mocks.api.list.mockImplementation(async () => [...mocks.db].sort((a, b) => b.updatedAt - a.updatedAt));
  mocks.api.get.mockImplementation(async (id: string) => { const n = mocks.db.find((x) => x.id === id); if (!n) throw new Error(`No note with id ${id}`); return n; });
  mocks.api.update.mockImplementation(async (id: string, patch: { text?: string }, _ws: unknown, expected?: number) => {
    const n = mocks.db.find((x) => x.id === id);
    if (!n) throw new Error(`No note with id ${id}`);
    if (expected !== undefined && expected !== n.updatedAt) throw new Error("That note changed since, so it was left as it is.");
    const next = note(id, patch.text ?? n.text, n.updatedAt + 100);
    mocks.db = mocks.db.map((x) => (x.id === id ? next : x));
    return next;
  });
});
afterEach(async () => { await act(async () => { render(null, host); }); document.body.focus(); });

describe("off", () => {
  it("draws nothing, answers no key, and leaves the links as they are", async () => {
    await start(false);
    await point(link("Packing list")); await wait(800);
    expect(card()).toBeNull(); expect((await key(link("Packing list"), " ")).defaultPrevented).toBe(false); expect(card()).toBeNull();
    expect(link("Packing list").title).toBe("Open “Packing list”"); expect(link("Packing list").hasAttribute("aria-description")).toBe(false);
  });
  it("switched off while a card is open: it goes, and the links are as they were", async () => {
    await start(); await hold("Packing list"); await flip(false);
    expect(card()).toBeNull(); expect(link("Packing list").hasAttribute("aria-description")).toBe(false);
  });
});

describe("resting on a link", () => {
  it("shows the note after a moment without taking the keyboard, stays under the pointer, and goes", async () => {
    await start(); const at = document.activeElement;
    await point(link("Caterer")); await wait(300); expect(card()).toBeNull(); expect(link("Caterer").title).toBe("");
    await until(card);
    expect(name()).toBe("Caterer"); expect(card()?.textContent).toContain("Cooks for twelve."); expect(card()?.getAttribute("role")).toBe("group"); expect(document.activeElement).toBe(at);
    await point(must($(".link-peek .peek-text"))); await act(async () => { card()?.dispatchEvent(new MouseEvent("pointerenter")); }); await wait(300); expect(card()).not.toBeNull();
    await act(async () => { card()?.dispatchEvent(new MouseEvent("pointerleave")); }); await until(() => !card());
    expect(link("Caterer").title).toBe("Open “Caterer”");
  });
  it("does not come for a pointer that did not move, while typing or scrolling, or with a button down", async () => {
    await start();
    await act(async () => { link("Caterer").dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); }); await wait(750); expect(card()).toBeNull();
    await point(link("Caterer")); await wait(200); await key(document.body, "a"); await wait(700); expect(card()).toBeNull();
    await point(document.body); await point(link("Caterer")); await wait(200); await act(async () => { $(".preview")?.dispatchEvent(new Event("scroll")); }); await wait(700); expect(card()).toBeNull();
    await point(document.body); await point(link("Caterer"), { buttons: 1 }); await wait(700); expect(card()).toBeNull();
  });
});

describe("asked for", () => {
  it("Space on a link: the keyboard goes in, Escape brings it back, Enter opens the note", async () => {
    await start(); await hold("Packing list");
    expect(card()?.getAttribute("role")).toBe("dialog"); expect(document.getElementById(card()?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Packing list");
    expect(document.activeElement).toBe($(".link-peek .peek-text")); expect($(".link-peek .peek-name")?.textContent).toContain("#travel");
    expect(link("Packing list").getAttribute("aria-description")).toBe("Press Space to look at it here");
    await key(must(document.activeElement), "Escape"); expect(card()).toBeNull(); expect(document.activeElement).toBe(link("Packing list")); expect($(".preview h1")?.textContent).toBe("Offsite");
    await hold("Packing list"); await key(must(document.activeElement), "Enter"); await until(() => $(".preview h1")?.textContent === "Packing list"); expect(card()).toBeNull();
  });
  it("the key in the text box: only with the caret in a link, and the caret stays", async () => {
    await start(true, "Write");
    const ta = must($<HTMLTextAreaElement>("textarea.body")), mod = { altKey: true };
    ta.focus(); ta.setSelectionRange(3, 3);
    expect((await key(ta, "Enter", mod)).defaultPrevented).toBe(false); expect(card()).toBeNull();
    const at = ta.value.indexOf("Caterer") + 2; ta.setSelectionRange(at, at); const before = ta.value;
    expect((await key(ta, "Enter", mod)).defaultPrevented).toBe(true); await until(card); expect(name()).toBe("Caterer");
    await key(must(document.activeElement), "Escape");
    expect(document.activeElement).toBe(ta); expect(ta.selectionStart).toBe(at); expect(ta.value).toBe(before);
  });
  it("a link that names a heading shows its note; a press beside the card closes it", async () => {
    await start(); await hold("the rules"); expect(name()).toBe("House"); expect($(".link-peek h2")?.textContent).toBe("Rules");
    await act(async () => { document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); }); await wait(); expect(card()).toBeNull();
  });
  it("reads on through links, and Back, while the open note stays", async () => {
    await start(); await hold("Packing list");
    await press(button("House", must(card()))); expect(name()).toBe("House"); expect(card()?.contains(document.activeElement)).toBe(true);
    await press(button("Caterer", must(card()))); expect(name()).toBe("Caterer"); expect($('.link-peek .sr-only[role="status"]')?.textContent).toBe("Showing “Caterer”.");
    await press($('.link-peek [aria-label="Back to “House”"]')); await press($('.link-peek [aria-label="Back to “Packing list”"]'));
    expect(name()).toBe("Packing list"); expect($('.link-peek [aria-label^="Back to"]')).toBeNull(); expect($(".preview h1")?.textContent).toBe("Offsite");
  });
  it("goes when another note is opened or the workspace changes", async () => {
    await start(); await hold("Packing list"); await press(row("House")); expect(card()).toBeNull();
  });
});

describe("a to-do in the card", () => {
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>(".link-peek input[type=checkbox]")];
  it("is ticked in its own note, with Undo", async () => {
    await start(); await hold("Packing list"); await press(boxes()[0]);
    await until(() => text("n_pack")?.includes("- [x] Coats")); await until(() => boxes()[0]?.checked);
    expect($(".links-notice p")?.textContent).toBe("Ticked “Coats” in “Packing list”."); expect(text("n_off")).toContain("Bring the");
    await key(must($(".link-peek .peek-text")), "z", modKey() === "⌘" ? { metaKey: true } : { ctrlKey: true });
    await until(() => text("n_pack")?.includes("- [ ] Coats"));
  });
  it("is found by its words in a newer version, and left alone when it is not there any more", async () => {
    await start(); await hold("Packing list");
    mocks.db = mocks.db.map((n) => (n.id === "n_pack" ? note("n_pack", "# Packing list\nnew line\n- [ ] Hats\n- [ ] Coats", 60) : n));
    await press(boxes()[0]); await until(() => text("n_pack") === "# Packing list\nnew line\n- [ ] Hats\n- [x] Coats");
    mocks.db = mocks.db.map((n) => (n.id === "n_pack" ? note("n_pack", "# Packing list\nall gone", 900) : n));
    await press(boxes()[0]); await until(() => $(".links-notice p")?.textContent?.includes("different now")); expect(text("n_pack")).toBe("# Packing list\nall gone");
  });
});

describe("older linked note ownership (synthetic projection only)", () => {
  const rowOf = (id: string, words: string, at: number): NoteView => ({ ...note(id, words, at), kind: "note" });
  const setup = (find: LinkPeekProps["find"]) => {
    const controls = { here: "one", openId: "from", taRef: { current: null }, composing: () => false, onOpen: vi.fn(), onMake: vi.fn(), onTick: vi.fn(), onUndo: vi.fn() };
    const draw = async (notes: readonly NoteView[], lookup: LinkPeekProps["find"] | null = find) => {
      await act(async () => { render(<div class="preview"><button class="md-wiki" type="button" data-to="Coach">Coach</button><LinkPeek {...controls} notes={notes} find={lookup ?? undefined} /></div>, host); });
      await wait();
    };
    return { draw, controls };
  };
  it("the current row supersedes an older title lookup and the old words do not come back", async () => {
    const old = rowOf("coach", "# Coach\nEarlier fictional words.", 1);
    const find = vi.fn(async () => old), { draw, controls } = setup(find);
    await draw([]); await hold("Coach"); await until(() => card()?.textContent?.includes("Earlier fictional words."));
    expect(find).toHaveBeenCalledTimes(1);
    await draw([rowOf("coach", "# Coach\nNewer fictional words.", 2)]);
    expect(card()?.textContent).toContain("Newer fictional words."); expect(card()?.textContent).not.toContain("Earlier fictional words.");
    await draw([rowOf("coach", "# Guide\nOnly the current title.", 3)]);
    expect(card()?.textContent).toContain("The earlier result is no longer current.");
    expect(card()?.textContent).not.toContain("Earlier fictional words."); expect(button("Open")).toBeUndefined(); expect(button("Create it")).toBeUndefined();
    await draw([]);
    expect(card()?.textContent).not.toContain("Earlier fictional words."); expect(button("Open")).toBeUndefined(); expect(button("Create it")).toBeUndefined();
    expect(find).toHaveBeenCalledTimes(1);
    expect(controls.onOpen).not.toHaveBeenCalled(); expect(controls.onMake).not.toHaveBeenCalled(); expect(controls.onTick).not.toHaveBeenCalled(); expect(controls.onUndo).not.toHaveBeenCalled();
  });
  it("when lookup is no longer offered, a formerly looked-up note no longer supplies the card", async () => {
    const find = vi.fn(async () => rowOf("coach", "# Coach\nOlder fictional words.", 1)), { draw, controls } = setup(find);
    await draw([]); await hold("Coach"); await until(() => card()?.textContent?.includes("Older fictional words."));
    await draw([rowOf("guide", "# Guide\nCurrent fictional list.", 2)], null);
    expect(card()?.textContent).toContain("No note has this title yet.");
    expect(card()?.textContent).not.toContain("Older fictional words."); expect(button("Open")).toBeUndefined();
    expect(find).toHaveBeenCalledTimes(1);
    expect(controls.onOpen).not.toHaveBeenCalled(); expect(controls.onMake).not.toHaveBeenCalled(); expect(controls.onTick).not.toHaveBeenCalled(); expect(controls.onUndo).not.toHaveBeenCalled();
  });
});

describe("a missing note", () => {
  it("is said, and Create it asks what pressing the link asks", async () => {
    await start(); await hold("Coach"); expect(card()?.textContent).toContain("No note has this title yet."); expect(document.activeElement?.textContent).toBe("Create it");
    await press(button("Create it")); expect(card()).toBeNull();
    const asked = $('[role="dialog"], [role="alertdialog"]')?.textContent; expect(asked).toContain("Coach");
  });
  it("past the listed notes it is looked for first, and a failed look is not called missing", async () => {
    mocks.db.push(...Array.from({ length: 200 }, (_, i) => note(`f${i}`, `# F ${i}`, 1)));
    mocks.api.search.mockImplementation(async () => [note("n_coach", "# Coach\nAt nine.", 1)]);
    await start(); await hold("Coach"); await until(() => card()?.textContent?.includes("At nine."));
    await key(must(document.activeElement), "Escape");
    mocks.api.search.mockImplementation(async () => { throw new Error("no"); });
    await hold("Coach"); await until(() => card()?.textContent?.includes("could not be looked for")); expect(button("Create it")).toBeUndefined();
  });
});
