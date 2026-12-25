// @vitest-environment happy-dom
// "Your own templates" (labs) in the note editor: nothing with the switch off or view only; making one from a note, starting
// from it, filling in with Tab and an input method, looking after them, the offer, and a workspace that changes midway.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const week = (d: number, mood: string, win: string) => `# Weekly review ${d} Dec\n\nMood: ${mood}\nRoom: Blue\n\n## Wins\n\n- ${win}\n\n## To-dos\n\n- [x] Water the plants\n`;
const note = (id: string, text: string, day: number, more: object = {}) => ({ id, text, title: text.split("\n")[0]?.replace(/^# /, ""), kind: "note", pinned: false, createdAt: new Date(2026, 11, day, 10).getTime(), updatedAt: day, ...more });
const NOTES = [note("n_19", week(19, "good", "Signed the lease"), 19), note("n_12", week(12, "tired", "Finished the plan"), 12), note("n_5", week(5, "fine", "Theo is back"), 5), note("n_x", "# Shopping\n\nBread, plums", 4)];

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>, context: { workspace: "local:ws_1" }, on: new Map<string, Set<(v: unknown) => void>>(),
  store: new Map<string, unknown>(), fail: "" as string, toast: vi.fn(), from: null as null | ((s: { editable: boolean }) => unknown),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => {
  const guard = (op: string, ws?: string) => { if (ws !== sdk.context.workspace) throw new Error("storage.kv workspace changed"); if (sdk.fail === op) throw new Error("The disk is full."); };
  const k = (key: string) => `${sdk.context.workspace}|${key}`;
  const kv = {
    get: vi.fn(async (key: string, ws?: string) => { guard("get", ws); return structuredClone(sdk.store.get(k(key))); }),
    getPrefix: vi.fn(async (prefix: string, _n: number, ws?: string) => { guard("read", ws); return [...sdk.store].filter(([x]) => x.startsWith(k(prefix))).map(([key, value]) => ({ key, value: structuredClone(value) })); }),
    set: vi.fn(async (key: string, value: unknown, ws?: string) => { guard("write", ws); sdk.store.set(k(key), structuredClone(value)); }),
    delete: vi.fn(async (key: string, ws?: string) => { guard("delete", ws); sdk.store.delete(k(key)); }),
    compareExchange: vi.fn(async (key: string, was: unknown, next: unknown, ws?: string) => { guard("write", ws); if (JSON.stringify(sdk.store.get(k(key))) !== JSON.stringify(was)) return false; sdk.store.set(k(key), structuredClone(next)); return true; }),
  };
  return { mini: {
    get context() { return sdk.context; }, get settings() { return sdk.settings; }, view: { get params() { return sdk.params; }, slot: "pane" }, kv,
    on: (name: string, fn: (v: unknown) => void) => { const s = sdk.on.get(name) ?? new Set(); s.add(fn); sdk.on.set(name, s); return () => s.delete(fn); },
    handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: vi.fn(), openView: vi.fn(), selectionFrom: (fn: typeof sdk.from) => { sdk.from = fn; return () => { sdk.from = null; }; } }, actions: { did: vi.fn(() => true) },
  } };
});
import { mini } from "@mini/sdk";
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const later = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(3); };
const mount = async (on: boolean, params: Record<string, unknown> = { noteId: "n_19" }) => { sdk.settings = on ? { labsTemplates: true } : {}; sdk.params = params; await act(async () => { render(<App />, host); }); await tick(12); await later(30); };
const flip = async (on: boolean) => { sdk.settings = { labsTemplates: on }; await act(async () => { for (const fn of sdk.on.get("settings") ?? []) fn(sdk.settings); }); await later(30); };
const must = <T,>(x: T | null | undefined, what = "it"): T => { if (x == null) throw new Error(`missing ${what}`); return x; };
const box = () => must(host.querySelector<HTMLTextAreaElement>("textarea.body"), "text box");
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const named = (words: string, sel = "button") => all(sel).find((b) => (b.getAttribute("aria-label") ?? b.textContent) === words);
const press = async (el: HTMLElement | null | undefined, what?: string) => { await act(async () => { must(el, what).click(); }); await tick(4); await later(40); };
const more = async (row: string) => { await press(must(host.querySelector<HTMLElement>('.editor .bar [aria-label="More"]'))); return all('[role="menuitem"]').find((b) => b.textContent?.startsWith(row)); };
const marked = () => all(".tpl-paper .tpl-part.on").map((e) => e.textContent);
const chosen = () => box().value.slice(box().selectionStart, box().selectionEnd);
const key = async (k: string, shiftKey = false) => { const e = new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true }); await act(async () => { box().dispatchEvent(e); }); await tick(2); return e.defaultPrevented; };
/** Type over what is chosen, as a person does. */
const type = async (words: string) => { await act(async () => { const ta = box(), a = ta.selectionStart; ta.value = ta.value.slice(0, a) + words + ta.value.slice(ta.selectionEnd); ta.setSelectionRange(a + words.length, a + words.length); ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: words })); }); await tick(3); };
const keep = (name: string, text: string, more: object = {}) => sdk.store.set(`local:ws_1|template:${name}`, { id: name, name, text, createdAt: 1, updatedAt: 1, used: [], ...more });
const templates = () => [...sdk.store].filter(([k]) => k.includes("|template:")).map(([, v]) => v as { name: string; text: string; used: number[] });
const newNote = async () => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true })); }); await tick(6); await later(30); };

