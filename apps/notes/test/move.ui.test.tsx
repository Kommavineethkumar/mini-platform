// @vitest-environment happy-dom
// "Move words to another note" (labs) in the Notes view: off, on and flipped while open; the ways in; both saves and each one failing;
// Undo of both notes and when it refuses; the text box's own undo; view only; a team's notes; another workspace midway; the format bar on too; a look at a link.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number };
const mocks = vi.hoisted(() => ({
  db: [] as Row[], settings: {} as Record<string, unknown>, ws: "local:ws_1", made: 0,
  /** What the store says of a note an agent just wrote. */
  agent: {} as Record<string, unknown>, handlers: new Map<string, (input: unknown) => Promise<{ ok: boolean; reason?: string }>>(),
  cbs: new Map<string, Set<(v: unknown) => void>>(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), search: vi.fn(async () => [] as unknown[]), create: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return { workspace: mocks.ws }; }, get settings() { return mocks.settings; }, view: { params: {}, slot: "pane" },
    kv: { get: async (k: string) => mocks.agent[k] ?? null, set: async () => {}, delete: async () => {}, list: async () => [] },
    on: (name: string, cb: (v: unknown) => void) => { const s = mocks.cbs.get(name) ?? new Set(); s.add(cb); mocks.cbs.set(name, s); return () => s.delete(cb); },
    handle: (name: string, fn: never) => { mocks.handlers.set(name, fn); return () => {}; }, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, updateSettings: vi.fn(),
  },
}));
import { App } from "../src/App";
import { batonLab } from "../src/batonLab";
// The panel comes when it is first asked for; here it is at hand.
import "../src/move/MovePanel";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const DAY = "# Tuesday\n\nThe tile supplier wrote back.\n\n## Kitchen\nOak shelves.\n- [x] Measure\n- [ ] Order the blue\n\n## Later\n- Post the letter";
const KITCHEN = "## Kitchen\nOak shelves.\n- [x] Measure\n- [ ] Order the blue";
const HOUSE = "# House\n\nAll of it.\n\n## Rooms\n- [ ] Air the attic\n\n## Money";
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(6); };
const note = (id: string, text: string, updatedAt: number): Row => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^# /, "") || "Untitled", pinned: false, createdAt: 1, updatedAt });
const fire = async (name: string, v: unknown) => { await act(async () => { for (const cb of [...(mocks.cbs.get(name) ?? [])]) cb(v); }); await tick(); };
const flip = async (on: boolean) => { mocks.settings = { labsMovePart: on }; await fire("settings", mocks.settings); };
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); await wait(5); };
const button = (words: string, within: ParentNode | null = document) => [...(within?.querySelectorAll("button") ?? [])].find((b) => b.textContent === words);
const row = (title: string) => [...host.querySelectorAll(".item")].find((i) => i.querySelector(".title")?.textContent === title);
const text = (id: string) => mocks.db.find((n) => n.id === id)?.text;
const box = () => { const ta = $<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no note is open"); return ta; };
const type = async (v: string, inputType = "insertText") => { const ta = box(); ta.value = v; await act(async () => { ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType })); }); };
const key = async (el: Element, k: string, init: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await tick(); };
const panel = () => $(".move-panel");
const line = () => $(".move-line p")?.textContent;
const start = async (on = true) => { mocks.settings = on ? { labsMovePart: true } : {}; await act(async () => { render(<App />, host); }); await tick(); };
const openDay = async (on = true) => { await start(on); await press(row("Tuesday")); };
/** Ask about the words (or the caret in the middle of them, with "^"). */
const ask = async (words: string) => {
  const caret = words.indexOf("^"), plain = words.replace("^", ""), at = box().value.indexOf(plain);
  box().focus();
  if (caret >= 0) box().setSelectionRange(at + caret, at + caret); else box().setSelectionRange(at, at + plain.length);
  await key(box(), "j", { ctrlKey: true, shiftKey: true }); await wait(5);
};
const fill = async (el: HTMLInputElement | null, v: string) => { if (!el) throw new Error("no field"); el.value = v; await act(async () => { el.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick(); };
const field = () => $<HTMLInputElement>(".move-find input");
const own = () => press($(".move-new"));
const toHouse = () => fill(field(), "hou");
const rows = () => [...document.querySelectorAll(".move-notes [role=option]")].map((o) => o.querySelector(".move-title")?.textContent);
const chosenRow = () => $('.move-notes [aria-selected="true"] .move-title')?.textContent;
const edit = (id: string, t: string) => { mocks.db = mocks.db.map((n) => (n.id === id ? { ...n, text: t, updatedAt: n.updatedAt + 7 } : n)); };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cbs.clear(); mocks.ws = "local:ws_1"; mocks.made = 0; mocks.agent = {};
  mocks.db = [note("n_day", DAY, 50), note("n_house", HOUSE, 40), note("n_shop", "# Shopping\nmilk, see [[House]] and [[Nowhere]]", 30)];
  mocks.api.list.mockImplementation(async (_k?: unknown, limit = 200) => [...mocks.db].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit));
  mocks.api.get.mockImplementation(async (id: string) => { const n = mocks.db.find((x) => x.id === id); if (!n) throw new Error(`No note with id ${id}`); return n; });
  mocks.api.update.mockImplementation(async (id: string, patch: { text?: string }, _ws: unknown, expected?: number) => {
    const n = mocks.db.find((x) => x.id === id);
    if (!n) throw new Error(`No note with id ${id}`);
    if (expected !== undefined && expected !== n.updatedAt) throw new Error("That note changed since, so it was left as it is.");
    const next = note(id, patch.text ?? n.text, n.updatedAt + 100);
    mocks.db = mocks.db.map((x) => (x.id === id ? next : x));
    return next;
  });
  mocks.api.create.mockImplementation(async (t: string) => { const n = note(`n_made${++mocks.made}`, t, 900); mocks.db = [...mocks.db, n]; return { id: n.id, note: n }; });
  mocks.api.remove.mockImplementation(async (id: string) => { mocks.db = mocks.db.filter((n) => n.id !== id); return true; });
});
afterEach(async () => { await act(async () => { render(null, host); }); });

