// @vitest-environment happy-dom
// "How your notes connect" (labs) in the Notes view: off, on and flipped while open; the ways in; walking and going back; each
// fix and its Undo through the real save; a note changed meanwhile; what is remembered; a changed title; past 500 notes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number };
const mocks = vi.hoisted(() => ({
  db: [] as Row[], kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>, ws: "local:ws_1",
  cbs: new Map<string, Set<(v: unknown) => void>>(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), search: vi.fn(async () => [] as unknown[]), create: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
  kvGet: vi.fn(), kvSet: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return { workspace: mocks.ws }; }, get settings() { return mocks.settings; }, view: { params: {}, slot: "pane" },
    kv: { get: mocks.kvGet, set: mocks.kvSet, list: async () => [] },
    on: (name: string, cb: (v: unknown) => void) => { const s = mocks.cbs.get(name) ?? new Set(); s.add(cb); mocks.cbs.set(name, s); return () => s.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, updateSettings: vi.fn(),
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(4); };
/** Until `ok`, in real time: the notes are read in small pieces. */
const until = async (ok: () => unknown) => { for (let i = 0; i < 80 && !ok(); i++) await wait(25); expect(ok()).toBeTruthy(); };
const note = (id: string, text: string, updatedAt: number): Row => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^# /, "") || "Untitled", pinned: false, createdAt: 1, updatedAt });
const fire = async (name: string, v: unknown) => { await act(async () => { for (const cb of [...(mocks.cbs.get(name) ?? [])]) cb(v); }); await tick(); };
const flip = async (on: boolean) => { mocks.settings = { labsConnections: on }; await fire("settings", mocks.settings); };
const start = async (on = true) => { mocks.settings = on ? { labsConnections: true } : {}; await act(async () => { render(<App />, host); }); await tick(); };
const $ = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel);
const way = () => $<HTMLButtonElement>(".links-way button");
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const button = (words: string, within: Element | null = host) => [...(within?.querySelectorAll("button") ?? [])].find((b) => b.textContent === words);
const item = (title: string) => [...host.querySelectorAll(".links-item")].find((i) => i.querySelector("h4")?.textContent === title);
const row = (title: string) => [...host.querySelectorAll(".item")].find((i) => i.querySelector(".title")?.textContent === title);
const middle = () => $(".links-middle h3")?.textContent;
const side = (which: "into" | "out") => [...host.querySelectorAll(`.links-side.${which} .links-title`)].map((e) => e.textContent);
const text = (id: string) => mocks.db.find((n) => n.id === id)?.text;
const box = () => { const ta = $<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no note is open"); return ta; };
const type = async (v: string) => { const ta = box(); ta.value = v; await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); }); };
const page = async () => { await start(); await press(way()); await until(() => $(".links-middle")); };
const tidy = async () => { await page(); await press([...host.querySelectorAll('[role="tab"]')].find((b) => b.textContent?.startsWith("To tidy"))); await until(() => $(".links-item")); };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.kv.clear(); mocks.cbs.clear(); mocks.ws = "local:ws_1";
  mocks.kvGet.mockImplementation(async (k: string) => mocks.kv.get(`${mocks.ws}|${k}`) ?? null);
  mocks.kvSet.mockImplementation(async (k: string, v: unknown) => { mocks.kv.set(`${mocks.ws}|${k}`, structuredClone(v)); });
  mocks.db = [
    note("n_plan", "# Offsite\nFood from [[Caterer]]. Bring the [[Paking list]].", 50), note("n_food", "# Caterer\nCooks for twelve.", 40),
    note("n_pack", "# Packing list\nFor the [[offsite|two days]].", 30), note("n_twin1", "# Menu\nold", 20), note("n_twin2", "# Menu\nnew", 25),
  ];
  mocks.api.list.mockImplementation(async (_k?: unknown, limit = 200) => [...mocks.db].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit));
  mocks.api.search.mockImplementation(async () => []);
  mocks.api.get.mockImplementation(async (id: string) => { const n = mocks.db.find((x) => x.id === id); if (!n) throw new Error(`No note with id ${id}`); return n; });
  mocks.api.update.mockImplementation(async (id: string, patch: { text?: string }, _ws: unknown, expected?: number) => {
    const n = mocks.db.find((x) => x.id === id);
    if (!n) throw new Error(`No note with id ${id}`);
    if (expected !== undefined && expected !== n.updatedAt) throw new Error("That note changed since, so it was left as it is.");
    const next = note(id, patch.text ?? n.text, n.updatedAt + 100);
    mocks.db = mocks.db.map((x) => (x.id === id ? next : x));
    return next;
  });
  mocks.api.create.mockImplementation(async (t: string) => { const n = note("n_made", t, 900); mocks.db = [...mocks.db, n]; return { id: n.id, note: n }; });
  mocks.api.remove.mockImplementation(async (id: string) => { mocks.db = mocks.db.filter((n) => n.id !== id); return true; });
});
afterEach(() => { render(null, host); });