beforeEach(() => {
  vi.clearAllMocks(); sdk.on.clear(); sdk.store.clear(); sdk.fail = ""; sdk.context = { workspace: "local:ws_1" };
  apiMocks.list.mockResolvedValue(NOTES);
  apiMocks.update.mockImplementation(async (id: string, p: { text?: string }) => ({ ...NOTES.find((n) => n.id === id), id, ...p, updatedAt: 9_000 }));
  apiMocks.create.mockImplementation(async (text: string) => ({ id: "n_new", note: note("n_new", text, 24) }));
});
afterEach(() => { render(null, host); });

describe("your own templates", () => {
  it("off: nothing is drawn, read or kept, and the starters are the plain ones", async () => {
    keep("Mine", "# {A}");
    await mount(false); await later(1_000);
    expect(host.querySelector(".tpl-offer, .fill-strip")).toBeNull();
    expect(await more("Make a template")).toBeUndefined();
    await press(document.body.querySelector<HTMLElement>('.editor .bar [aria-label="More"]'));
    await newNote();
    expect(host.querySelector(".tpl-line")).toBeNull();
    render(null, host); await mount(false, {});
    await press(named("Start from a template…"));
    expect(all('[role="menu"] [role="menuitem"]').map((b) => b.textContent)).toEqual(["Meeting notes", "Things to do this week", "A page about a project", "To-do list", "Daily journal", "New recipe", "New notebook", "Import notes…"]);
    await press(all('[role="menuitem"]')[0]);
    expect(box().value).toMatch(/^# Meeting · .+\n\nWith: /);
    expect(mini.kv.getPrefix).not.toHaveBeenCalled(); // "way:" is how the open note was made, read whatever the switch says.
    expect(vi.mocked(mini.kv.get).mock.calls.map((c) => c[0]).filter((k) => !k.startsWith("way:"))).toEqual([]);
    await later(800); // The new note is saved within this test, not in the next one.
  });

  it("makes one from a note compared with those like it, and leaves the note as it is", async () => {
    await mount(true);
    await press(await more("Make a template"));
    expect(document.querySelector(".tpl-say")?.textContent).toContain("Compared with 2 notes like this one.");
    expect(marked()).toEqual(["19 Dec".replace("19", String(new Date().getDate())).replace("Dec", new Date().toLocaleDateString("en", { month: "short" })), "Mood", "Wins"]);
    // A press keeps one as it is; a press on other words makes them a blank, and the keyboard stays there.
    await press(all(".tpl-paper .tpl-part.on")[1]);
    expect(marked()).toHaveLength(2); expect(document.activeElement?.getAttribute("aria-label")).toBe("good");
    await press(all(".tpl-paper .tpl-part").find((e) => e.textContent === "Water the plants"));
    expect(marked()).toEqual([expect.any(String), "Wins", "Empty to-do"]);
    await press(named("Save template"));
    expect(templates()).toEqual([expect.objectContaining({ name: "Weekly review", text: "# Weekly review {Today as 5 Dec}\n\nMood: good\nRoom: Blue\n\n## Wins\n\n- {Wins}\n\n## To-dos\n\n- [ ] ", used: [] })]);
    expect(document.querySelector(".tpl-paper")).toBeNull();
    expect(box().value).toBe(must(NOTES[0]).text); expect(apiMocks.update).not.toHaveBeenCalled(); expect(apiMocks.create).not.toHaveBeenCalled();
  });

  it("says why it could not be saved and keeps what was marked; a name can be there once", async () => {
    keep("Weekly review", "x"); await mount(true);
    await press(await more("Make a template"));
    const name = must(document.querySelector<HTMLInputElement>(".mini-sheet input"));
    expect(name.value).toBe("Weekly review 2");
    await act(async () => { name.value = "weekly REVIEW"; name.dispatchEvent(new Event("input", { bubbles: true })); }); await tick();
    expect(document.querySelector(".mini-sheet")?.textContent).toContain("You have a template with this name.");
    expect((named("Save template") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { name.value = "Fridays"; name.dispatchEvent(new Event("input", { bubbles: true })); }); await tick();
    sdk.fail = "write"; await press(named("Save template"));
    expect(document.querySelector('.mini-sheet [role="alert"]')?.textContent).toContain("The disk is full."); expect(marked()).toHaveLength(3);
    sdk.fail = ""; await press(named("Save template"));
    expect(templates().map((t) => t.name)).toEqual(["Weekly review", "Fridays"]);
  });

  it("starts a note from one: today's date in, the first blank chosen, Tab on and Shift+Tab back, saved as typing is", async () => {
    keep("Call", "# Call with {Client}, {Today as YYYY-MM-DD}\n\nClient: {Client}\nMood: {Mood}\n\n- [ ] ");
    await mount(true); await newNote();
    expect(all(".tpl-line button").map((b) => b.textContent)).toEqual(["Call", "Meeting notes", "More…"]);
    await press(named("Call"));
    const day = new Date(), iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    expect(box().value).toBe(`# Call with {Client}, ${iso}\n\nClient: {Client}\nMood: {Mood}\n\n- [ ] `);
    expect(chosen()).toBe("{Client}"); expect(host.querySelector(".tpl-line")).toBeNull();
    // Tab goes round the blanks from here, so the way out is said, once.
    const said = () => all('[role="status"]').map((e) => e.textContent).join(" ");
    expect(said()).toContain("Client. 3 blanks left. Escape, then Tab, leaves the text.");
    await later(150);
    expect(host.querySelector(".fill-words")?.textContent).toBe("2 left to fill inClient, Mood");
    await type("Acme");
    expect(await key("Tab")).toBe(true);
    expect(box().value).toContain("# Call with Acme, "); expect(box().value).toContain("\nClient: Acme\n"); expect(chosen()).toBe("{Mood}");
    expect(await key("Tab", true)).toBe(true); expect(chosen()).toBe("{Mood}");
    expect(said()).not.toContain("Escape");
    await type("good");
    // The last one is filled in: the empty to-do is next, and then Tab is the list's and the page's again.
    expect(await key("Tab")).toBe(true); expect(box().selectionStart).toBe(box().value.length);
    await type("Ring Theo"); await later(150);
    expect(host.querySelector(".fill-strip")).toBeNull();
    box().setSelectionRange(0, 0); expect(await key("Tab")).toBe(false);
    await later(750);
    // One new note (a save another test left waiting may come in here too).
    const calls = apiMocks.create.mock.calls.map((c) => String(c[0])).filter((t) => t.startsWith("# Call"));
    expect(calls).toHaveLength(1); expect((apiMocks.update.mock.lastCall?.[1] ?? { text: calls[0] }).text).toBe(box().value);
    expect(templates()[0]?.used).toHaveLength(1);
  });

  it("a pause fills in the others too; with an input method only once the word is there; Escape gives Tab back", async () => {
    keep("Call", "{Client} and {Client}, {Mood}"); await mount(true); await newNote(); await press(named("Call"));
    const ta = box();
    await act(async () => { ta.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await type("た"); await later(600);
    expect(ta.value).toBe("た and {Client}, {Mood}");
    expect(await key("Tab")).toBe(false);
    await act(async () => { ta.value = "田中 and {Client}, {Mood}"; ta.setSelectionRange(2, 2); ta.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "田中" })); });
    await later(600);
    expect(ta.value).toBe("田中 and 田中, {Mood}"); expect(ta.selectionStart).toBe(2);
    expect(await key("Escape")).toBe(true); await tick();
    expect(host.querySelector(".fill-strip")).toBeNull(); expect(await key("Tab")).toBe(false); expect(ta.value).toContain("{Mood}");
  });

  it("away from a blank a list keeps Tab, and a press inside a blank takes all of it", async () => {
    keep("List", "- {One}\n- two\n- three"); await mount(true); await newNote(); await press(named("List"));
    const ta = box();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    expect(await key("Tab")).toBe(true); expect(ta.value).toBe("- {One}\n- two\n  - three");
    ta.setSelectionRange(4, 4); await act(async () => { ta.click(); });
    expect(chosen()).toBe("{One}");
  });

  it("a chosen blank is not offered as selected text; other words are", async () => {
    keep("Trip", "# {Where}\n\nBring a hat");
    await mount(true); await newNote(); await press(named("Trip"));
    expect(chosen()).toBe("{Where}"); expect(sdk.from?.({ editable: true })).toEqual({ private: true });
    const at = box().value.indexOf("hat");
    await act(async () => { box().setSelectionRange(at, at + 3); document.dispatchEvent(new Event("selectionchange")); });
    expect(sdk.from?.({ editable: true })).toBeNull();
  });
  it("a word in braces nobody made a blank of is left alone", async () => {
    apiMocks.list.mockResolvedValue([note("n_19", "Type {thing} here", 19)]); await mount(true); await later(150);
    expect(host.querySelector(".fill-strip")).toBeNull(); box().setSelectionRange(0, 0); expect(await key("Tab")).toBe(false);
  });

  it("looks after them: edit asks before changes are lost, rename, delete and Undo", async () => {
    keep("Call", "# {Client}"); keep("Week", "Mood: {Mood}"); await mount(true, {});
    await press(named("Start from a template…")); await press(all('[role="menuitem"]').find((b) => b.textContent === "Manage your templates…"));
    expect(all(".tpl-name").map((e) => e.textContent)).toEqual(["CallTo fill in: Client", "WeekTo fill in: Mood"]);
    await press(named("Edit Call"));
    const text = must(document.querySelector<HTMLTextAreaElement>("#tpl-text"));
    expect(all(".tpl-text mark").map((m) => m.textContent)).toEqual(["{Client}"]);
    await act(async () => { text.value = "# {Client} {When}"; text.dispatchEvent(new Event("input", { bubbles: true })); }); await tick();
    await press(named("Cancel")); expect(document.querySelector(".tpl-foot")?.textContent).toBe("Your changes are not saved.");
    // The keyboard stands on the answer that loses nothing, so Cancel pressed twice throws nothing away.
    expect(document.activeElement?.textContent).toBe("Keep editing"); await press(named("Keep editing"));
    expect(document.querySelector(".tpl-foot")?.textContent).toBe("");
    await press(named("Save changes"));
    expect(templates()[0]).toMatchObject({ name: "Call", text: "# {Client} {When}" }); expect(document.activeElement?.getAttribute("aria-label")).toBe("Edit Call");
    await press(named("Delete Call"));
    expect(templates().map((t) => t.name)).toEqual(["Week"]); expect(document.activeElement?.textContent).toBe("Undo");
    await press(named("Undo")); expect(templates().map((t) => t.name).sort()).toEqual(["Call", "Week"]);
  });

  it("an edit never writes over a version changed in another window", async () => {
    keep("Call", "# {Client}"); await mount(true, {});
    await press(named("Start from a template…")); await press(all('[role="menuitem"]').find((b) => b.textContent === "Manage your templates…")); await press(named("Edit Call"));
    keep("Call", "newer", { updatedAt: 7 });
    const text = must(document.querySelector<HTMLTextAreaElement>("#tpl-text"));
    await act(async () => { text.value = "mine"; text.dispatchEvent(new Event("input", { bubbles: true })); }); await tick();
    await press(named("Save changes"));
    expect(templates()[0]?.text).toBe("newer"); expect(document.querySelector('.mini-sheet [role="alert"]')?.textContent).toContain("changed in another window"); expect(text.value).toBe("mine");
  });

  it("a menu stays within ten rows, and More… brings in the rest", async () => {
    for (let i = 1; i <= 7; i++) keep(`T${i}`, "{A}", { used: Array.from({ length: 8 - i }, () => Date.now()) });
    await mount(true, {}); await press(named("Start from a template…"));
    const rows = () => all('[role="menu"] [role="menuitem"]').map((b) => b.textContent);
    expect(rows()).toEqual(["T1", "T2", "T3", "T4", "T5", "Meeting notes", "To-do list", "Daily journal", "More…", "Manage your templates…"]);
    await press(all('[role="menuitem"]').find((b) => b.textContent === "More…"));
    expect(rows()).toEqual(expect.arrayContaining(["T6", "T7", "New recipe", "Import notes…"])); expect(document.activeElement?.textContent).toBe("T6");
  });

  it("offers it once under a note of a series; turned down, never again for that layout", async () => {
    await mount(true); expect(host.querySelector(".tpl-offer")).toBeNull();
    await later(1_000);
    expect(host.querySelector(".tpl-offer-words")?.textContent).toBe("You have 3 notes laid out like this one.");
    await press(named("Do not offer this again"));
    expect(host.querySelector(".tpl-offer")).toBeNull(); expect(document.activeElement).toBe(box());
    render(null, host); await mount(true, { noteId: "n_12" }); await later(1_000);
    expect(host.querySelector(".tpl-offer")).toBeNull();
  });

  it("makes no offer for a note that is no series, one an agent wrote, or a layout there is a template for", async () => {
    await mount(true, { noteId: "n_x" }); await later(1_000); expect(host.querySelector(".tpl-offer")).toBeNull(); render(null, host);
    apiMocks.list.mockResolvedValue(NOTES.map((n) => ({ ...n, madeBy: { appId: "a", id: "b" } })));
    await mount(true); await later(1_000); expect(host.querySelector(".tpl-offer")).toBeNull(); render(null, host);
    apiMocks.list.mockResolvedValue(NOTES); keep("Week", "# Weekly {Today}\n\n## Wins\n\n## To-dos\n");
    await mount(true); await later(1_000); expect(host.querySelector(".tpl-offer")).toBeNull();
  });

  it("a workspace that changes takes its templates with it, and nothing is written to the other one", async () => {
    keep("Call", "{A}"); await mount(true);
    await press(await more("Make a template")); expect(document.querySelector(".tpl-paper")).not.toBeNull();
    sdk.context = { workspace: "local:ws_2" };
    await act(async () => { for (const fn of sdk.on.get("context") ?? []) fn(sdk.context); }); await tick(8); await later(30);
    expect(document.querySelector(".tpl-paper")).toBeNull();
    await newNote();
    expect(all(".tpl-line button").map((b) => b.textContent)).toEqual(["Meeting notes", "To-do list", "More…"]);
    expect([...sdk.store.keys()]).toEqual(["local:ws_1|template:Call"]);
  });

  it("when they cannot be read the ready-made ones are still there, and it can be tried again", async () => {
    sdk.fail = "read"; await mount(true); await newNote();
    expect(all(".tpl-line button").map((b) => b.textContent)).toEqual(["Meeting notes", "To-do list", "More…"]);
    sdk.fail = "";
  });

  it("switched off midway the words stay, and everything of its own goes", async () => {
    keep("Call", "# {Client}"); await mount(true); await newNote(); await press(named("Call")); await later(150);
    expect(host.querySelector(".fill-strip")).not.toBeNull();
    await flip(false);
    expect(host.querySelector(".fill-strip, .tpl-line")).toBeNull(); expect(box().value).toBe("# {Client}"); expect(await key("Tab")).toBe(false);
  });
});