describe("the switch", () => {
  it("off: draws nothing, listens to no key, reads nothing, and links are as they were", async () => {
    await openDay(false); await ask("Kitc^hen"); await wait(300);
    expect(document.querySelector(".format-bar, .move-panel, .move-line")).toBeNull();
    await press($('.editor .bar [aria-label="More"]'));
    expect(document.body.textContent).not.toContain("Move words");
    await key(document.activeElement ?? document.body, "Escape");
    await press(row("Shopping")); await press(button("Preview"));
    expect($(".md-wiki")?.getAttribute("title")).toBe("Open “House”");
    expect(mocks.api.get).not.toHaveBeenCalled(); expect(mocks.api.update).not.toHaveBeenCalled(); expect(mocks.api.create).not.toHaveBeenCalled();
  });

  it("flipped off with the panel open: it goes, and the note is as it was", async () => {
    await openDay(); await ask("Kitc^hen"); expect(panel()).not.toBeNull();
    const ta = box(); await flip(false);
    expect(panel()).toBeNull(); expect(box()).toBe(ta); expect(ta.value).toBe(DAY);
  });
});

describe("the button by a selection", () => {
  it("shows for a selection the person made, not for one made for them, and goes with Escape", async () => {
    await openDay();
    const ta = box(); ta.focus();
    ta.setSelectionRange(11, 20); await act(async () => { document.dispatchEvent(new Event("selectionchange")); }); await wait(300);
    expect($(".format-bar")).toBeNull();
    await act(async () => { ta.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); ta.setSelectionRange(11, 28); document.dispatchEvent(new Event("selectionchange")); });
    await wait(300);
    // Still pressing.
    expect($(".format-bar")).toBeNull();
    await act(async () => { window.dispatchEvent(new Event("pointerup")); }); await wait(300);
    expect($(".format-bar")?.textContent).toBe("Move to…");
    await key(ta, "Escape"); expect($(".format-bar")).toBeNull();
    await key(ta, "ArrowRight", { shiftKey: true }); await act(async () => { ta.setSelectionRange(11, 29); document.dispatchEvent(new Event("selectionchange")); }); await wait(300); expect($(".format-bar")).not.toBeNull();
    await key(ta, "F10", { altKey: true }); expect(document.activeElement?.textContent).toBe("Move to…");
    await press(document.activeElement); expect(panel()).not.toBeNull(); expect($(".format-bar")).toBeNull();
  });

  it("the title alone has nothing to move, and it says so; More asks the same question", async () => {
    await openDay(); await ask("# Tues^day");
    expect(panel()).toBeNull(); expect(line()).toMatch(/^Choose the words to move first/);
    box().setSelectionRange(60, 60);
    await press($('.editor .bar [aria-label="More"]'));
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.startsWith("Move words to a note…"));
    await press(item); expect(panel()).not.toBeNull(); expect(line()).toBeUndefined();
  });
});