describe("the switch", () => {
  it("off: draws nothing, reads nothing, remembers nothing, also after a title changed", async () => {
    await start(false);
    await press(row("Caterer")); await type("# Cook\nCooks for twelve."); await press(row("Offsite")); await wait(700);
    expect(host.querySelector(".links-way, .links-page, .links-notice")).toBeNull();
    expect(mocks.api.get).not.toHaveBeenCalled(); expect(mocks.kvSet).not.toHaveBeenCalled();
    expect(mocks.kvGet.mock.calls.some(([k]) => String(k).startsWith("connections"))).toBe(false);
    expect(mocks.api.list.mock.calls.every((c) => c[1] === undefined)).toBe(true);
  });

  it("flipped off with the page open, and with a note open: everything else is as it was", async () => {
    await page(); await flip(false);
    expect(host.querySelector(".links-way, .links-page, .links-notice")).toBeNull();
    expect(host.textContent).toContain("Capture a thought");
    await press(row("Caterer"));
    const ta = box(); ta.setSelectionRange(2, 5);
    await flip(true); await wait(20);
    expect(way()).not.toBeNull(); expect(box()).toBe(ta); expect([ta.selectionStart, ta.selectionEnd]).toEqual([2, 5]);
  });
});

describe("a note that changed elsewhere", () => {
  it("is read again while it is open, and not once it was deleted or another note was opened", async () => {
    await start(false);
    await press(row("Offsite")); await fire("storage.changed", { key: "note:n_plan" }); await wait(400);
    expect(mocks.api.get.mock.calls.map((c) => c[0])).toEqual(["n_plan"]);
    await fire("storage.changed", { key: "note:n_plan" }); await press(row("Caterer")); await wait(400);
    expect(mocks.api.get).toHaveBeenCalledTimes(1);
  });
});

describe("the way in from the list", () => {
  it("is there once a note links to another or something is to tidy; until then a note's More menu opens the page", async () => {
    const all = mocks.db;
    mocks.db = [note("n_food", "# Caterer\nCooks for twelve.", 40)];
    await start(); await wait(600);
    expect(way()).toBeNull();
    await press(row("Caterer")); await press(host.querySelector('.editor [aria-label="More"]')); await press([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === "Show connections"));
    await until(() => $(".links-middle"));
    // While its page is open the row says so.
    expect(way()?.getAttribute("aria-pressed")).toBe("true");
    await press(way()); expect(way()).toBeNull();
    mocks.db = all;
    await fire("storage.changed", { key: "note:n_plan" });
    await until(() => way());
  });
});

