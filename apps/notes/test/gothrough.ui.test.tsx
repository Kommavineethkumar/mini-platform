// @vitest-environment happy-dom
// Go through a checklist (labs) in the Notes view: off, on and flipped while open; the keys; leaving and coming back; a list that
// changes midway; the result in each of its places with Undo; what the last time said; another workspace; a store that fails.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; kind: string; pinned: boolean; createdAt: number; updatedAt: number; trashedAt?: number };
const db = vi.hoisted(() => ({ list: [] as Row[] }));
const apiMocks = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => []), restoreRevision: vi.fn() }));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, context: { workspace: "local:ws_1" }, on: new Map<string, Set<(v: unknown) => void>>(), store: new Map<string, unknown>(), fail: "", toastError: vi.fn(), prefix: vi.fn() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => {
  const guard = (op: string, ws?: string) => { if (ws !== undefined && ws !== sdk.context.workspace) throw new Error("storage.kv workspace changed"); if (sdk.fail === op) throw new Error("The disk is full."); };
  const k = (key: string) => `${sdk.context.workspace}|${key}`;
  const changed = (key: string) => { for (const fn of [...(sdk.on.get("storage.changed") ?? [])]) fn({ workspace: sdk.context.workspace, key }); };
  const kv = {
    get: async (key: string, ws?: string) => { guard("get", ws); return structuredClone(sdk.store.get(k(key))); },
    getMany: async (keys: string[], ws?: string) => { guard("get", ws); return Object.fromEntries(keys.filter((x) => sdk.store.has(k(x))).map((x) => [x, structuredClone(sdk.store.get(k(x)))])); },
    getPrefix: async (prefix: string, _n: number, ws?: string) => { sdk.prefix(prefix); guard("get", ws); return [...sdk.store].filter(([x]) => x.startsWith(k(prefix))).map(([key, value]) => ({ key: key.slice(k("").length), value: structuredClone(value) })); },
    list: async () => [],
    set: async (key: string, value: unknown, ws?: string) => { guard("write", ws); sdk.store.set(k(key), structuredClone(value)); changed(key); },
    delete: async (key: string, ws?: string) => { guard("write", ws); sdk.store.delete(k(key)); changed(key); },
    compareExchange: async (key: string, was: unknown, next: unknown, ws?: string) => {
      guard("write", ws);
      if (JSON.stringify(sdk.store.get(k(key))) !== JSON.stringify(was)) return false;
      if (next === undefined) sdk.store.delete(k(key)); else sdk.store.set(k(key), structuredClone(next));
      changed(key); return true;
    },
  };
  return { mini: {
    get context() { return sdk.context; }, get settings() { return sdk.settings; }, view: { params: {}, slot: "pane" }, kv,
    on: (name: string, fn: (v: unknown) => void) => { const s = sdk.on.get(name) ?? new Set(); s.add(fn); sdk.on.set(name, s); return () => s.delete(fn); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: sdk.toastError, openView: vi.fn() }, updateSettings: vi.fn(),
  } };
});
import { mini } from "@mini/sdk";
import { App } from "../src/App";
import { goKey, longDay } from "../src/gothrough/model";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const settle = async (n = 14) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(4); };
const NOW = new Date(2026, 11, 24, 15, 0);
const note = (id: string, text: string, updatedAt: number, more: Partial<Row> = {}): Row => ({ id, text, title: text.split("\n")[0]?.replace(/^# /, "") ?? "", kind: "note", pinned: false, createdAt: 1, updatedAt, ...more });
const LIST = "# Closing up\n\n## Kitchen\n\n- [ ] Oven off\n  - [ ] Both dials\n- [ ] Bins out\n\n## Front\n\n- [ ] Lamp off\n- [ ] Lock the door\n";
interface Stored { now?: { answers: { a: string; r?: string }[]; over?: string }; runs: { at: number; done: number }[]; into?: string }
const stored = (id = "n_list") => sdk.store.get(`local:ws_1|${goKey(id)}`) as Stored | undefined;
const heard = async (key: string) => { await act(async () => { for (const fn of [...(sdk.on.get("storage.changed") ?? [])]) fn({ workspace: "local:ws_1", key }); }); await later(400); };
const start = async (on = true) => { sdk.settings = on ? { labsGoThrough: true } : {}; await act(async () => { render(<App />, host); }); await settle(); await later(50); };
const flip = async (on: boolean) => { sdk.settings = { labsGoThrough: on }; await act(async () => { for (const fn of [...(sdk.on.get("settings") ?? [])]) fn(sdk.settings); }); await settle(); await later(50); };
const must = <T,>(x: T | null | undefined, what = "it"): T => { if (x == null) throw new Error(`missing ${what}`); return x; };
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const named = (words: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === words);
const press = async (el: HTMLElement | null | undefined, what?: string) => { await act(async () => { const e = must(el, what); e.focus(); e.click(); }); await settle(6); await later(20); };
const openNote = (title: string) => press([...host.querySelectorAll<HTMLElement>(".list .item")].find((i) => i.querySelector(".title")?.textContent === title), title);
const more = async (row: string) => { await press(host.querySelector<HTMLElement>('.editor .bar [aria-label="More"]')); return all('[role="menuitem"]').find((b) => b.textContent?.startsWith(row)); };
const words = () => host.querySelector(".go-words")?.textContent, count = () => host.querySelector(".go-count .num")?.textContent;
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(6); await later(20); };
const type = async (value: string) => { const el = must(host.querySelector<HTMLInputElement>(".go-ask input"), "the field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(4); };
const area = () => host.querySelector<HTMLTextAreaElement>("textarea.body");
const begin = async (title = "Closing up", row = "Go through this list…") => { await openNote(title); await later(200); await press(await more(row), row); await vi.dynamicImportSettled(); await later(50); };
const db_ = (id: string) => must(db.list.find((n) => n.id === id), id);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.clearAllMocks();
  sdk.store.clear(); sdk.on.clear(); sdk.fail = ""; sdk.context = { workspace: "local:ws_1" };
  db.list = [note("n_list", LIST, 5), note("n_two", "# Two\n\n- [ ] a\n- [ ] b", 4)];
  apiMocks.list.mockImplementation(async () => db.list.filter((n) => !n.trashedAt).slice(0, 200));
  apiMocks.get.mockImplementation(async (id: string) => must(db.list.find((n) => n.id === id)));
  apiMocks.update.mockImplementation(async (id: string, p: { text: string }) => { const n = db_(id); n.text = p.text; n.updatedAt = Date.now(); return { ...n }; });
  apiMocks.create.mockImplementation(async (text: string) => { const n = note(`n_new${db.list.length}`, text, Date.now()); db.list.push(n); return { id: n.id, note: { ...n } }; });
  apiMocks.remove.mockImplementation(async (id: string) => { db.list = db.list.filter((n) => n.id !== id); return true; });
  for (const n of db.list) sdk.store.set(`local:ws_1|note:${n.id}`, n);
});
afterEach(async () => { await act(async () => { render(null, host); }); vi.useRealTimers(); });

describe("the switch", () => {
  it("off: reads nothing and is nowhere", async () => {
    sdk.store.set(`local:ws_1|${goKey("n_list")}`, { v: 1, runs: [], now: { started: 1, seen: 1, ms: 0, answers: [{ k: "a", s: "b", n: 0, a: "done" }] } });
    const get = vi.spyOn(mini.kv, "get");
    await start(false);
    await openNote("Closing up"); await later(200);
    expect(await more("Go through")).toBeUndefined();
    expect(host.querySelector('[class^="go"], .go-on')).toBeNull();
    expect(get.mock.calls.some(([k]) => String(k).startsWith("going"))).toBe(false);
    get.mockRestore();
  });
  it("is for a note with three or more to-dos", async () => {
    await start();
    await openNote("Two"); await later(200);
    expect(await more("Go through")).toBeUndefined();
  });
  it("turned off while going: the note is there again, and so is the place when it is turned on", async () => {
    await start(); await begin(); await key("d");
    await flip(false);
    expect(host.querySelector(".go")).toBeNull(); expect(area()?.value).toBe(LIST);
    await flip(true); await later(200);
    expect(named("Go on with step 2")).toBeTruthy();
  });
});

describe("going through", () => {
  it("by keys: done, skip and wrong with a remark or none, back and forward", async () => {
    await start(); await begin();
    expect(count()).toBe("Step 1 of 4"); expect(words()).toBe("Oven off"); expect(host.querySelector(".go-details li")?.textContent).toContain("Both dials"); expect(host.querySelector(".go-details input")).toBeNull();
    expect(host.querySelector(".go-next")?.textContent).toBe("Next Bins out");
    expect(document.activeElement?.textContent).toContain("Done");
    await key("d"); expect(words()).toBe("Bins out");
    await key("s"); expect(document.activeElement?.tagName).toBe("INPUT");
    await type("Tomorrow"); await key("Enter"); expect(words()).toBe("Lamp off");
    expect(document.activeElement?.textContent).toContain("Done");
    await key("ArrowLeft"); expect(host.querySelector(".go-said")?.textContent).toBe("Skipped: Tomorrow");
    await key("ArrowRight"); await key("w"); await key("Enter"); expect(words()).toBe("Lock the door");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Step 4 of 4. Lock the door");
    expect(stored()?.now?.answers.map((a) => [a.a, a.r])).toEqual([["done", undefined], ["skip", "Tomorrow"], ["wrong", undefined]]);
    expect(area()).toBeNull(); expect(apiMocks.update).not.toHaveBeenCalled();
  });
  it("a held key, a shortcut and a key elsewhere answer nothing", async () => {
    await start(); await begin();
    await key("d", { repeat: true }); await key("d", { metaKey: true }); await key("s", { ctrlKey: true });
    must(host.querySelector<HTMLInputElement>(".list-head input")).focus(); await key("d");
    expect(count()).toBe("Step 1 of 4"); expect(stored()?.now).toBeUndefined();
  });
  it("Escape puts the remark away first, then leaves; the bar goes on at the step, also after Notes was closed", async () => {
    await start(); await begin(); await key("d"); await key("d"); await key("w");
    await key("Escape"); expect(host.querySelector(".go-ask")).toBeNull(); expect(count()).toBe("Step 3 of 4");
    await key("Escape"); expect(host.querySelector(".go")).toBeNull();
    expect(document.activeElement).toBe(area()); expect(area()?.value.slice(0, area()?.selectionStart)).toMatch(/Lamp off$/);
    await act(async () => { render(null, host); });
    await start(); await openNote("Closing up"); await later(200);
    await press(named("Go on with step 3")); expect(words()).toBe("Lamp off");
  });
  it("sections are jumped to, and the ones left out are asked at the end", async () => {
    await start(); await begin();
    await press(named("Section: Kitchen. Go to another section")); await press(all('[role="menuitem"]').find((b) => b.textContent?.startsWith("Front")));
    expect(count()).toBe("Step 3 of 4"); await key("d"); await key("d"); expect(count()).toBe("Step 1 of 4");
  });
  it("Start over has an Undo, and one begun long ago says so", async () => {
    await start(); await begin(); await key("d"); await key("d"); await key("Escape");
    await later(20 * 3_600_000); await press(named("Go on with step 3"));
    expect(host.querySelector(".go-notice")?.textContent).toContain("You began on 24 Dec.");
    await press(named("Start over")); expect(count()).toBe("Step 1 of 4"); expect(stored()?.now?.answers).toEqual([]);
    await press(named("Undo")); expect(count()).toBe("Step 3 of 4"); expect(stored()?.now?.answers).toHaveLength(2);
  });
  it("a list changed elsewhere midway keeps the answers of what still reads the same", async () => {
    await start(); await begin(); await key("d"); await key("d");
    db_("n_list").text = LIST.replace("Oven off", "Oven and hob off").replace("- [ ] Lamp off", "- [ ] New one\n- [ ] Lamp off"); db_("n_list").updatedAt = Date.now();
    await heard("note:n_list");
    expect(count()).toBe("Step 4 of 5"); expect(words()).toBe("Lamp off");
    await key("d"); await key("d"); expect(words()).toBe("Oven and hob off");
    await key("d"); expect(words()).toBe("New one");
  });
  it("another workspace: the page goes and nothing of it is written there", async () => {
    await start(); await begin(); await key("d");
    sdk.context = { workspace: "local:ws_2" };
    await act(async () => { for (const fn of [...(sdk.on.get("context") ?? [])]) fn(sdk.context); }); await settle(); await later(50);
    expect(host.querySelector(".go")).toBeNull();
    expect([...sdk.store.keys()].filter((k) => k.startsWith("local:ws_2"))).toEqual([]);
  });
  it("goes on when the place cannot be stored, and says so", async () => {
    await start(); await begin(); sdk.fail = "write"; await key("d");
    expect(count()).toBe("Step 2 of 4"); expect(host.querySelector(".go-failed")?.textContent).toContain("could not be stored");
    sdk.fail = ""; await key("d"); expect(host.querySelector(".go-failed")).toBeNull();
  });
});

const toEnd = async () => { await key("d"); await key("d"); await key("w"); await type("It did not light"); await key("Enter"); await key("d"); };
const title = `Closing up, ${longDay(NOW.getTime())}`;
describe("the result", () => {
  it("goes into a note of its own, the list stays, and Undo brings the answers back", async () => {
    await start(); await begin(); await toEnd();
    expect(host.querySelector(".go-head h3")?.textContent).toBe("3 of 4 steps done");
    await press(named("Write the result"));
    expect(host.querySelector(".go-end")?.textContent).toContain(`In “${title}”. The list stays as it is, ready for next time.`);
    expect(db.list.at(-1)?.text).toContain("- [ ] Fix: Lamp off: It did not light"); expect(db_("n_list").text).toBe(LIST);
    expect(stored()).toMatchObject({ into: "own", runs: [{ done: 3 }] }); expect(stored()?.now).toBeUndefined();
    await press(named("Undo"));
    expect(db.list).toHaveLength(2); expect(stored()?.runs).toEqual([]); expect(host.querySelector(".go-head h3")?.textContent).toBe("3 of 4 steps done");
    await press(named("Write the result")); await press(named("Open the result"));
    expect(area()?.value.startsWith(`# ${title}`)).toBe(true); expect(host.querySelector(".go")).toBeNull();
  });
  it("a result written in since is not taken away", async () => {
    await start(); await begin(); await toEnd(); await press(named("Write the result"));
    const made = must(db.list.at(-1)); made.text += "More"; await press(named("Undo"));
    expect(host.querySelector(".go-end")?.textContent).toContain("The result was changed since, so it stays."); expect(db.list).toHaveLength(3);
  });
  it("can go under the list, or tick the list instead; each is undone", async () => {
    await start(); await begin(); await toEnd();
    const pick = (name: string) => press(all('[role="radio"]').find((r) => r.textContent?.startsWith(name)));
    await pick("Under the list"); await press(named("Write the result"));
    expect(db_("n_list").text).toContain("## Went through, 24 December 2026");
    await press(named("Undo")); expect(db_("n_list").text).toBe(LIST);
    await pick("Tick them"); expect(host.querySelector(".go-where .mini-check")).toBeNull(); await press(named("Tick 3 steps"));
    expect(db_("n_list").text).toBe(LIST.replace(/\[ \](?! Lamp)/g, "[x]"));
    await press(named("Undo")); expect(db_("n_list").text).toBe(LIST);
  });
  it("does not write over a newer note", async () => {
    await start(); await begin(); await toEnd();
    db_("n_list").text = `${LIST}Added elsewhere`;
    await press(all('[role="radio"]').find((r) => r.textContent?.startsWith("Under"))); await press(named("Write the result"));
    expect(host.querySelector('.go-foot [role="alert"]')?.textContent).toContain("This note changed just now"); expect(db_("n_list").text).toBe(`${LIST}Added elsewhere`);
  });
  it("a step that went wrong says so the next time, and no longer once it went well", async () => {
    await start(); await begin(); await toEnd(); await press(named("Finish without writing"));
    expect(db.list).toHaveLength(2);
    await later(3 * 86_400_000);
    await press(await more("Go through")); await key("d"); expect(host.querySelector(".go-before")).toBeNull(); await key("d");
    expect(host.querySelector(".go-before")?.textContent).toBe("Last time, 24 Dec: It did not light");
    await key("d"); await key("d"); expect(host.querySelector(".go-head h3")?.textContent).toBe("All 4 steps done"); await press(named("Finish without writing"));
    await press(await more("Go through")); await key("d"); await key("d"); expect(words()).toBe("Lamp off"); expect(host.querySelector(".go-before")).toBeNull();
  });
  it("can be asked for early, and the steps are gone back to", async () => {
    await start(); await begin(); await key("d");
    await press(host.querySelector<HTMLElement>('.go .bar [aria-label="More"]')); await press(all('[role="menuitem"]').find((b) => b.textContent === "Stop here and see the result"));
    expect(host.querySelector(".go-head h3")?.textContent).toBe("1 of 4 steps done"); expect(host.querySelector(".go-group")?.textContent).toContain("Not reached");
    await press(named("Back to the steps")); expect(count()).toBe("Step 2 of 4");
  });
});

it("the menu of ticked to-dos offers it too", async () => {
  db_("n_list").text = LIST.replace("[ ] Oven", "[x] Oven");
  await start(); await openNote("Closing up"); await later(200);
  await press(named("1 ticked. Use the list again or remove them"));
  await press(all('[role="menuitem"]').find((b) => b.textContent?.startsWith("Go through this list…"))); await vi.dynamicImportSettled(); await later(50);
  expect(count()).toBe("Step 1 of 4");
});