describe("a new note", () => {
  it("is saved first, then the part leaves a link in its place; one Undo takes back both", async () => {
    await openDay(); await ask("Kitc^hen");
    // Nothing is chosen for the person: the other notes first, a new one last.
    expect(rows()).toEqual(["House", "Shopping", "New note “Kitchen”"]); expect(button("Move")?.disabled).toBe(true); expect(chosenRow()).toBeUndefined();
    expect(document.activeElement).toBe(field());
    await own(); expect(chosenRow()).toBe("New note “Kitchen”");
    expect($(".move-text")?.textContent).toContain("Oak shelves."); expect($(".move-stays")?.textContent).toBe("Kitchen");
    const order: string[] = [];
    mocks.api.create.mockImplementationOnce(async (t: string) => { order.push(`made while the part is ${text("n_day")?.includes("Oak") ? "still here" : "gone"}`); const n = note("n_k", t, 900); mocks.db.push(n); return { id: n.id, note: n }; });
    await press(button("Move"));
    expect(order).toEqual(["made while the part is still here"]);
    expect(text("n_k")).toBe("# Kitchen\n\nOak shelves.\n- [x] Measure\n- [ ] Order the blue");
    expect(text("n_day")).toBe(DAY.replace(KITCHEN, "## [[Kitchen]]")); expect(box().value).toBe(text("n_day"));
    expect(line()).toBe("Moved to “Kitchen”."); expect(panel()).toBeNull(); expect(document.activeElement).toBe(box());
    await press(button("Undo", $(".move-line")));
    expect(text("n_day")).toBe(DAY); expect(box().value).toBe(DAY); expect(text("n_k")).toBeUndefined();
    expect(line()).toBe("Undone. Both notes are as they were.");
  });

  it("is named by what is typed, never like a note there is; Copy instead leaves this note alone", async () => {
    await openDay(); await ask("Kitc^hen");
    // The title of a note there is: that note, and no second one like it.
    await fill(field(), "HOUSE"); expect(rows()).toEqual(["House"]); expect(chosenRow()).toBe("House");
    await fill(field(), "a [b]|c"); expect(rows()).toEqual(["New note “a bc”"]); expect(chosenRow()).toBe("New note “a bc”");
    await fill(field(), " "); expect(button("Move")?.disabled).toBe(true);
    await fill(field(), "Oak"); await press(button("Copy instead"));
    expect(text("n_made1")).toMatch(/^# Oak\n\n## Kitchen\nOak shelves\./); expect(text("n_day")).toBe(DAY);
    expect(line()).toBe("Copied to “Oak”.");
    await press(button("Undo", $(".move-line"))); expect(text("n_made1")).toBeUndefined(); expect(text("n_day")).toBe(DAY);
  });

  it("a section named like another note gets a number, as in Arrange the parts", async () => {
    mocks.db.push(note("n_k", "# Kitchen\nold", 20));
    await openDay(); await ask("Kitc^hen"); await own(); await press(button("Move"));
    expect(text("n_made1")).toMatch(/^# Kitchen \(2\)\n\n/); expect(text("n_day")).toContain("## [[Kitchen (2)|Kitchen]]");
  });
});

describe("another note", () => {
  it("is found by its title, takes the part under a heading, and Open shows it there", async () => {
    await openDay(); await ask("Measure\n- [ ] Order"); await toHouse();
    expect(rows()).toEqual(["House", "New note “hou”"]); expect(chosenRow()).toBe("House");
    const where = $<HTMLSelectElement>(".move-panel select");
    expect([...(where?.options ?? [])].map((o) => o.textContent?.trim())).toEqual(["At the end", "Under “Rooms”", "Under “Money”"]);
    await act(async () => { if (where) { where.value = "0"; where.dispatchEvent(new Event("change", { bubbles: true })); } }); await tick();
    await press(button("Move"));
    expect(text("n_house")).toBe(HOUSE.replace("Air the attic", "Air the attic\n- [x] Measure\n- [ ] Order the blue"));
    expect(text("n_day")).toBe(DAY.replace("- [x] Measure\n- [ ] Order the blue", "- [[House]]"));
    await press(button("Open", $(".move-line"))); await wait(10);
    expect(box().value).toBe(text("n_house")); expect(box().value.slice(box().selectionStart)).toMatch(/^- \[x\] Measure/);
    // From there too, one Undo is both notes.
    await press(button("Undo", $(".move-line")));
    expect(text("n_house")).toBe(HOUSE); expect(text("n_day")).toBe(DAY); expect(box().value).toBe(HOUSE);
  });

  it("the arrows and Enter are enough; leaving nothing closes the gap; the words alone are a choice", async () => {
    await openDay(); await ask("tile supplier");
    expect($(".move-text")?.textContent).toBe("tile supplier");
    await press([...document.querySelectorAll('.move-panel [role="radio"]')].find((b) => b.textContent === "Paragraph"));
    expect($(".move-text")?.textContent).toBe("The tile supplier wrote back.");
    expect(button("Move")?.disabled).toBe(true);
    await act(async () => { $<HTMLInputElement>('.move-panel input[type="checkbox"]')?.click(); }); await tick();
    const find = $<HTMLInputElement>(".move-find input") as HTMLInputElement;
    await key(find, "ArrowDown"); expect(find.getAttribute("aria-activedescendant")).toMatch(/-0$/);
    await key(find, "Enter"); await wait(10);
    expect(text("n_house")).toBe(`${HOUSE}\n\nThe tile supplier wrote back.`); expect(text("n_day")).toBe(DAY.replace("The tile supplier wrote back.\n\n", ""));
  });

  it("changed or gone meanwhile: nothing is moved, and the panel says why", async () => {
    await openDay(); await ask("Kitc^hen"); await toHouse();
    mocks.api.update.mockRejectedValueOnce(new Error("The disk is full."));
    await press(button("Move"));
    expect(panel()?.textContent).toContain("The disk is full."); expect(text("n_day")).toBe(DAY); expect(text("n_house")).toBe(HOUSE);
    mocks.db = mocks.db.filter((n) => n.id !== "n_house");
    await press(button("Move"));
    expect(panel()?.textContent).toContain("“House” is not in your notes any more."); expect(box().value).toBe(DAY);
  });

  it("the very title typed comes first, and a note a link can't name or that is run is not offered", async () => {
    mocks.db.push(note("n_rules", "# House rules\nnone", 99), note("n_odd", "# House [old]", 98), { ...note("n_recipe", "# House chores", 97), kind: "recipe" } as Row);
    await openDay(); await ask("Kitc^hen"); await toHouse();
    expect(rows()).toEqual(["House rules", "House", "New note “hou”"]);
    await fill($<HTMLInputElement>(".move-find input"), "house"); expect(rows()).toEqual(["House", "House rules"]);
    // No note is called that: the new one is the choice, and the keyboard stays where it is.
    await fill(field(), "attic plan"); expect(chosenRow()).toBe("New note “attic plan”"); expect(document.activeElement).toBe(field());
  });

  it("a note just begun is saved before a part of it goes", async () => {
    await start(); await press($('[aria-label="New note"]')); await type("Ideas\n\n## One\nfirst\n\n## Two\nsecond");
    await ask("fir^st"); await own(); await press(button("Move"));
    expect(mocks.db.filter((n) => n.id.startsWith("n_made")).map((n) => n.text)).toEqual(["Ideas\n\n## [[One]]\n\n## Two\nsecond", "# One\n\nfirst"]);
  });

  it("a newer text of it is what the part is added to", async () => {
    await openDay(); await ask("Post the^ letter"); await toHouse(); edit("n_house", `${HOUSE}\n\nWritten elsewhere.`);
    await press(button("Move"));
    expect(text("n_house")).toBe(`${HOUSE}\n\nWritten elsewhere.\n\n- Post the letter`);
  });
});

describe("when it can't be finished", () => {
  it("this note could not be saved: the part is in both, and Try again finishes", async () => {
    await openDay(); await ask("Kitc^hen"); await own();
    mocks.api.update.mockRejectedValueOnce(new Error("Can't reach Mini."));
    await press(button("Move"));
    expect(text("n_made1")).toContain("Oak shelves."); expect(text("n_day")).toBe(DAY);
    expect(line()).toMatch(/could not be saved without it yet\.$/); expect(button("Undo", $(".move-line"))).toBeUndefined();
    await press(button("Try again", $(".move-line")));
    expect(text("n_day")).toBe(DAY.replace(KITCHEN, "## [[Kitchen]]")); expect(line()).toBe("Moved to “Kitchen”.");
    await press(button("Undo", $(".move-line"))); expect(text("n_day")).toBe(DAY); expect(text("n_made1")).toBeUndefined();
  });

  it("Undo refuses when either note changed since, and no text is lost", async () => {
    await openDay(); await ask("Kitc^hen"); await toHouse(); await press(button("Move"));
    edit("n_house", `${text("n_house")}\nmore`);
    const [day, house] = [text("n_day"), text("n_house")];
    await press(button("Undo", $(".move-line")));
    expect(line()).toBe("Nothing was undone. “House” changed since, so it can't be taken back in one step.");
    expect([text("n_day"), text("n_house")]).toEqual([day, house]); expect(button("Undo", $(".move-line"))).toBeUndefined();
  });

  it("the same when this note was written in since", async () => {
    await openDay(); await ask("Kitc^hen"); await toHouse(); await press(button("Move"));
    await type(`${box().value}\nmore`); await press(button("Undo", $(".move-line")));
    expect(line()).toMatch(/^Nothing was undone\. “Tuesday” changed since/); expect(box().value).toMatch(/more$/); expect(text("n_house")).toContain("Oak shelves.");
  });

  it("the text comes back here before it leaves there: a failed second half says it is in both", async () => {
    await openDay(); await ask("Kitc^hen"); await toHouse(); await press(button("Move"));
    const real = mocks.api.update.getMockImplementation(); let house = 0;
    mocks.api.update.mockImplementation(async (...a: unknown[]) => { if (a[0] === "n_house" && !house++) throw new Error("Can't reach Mini."); return real?.(...a); });
    await press(button("Undo", $(".move-line")));
    expect(text("n_day")).toBe(DAY); expect(text("n_house")).toContain("Oak shelves.");
    expect(line()).toBe("The part is back here. It is still in “House” too. Can't reach Mini.");
    await press(button("Try again", $(".move-line"))); expect(text("n_house")).toBe(HOUSE);
  });
});

describe("the text box's own undo", () => {
  it("takes the other note with it, and redo moves the part again", async () => {
    await openDay(); await ask("Kitc^hen"); await own(); await press(button("Move"));
    const moved = box().value;
    await type(DAY, "historyUndo"); await wait(10);
    expect(text("n_day")).toBe(DAY); expect(text("n_made1")).toBeUndefined(); expect(line()).toBe("Undone. Both notes are as they were.");
    await type(moved, "historyRedo"); await wait(10);
    expect(text("n_made2")).toContain("Oak shelves."); expect(text("n_day")).toBe(moved); expect(line()).toBe("Moved to “Kitchen”.");
  });

  it("leaves the other note alone when it changed, and says the part is in both", async () => {
    await openDay(); await ask("Kitc^hen"); await toHouse(); await press(button("Move"));
    edit("n_house", `${text("n_house")}\nmore`);
    await type(DAY, "historyUndo"); await wait(10);
    expect(text("n_house")).toContain("Oak shelves."); expect(line()).toBe("The part is back here. “House” changed since, so it is still there too.");
  });

  it("redo that can't put the part there again keeps it here", async () => {
    await openDay(); await ask("Kitc^hen"); await toHouse(); await press(button("Move"));
    const moved = box().value;
    await press(button("Undo", $(".move-line"))); edit("n_house", "# House\nother");
    await type(moved, "historyRedo"); await wait(10);
    expect(box().value).toBe(DAY); expect(text("n_day")).toBe(DAY); expect(line()).toMatch(/^The part stays here\./);
  });
});

it("another workspace while the part is on its way: nothing leaves the note, and nothing is said about it there", async () => {
  await openDay(); await ask("Kitc^hen"); await own();
  let finish = (_v: unknown) => {};
  mocks.api.create.mockImplementationOnce((t: string) => new Promise((r) => { finish = () => r({ id: "n_k", note: note("n_k", t, 900) }); }));
  await press(button("Move"));
  const saves = mocks.api.update.mock.calls.length;
  mocks.ws = "local:ws_2"; await fire("context", { workspace: "local:ws_2" });
  finish(null); await wait(20);
  expect(panel()).toBeNull(); expect(mocks.api.update.mock.calls.length).toBe(saves); expect(text("n_day")).toBe(DAY); expect(line()).toBeUndefined();
});

describe("beside other labs", () => {
  it("an Agent's edit that waits is not put in or lost when a part moves, and moving counts as writing", async () => {
    batonLab.set(true);
    try {
      await openDay(); await ask("Kitc^hen"); await own();
      const wrote = DAY.replace("Post the letter", "Post the letters");
      mocks.agent["note:n_day"] = { ...note("n_day", wrote, 60), editedBy: "agent" };
      await fire("storage.changed", { appId: "dev.mini.notes", workspace: mocks.ws, key: "note:n_day" });
      expect(box().value).toBe(DAY);
      await press(button("Move"));
      expect(text("n_day")).toBe(DAY.replace(KITCHEN, "## [[Kitchen]]")); expect(text("n_made1")).toContain("Oak shelves.");
      if (!button("Take")) await press($('[data-testid="baton-marker"]'));
      await press(button("Take"));
      expect(box().value).toBe(wrote.replace(KITCHEN, "## [[Kitchen]]"));
    } finally { batonLab.set(false); }
  });

  it("a line a cable added is not taken out of the note it moved to, nor is anything else", async () => {
    await openDay();
    await act(async () => { await mocks.handlers.get("cable.in")?.({ text: "from the board" }); }); await tick();
    expect(box().value).toMatch(/from the board$/);
    await ask("from the b^oard"); await toHouse(); await press(button("Move"));
    const [day, house] = [text("n_day"), text("n_house")]; expect(house).toMatch(/from the board$/);
    let r: { ok: boolean } | undefined;
    await act(async () => { r = await mocks.handlers.get("cable.undo")?.({ text: "from the board" }); }); await tick();
    expect(r?.ok).toBe(false); expect([text("n_day"), text("n_house")]).toEqual([day, house]);
  });
});

describe("with the format bar on too", () => {
  const both = async (more: Record<string, unknown> = {}) => { mocks.settings = { labsMovePart: true, labsFormat: true, ...more }; await act(async () => { render(<App />, host); }); await tick(); await press(row("Tuesday")); };
  const drag = async (words: string) => {
    const ta = box(), at = ta.value.indexOf(words);
    await act(async () => { ta.focus(); ta.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); ta.setSelectionRange(at, at + words.length); document.dispatchEvent(new Event("selectionchange")); window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
    await wait(300);
  };
  const names = () => [...document.querySelectorAll(".format-bar button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
  const menu = () => [...document.querySelectorAll('[role^="menuitem"]')];

  it("there is one bar, that one, and Move to… is in it", async () => {
    await both(); await drag("tile supplier");
    expect(document.querySelectorAll(".format-bar")).toHaveLength(1);
    // About six controls: what is used least is behind More.
    expect(names()).toEqual(["Bold", "Italic", "Link", "Turn into", "Move to…", "More"]);
    await press(button("Move to…")); await wait(5);
    expect($(".move-text")?.textContent).toBe("tile supplier"); expect($(".format-bar")).toBeNull();
    await toHouse(); await press(button("Move"));
    expect(text("n_house")).toBe(`${HOUSE}\n\ntile supplier`); expect(box().value).toContain("The [[House|tile supplier]] wrote back.");
    expect(document.querySelectorAll(".format-bar")).toHaveLength(0);
    await press(button("Undo", $(".move-line"))); expect(text("n_day")).toBe(DAY); expect(text("n_house")).toBe(HOUSE);
  });

  it("the key asks the same, and the keys of the bar still change the words", async () => {
    await both(); await ask("Kitc^hen"); expect(panel()).not.toBeNull();
    await press(button("Cancel")); expect(panel()).toBeNull();
    await drag("tile supplier"); await key(box(), "b", { ctrlKey: true });
    expect(box().value).toContain("The **tile supplier** wrote back."); expect(names()).toContain("Bold");
  });

  it("the title has no Move to…; either switch flipped leaves one bar", async () => {
    await both(); await drag("Tuesday"); expect(names()).not.toContain("Move to…"); expect(names()).toContain("Bold");
    mocks.settings = { labsMovePart: true }; await fire("settings", mocks.settings);
    await drag("tile supplier"); expect(names()).toEqual(["Move to…"]);
    mocks.settings = { labsFormat: true }; await fire("settings", mocks.settings);
    await drag("tile supplier"); expect(names()).toEqual(["Bold", "Italic", "Strikethrough", "Code", "Link", "Turn into"]);
  });

  const only = async (settings: Record<string, unknown>, words = "tile supplier") => { mocks.settings = settings; await fire("settings", settings); await drag(words); };
  it("with Reword on too: one bar in every combination, with the keys and the menu for the rest", async () => {
    await both(); await only({ labsMovePart: true, labsReword: true });
    expect(document.querySelectorAll(".format-bar")).toHaveLength(1); expect(names()).toEqual(["Reword", "Move to…"]);
    // From the text to the bar, along it, and back.
    await key(box(), "F10", { altKey: true }); expect(document.activeElement?.textContent).toBe("Reword");
    await key(document.activeElement as Element, "ArrowRight"); expect(document.activeElement?.textContent).toBe("Move to…");
    await key(document.activeElement as Element, "Escape"); expect(document.activeElement).toBe(box());
    // Only Reword has something to do with a title, and nothing with a line of signs.
    await drag("Tuesday"); expect(names()).toEqual(["Reword"]);
    await only({ labsMovePart: true, labsReword: true, labsFormat: true });
    expect(names()).toEqual(["Bold", "Italic", "Link", "Turn into", "Reword", "More"]);
    await press($('.format-bar [aria-label="More"]'));
    expect(menu().map((m) => m.querySelector(".t")?.textContent ?? m.textContent)).toEqual([expect.stringMatching(/^Strikethrough/), expect.stringMatching(/^Code/), expect.stringMatching(/^Move to…/)]);
    await press(menu()[2]); await wait(5); expect($(".move-text")?.textContent).toBe("tile supplier"); expect($(".format-bar")).toBeNull();
    await press(button("Cancel"));
    await only({ labsReword: true }); expect(names()).toEqual(["Reword"]);
    await only({}); expect($(".format-bar")).toBeNull();
  });

  it("out of room, what is used least and Move to… wait behind More", async () => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("format-bar") ? 330 : 0; } });
    const rect = vi.spyOn(HTMLTextAreaElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 400));
    try {
      await both(); await drag("tile supplier");
      expect(names()).toEqual(["Bold", "Italic", "Link", "Turn into", "More"]);
      await press($('.format-bar [aria-label="More"]'));
      expect(menu().map((m) => m.querySelector(".t")?.textContent ?? m.textContent)).toEqual([expect.stringMatching(/^Strikethrough/), expect.stringMatching(/^Code/), expect.stringMatching(/^Move to…/)]);
      await press(menu()[2]); await wait(5);
      expect($(".move-text")?.textContent).toBe("tile supplier"); expect($(".format-bar")).toBeNull();
    } finally { rect.mockRestore(); if (width) Object.defineProperty(HTMLElement.prototype, "offsetWidth", width); }
  });

  it("the table's buttons and this one: with only this on, the table's bar has the place", async () => {
    mocks.db = mocks.db.map((n) => (n.id === "n_day" ? { ...n, text: `${DAY}\n\n| Item | Price |\n| --- | --- |\n| Tiles | 40 |` } : n));
    mocks.settings = { labsMovePart: true, labsNoteTables: true }; await act(async () => { render(<App />, host); }); await tick(); await press(row("Tuesday"));
    await drag("Tiles"); expect($(".table-bar")).not.toBeNull(); expect($(".format-bar")).toBeNull();
    await ask("Til^es"); expect($(".move-text")?.textContent).toContain("Price"); await press(button("Cancel"));
    // Reword is about the words in the cell: its button is there, and Move to… still leaves the table to its own bar.
    await only({ labsMovePart: true, labsReword: true, labsNoteTables: true }, "Tiles"); expect(names()).toEqual(["Reword"]);
  });
});

describe("a look at a linked note", () => {
  it("opens where the keyboard stops, says how the note goes on, and says so when there is none", async () => {
    await start(); await press(row("Shopping")); await press(button("Preview"));
    const [house, nowhere] = [...document.querySelectorAll<HTMLElement>(".md-wiki")];
    const over = async (el: HTMLElement | undefined) => { await act(async () => { el?.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false })); }); await wait(700); };
    await over(house);
    expect($(".move-peek b")?.textContent).toBe("House"); expect($(".move-peek")?.textContent).toContain("All of it."); expect($(".move-peek")?.textContent).toContain("1 to do");
    expect(house?.getAttribute("aria-describedby")).toBe($(".mini-hovercard")?.id);
    await act(async () => { house?.dispatchEvent(new PointerEvent("pointerleave")); }); await over(nowhere);
    expect($(".move-peek")?.textContent).toBe("NowhereNo note has this title yet."); expect($(".move-peek button")).toBeNull();
    await press(house); expect(host.textContent).toContain("Air the attic"); expect($(".move-peek")).toBeNull();
  });
});