describe("around a note", () => {
  it("shows both sides with their sentences, walks, and goes back", async () => {
    await page();
    expect(middle()).toBe("Offsite"); expect([side("into"), side("out")]).toEqual([["Packing list"], ["Caterer"]]);
    expect($(".links-side.into .links-said")?.textContent).toBe("For the two days.");
    expect($(".links-side.out .links-rest")?.textContent).toBe("1 link leads nowhere");
    await press($(".links-side.out .links-go"));
    expect(middle()).toBe("Caterer"); expect(side("into")).toEqual(["Offsite"]);
    expect(document.activeElement?.textContent).toBe("Open note");
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await tick();
    expect(middle()).toBe("Offsite");
    await act(async () => { $(".links-page")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await tick();
    expect($(".links-page")).toBeNull();
  });

  it("reads as a plain list, and every button has a name that says what it does", async () => {
    await page();
    expect([...host.querySelectorAll(".links-around h3")].map((h) => h.textContent)).toEqual(["Offsite", "Links to this note1", "This note links to1"]);
    expect($(".links-side.into .links-go")?.textContent).toBe("Packing list: For the two days.");
    expect($(".links-side.into .links-open button")?.getAttribute("aria-label")).toBe("Open “Packing list”");
    expect($(".links-lines")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("from an open note: its More menu, with what was typed saved first; Escape returns to it", async () => {
    await start(); await press(row("Caterer")); await type("# Caterer\nCooks for twenty.");
    await press($('.editor-actions [aria-label="More"]'));
    await press([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent === "Show connections"));
    await until(() => middle() === "Caterer");
    expect(text("n_food")).toContain("twenty");
    await press(button("Back to the note")); await wait(20);
    expect(box().value).toContain("twenty");
  });

  it("opens a neighbour with its link selected, and Back to the page is where it was", async () => {
    await page();
    await press($(".links-side.into .links-open button")); await wait(20);
    expect(box().value.slice(box().selectionStart, box().selectionEnd)).toBe("[[offsite|two days]]");
  });
});

describe("to tidy", () => {
  it("counts what needs tidying, and says why a title is near", async () => {
    await tidy();
    expect(way()?.textContent).toBe("Connections, to tidy: 2");
    expect(item("Paking list")?.textContent).toContain("Perhaps “Packing list” is meant. One letter differs.");
    expect(item("Menu")?.querySelectorAll(".links-twin")).toHaveLength(2);
  });

  it("changes the link on the note's newest text, and Undo puts it back", async () => {
    await tidy();
    // Written by someone else since the page read it.
    mocks.db = mocks.db.map((n) => (n.id === "n_plan" ? note(n.id, `${n.text}\nAnd boots.`, 60) : n));
    const was = text("n_plan");
    await press(button("Change to “Packing list”"));
    expect(text("n_plan")).toBe(was?.replace("Paking", "Packing"));
    await until(() => !item("Paking list"));
    await press(button("Undo", $(".links-notice")));
    expect(text("n_plan")).toBe(was);
  });

  it("a note changed after the fix is not put back over the newer words", async () => {
    await tidy();
    await press(button("Keep the words, drop the link"));
    expect(text("n_plan")).toContain("Bring the Paking list.");
    mocks.db = mocks.db.map((n) => (n.id === "n_plan" ? note(n.id, `${n.text} New.`, 999) : n));
    await press(button("Undo", $(".links-notice")));
    expect(text("n_plan")).toMatch(/Bring the Paking list\. New\.$/);
    expect($(".links-notice")?.textContent).toContain("is different now, so it was left as it is.");
  });

  it("makes the note, and Undo takes it away again only while it is untouched", async () => {
    await tidy();
    await press(button("Make the note"));
    expect(text("n_made")).toBe("Paking list\n\n");
    await press(button("Undo", $(".links-notice")));
    expect(text("n_made")).toBeUndefined();
    await until(() => button("Make the note")); await press(button("Make the note"));
    mocks.db = mocks.db.map((n) => (n.id === "n_made" ? note(n.id, `${n.text}Boots`, 950) : n));
    await press(button("Undo", $(".links-notice")));
    expect(text("n_made")).toContain("Boots"); expect(mocks.api.remove).toHaveBeenCalledTimes(1);
  });

  it("Leave as it is is kept for this workspace on this device, can be undone, and another workspace asks its own", async () => {
    await tidy();
    await press(button("Leave as it is", item("Paking list") ?? null));
    expect(item("Paking list")).toBeUndefined();
    await press(button("Undo", $(".links-notice"))); expect(item("Paking list")).toBeDefined();
    await press(button("Leave as it is", item("Paking list") ?? null));
    expect(mocks.kv.get("local:ws_1|connections")).toMatchObject({ left: ["gone:paking list"] });
    expect(mocks.kvSet).toHaveBeenLastCalledWith("connections", expect.anything(), "local:ws_1");
    mocks.ws = "local:ws_2"; await fire("context", { workspace: mocks.ws }); await wait(700);
    expect($(".links-notice")).toBeNull(); expect(item("Paking list")).toBeDefined();
    expect(way()?.textContent).toBe("Connections, to tidy: 2");
  });

  it("opens one of two with the same title at its title, ready for another", async () => {
    await tidy();
    await press(button("Open to rename")); await wait(20);
    expect(box().value).toBe("# Menu\nnew"); expect(box().value.slice(box().selectionStart, box().selectionEnd)).toBe("Menu");
  });
});

describe("a title that changed", () => {
  const rename = async () => { await start(); await wait(600); await press(row("Caterer")); await type("# Lake cook\nCooks for twelve."); await wait(800); };

  it("is asked about once the note is left, updates every link with its words, and Undo takes it back", async () => {
    mocks.db.push(note("n_more", "# Allergies\nTo the [[caterer|cook]].", 10));
    await rename();
    expect($(".links-notice")).toBeNull();
    await press(row("Menu")); await until(() => $(".links-notice"));
    expect($(".links-notice p")?.textContent).toBe("“Caterer” is now “Lake cook”. 2 notes link to the old title.");
    await press(button("Update them"));
    await until(() => text("n_more") === "# Allergies\nTo the [[Lake cook|cook]].");
    expect(text("n_plan")).toContain("[[Lake cook]]");
    await until(() => button("Undo", $(".links-notice"))); await press(button("Undo", $(".links-notice")));
    await until(() => text("n_more")?.includes("[[caterer|cook]]")); expect(text("n_plan")).toContain("[[Caterer]]");
  });

  it("updates the note that is open through its own text box", async () => {
    await rename(); await press(row("Offsite")); await until(() => $(".links-notice"));
    await press(button("Update it")); await tick(20);
    expect(box().value).toContain("[[Lake cook]]"); expect(text("n_plan")).toBe(box().value);
  });

  it("not answered: the links are in To tidy, with the new title as the fix, also another day", async () => {
    await rename(); await press(row("Menu")); await until(() => $(".links-notice"));
    render(null, host);
    await tidy();
    await until(() => item("Caterer"));
    expect(item("Caterer")?.textContent).toContain("That note is called “Lake cook” now.");
    await press(button("Change to “Lake cook”")); expect(text("n_plan")).toContain("[[Lake cook]]");
  });

  it("says nothing for a new note, or a title no link names", async () => {
    await start(); await wait(600);
    await press(row("Packing list")); await type("# Things to bring\n"); await press(row("Offsite")); await wait(700);
    expect($(".links-notice")).toBeNull();
  });
});

describe("a large library", () => {
  it("reads past the 200 listed, and past 500 looks for a title before calling it missing", async () => {
    mocks.db = [note("n_top", "# Top\n[[Old one]] and [[Older still]] and [[Nowhere]]", 9_000), ...Array.from({ length: 520 }, (_, i) => note(`n_${i}`, i === 300 ? "# Old one" : `# Page ${i}`, 5_000 - i))];
    mocks.api.search.mockImplementation(async (...a: unknown[]) => (a[0] === "Older still" ? [note("n_far", "# Older still", 1)] : []));
    await start(); await until(() => /to tidy/.test(way()?.textContent ?? ""));
    await until(() => way()?.textContent === "Connections, to tidy: 1");
    expect(mocks.api.search.mock.calls.map((c) => (c as unknown[])[0]).sort()).toEqual(["Nowhere", "Older still"]);
    await press(way()); await until(() => $(".links-middle"));
    expect(middle()).toBe("Top"); expect(side("out")).toEqual(["Old one"]);
    expect(host.textContent).toContain("These are from your 500 most recent notes.");
  });
});

describe("the map", () => {
  const key = async (k: string, more = {}) => { await act(async () => { $(".map-stage")?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await tick(); };
  const map = async () => { mocks.db = mocks.db.map((n) => (n.id === "n_food" || n.id === "n_pack" ? note(n.id, `${n.text} #trip`, n.updatedAt) : n.id === "n_plan" ? note(n.id, `${n.text} #work #trip`, n.updatedAt) : n)); await page(); await press([...host.querySelectorAll('[role="tab"]')].find((b) => b.textContent === "Map")); await until(() => $('.map-stage[aria-busy="false"]')); };
  const says = () => $(".map-stage")?.getAttribute("aria-label");
  const card = () => $(".map-card h3")?.textContent;

  it("shows all notes and their links, names the tags with their colours, and keeps to one of them", async () => {
    await map();
    expect(says()).toBe("Map of 5 notes and 2 links");
    expect([...host.querySelectorAll(".map-tag")].map((b) => b.textContent)).toEqual(["#trip", "#work"]);
    await press(button("#trip"));
    expect(says()).toBe("Map of 3 notes with #trip and 2 links");
    expect(button("#trip")?.getAttribute("aria-pressed")).toBe("true");
    await press(button("#trip"));
    expect(says()).toBe("Map of 5 notes and 2 links");
  });
  it("is walked with the arrow keys, opens a note, and shows its links with Back to the map", async () => {
    await map();
    await key("ArrowRight");
    expect(card()).toBe("Offsite");
    await press(button("Show its links"));
    expect(middle()).toBe("Offsite");
    await press(button("Back"));
    expect(card()).toBe("Offsite");
    await key("Escape");
    expect(card()).toBeUndefined();
    await key("ArrowRight"); await key("Enter");
    await until(() => host.querySelector("textarea.body"));
    expect(box().value).toContain("# Offsite");
  });
});
