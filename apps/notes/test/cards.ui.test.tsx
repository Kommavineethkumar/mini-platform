// @vitest-environment happy-dom
// "See your notes as cards" (labs) as a person meets it: the view runs against the real worker on a storage in memory.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import { capabilitiesFor, collabScopeKey, type CollabScope } from "@mini/types";
import type { Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const at = vi.hoisted(() => ({
  fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>,
  settings: {} as Record<string, unknown>, collab: undefined as unknown, reads: [] as string[], listFails: false,
  settingsCbs: new Set<(s: Record<string, unknown>) => void>(), storageCbs: new Set<(e: unknown) => void>(), commands: new Set<(c: unknown) => void>(),
  before: undefined as (() => void) | undefined,
  held: new Map<string, { started: boolean; until: Promise<void> }>(),
  toast: vi.fn(), toastError: vi.fn(), updateSettings: vi.fn(),
}));
vi.mock("../src/api", () => {
  const ctx = () => at.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error)?.message ?? e),
    api: {
      list: async () => (await worker["notes.list.v1"]({}, ctx())).notes,
      get: async (id: string) => (await worker["notes.get.v1"]({ id }, ctx())).note,
      search: async (query: string) => (await worker["notes.search.v1"]({ query, limit: 100 }, ctx())).notes,
      create: (text: string) => worker["notes.create.v1"]({ text }, ctx()),
      update: async (id: string, patch: { text?: string; pinned?: boolean }, _ws?: string, expectedUpdatedAt?: number) => { at.before?.(); return (await worker["notes.update.v1"]({ id, ...patch, ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }) }, ctx())).note; },
      toTrash: vi.fn(), fromTrash: vi.fn(), remove: async (id: string) => (await worker["notes.delete.v1"]({ id }, ctx())).deleted, restore: vi.fn(),
      trash: async () => (await worker["notes.trash.list.v1"]({}, ctx())).notes, revisions: async () => [], restoreRevision: vi.fn(),
    },
  };
});
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1", account: "acc_1", org: "org_1" }, get settings() { return at.settings; }, get collab() { return at.collab; }, view: { params: {}, slot: "pane" },
    kv: {
      get: async (key: string) => { at.reads.push(key); return at.fake.store.get(key) ?? null; }, set: async (key: string, value: unknown) => { at.fake.store.set(key, value); },
      list: async (prefix: string) => { at.reads.push(prefix); if (at.listFails) throw new Error("The disk is busy."); return [...at.fake.store.keys()].filter((k) => k.startsWith(prefix)).sort(); },
      getMany: async (keys: string[]) => {
        const values = Object.fromEntries(keys.map((k) => [k, at.fake.store.get(k)]));
        const key = keys.find((k) => at.held.has(k)), waiting = key ? at.held.get(key) : undefined;
        if (key && waiting) { at.held.delete(key); waiting.started = true; await waiting.until; }
        return values;
      },
    },
    on: (name: string, cb: (s: never) => void) => { const all = (name === "settings" ? at.settingsCbs : name === "storage.changed" ? at.storageCbs : name === "command" ? at.commands : new Set()) as Set<unknown>; all.add(cb); return () => all.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: at.toast, toastError: at.toastError, openView: vi.fn() }, updateSettings: at.updateSettings,
  },
}));
import { createCollabRoom, type CollabHost } from "@mini/sdk";
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const DAY = 86_400_000, HOURS = 3_600_000;
const put = (id: string, text: string, ago: number, more: Partial<Note> = {}) => at.fake.store.set(`note:${id}`, { id, text, pinned: false, createdAt: Date.now() - ago, updatedAt: Date.now() - ago, ...more });
const stored = (id: string) => at.fake.store.get(`note:${id}`) as Note;
const start = async (settings: Record<string, unknown> = { labsCards: true }, cards = true) => {
  at.settings = settings;
  if (cards) at.fake.store.set("cards:view", { on: true, by: "day" });
  await act(async () => { render(<App />, host); }); await tick();
};
const cards = () => [...host.querySelectorAll<HTMLElement>(".note-card")];
const titles = () => cards().map((c) => c.querySelector(".title")?.textContent);
const groups = () => [...host.querySelectorAll(".cards-name")].map((h) => h.textContent);
const card = (id: string) => { const el = host.querySelector<HTMLElement>(`.note-card[data-row="${id}"]`); if (!el) throw new Error(`no card ${id}`); return el; };
const button = (name: string | RegExp, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => { const said = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? said === name : name.test(said); });
const press = async (el: Element | null | undefined, init: MouseEventInit = {}) => { expect(el).toBeTruthy(); await act(async () => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); }); await tick(); };
const key = async (el: Element | null, k: string, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }); await act(async () => { el?.dispatchEvent(e); }); await tick(); return e; };
const focus = async (el: HTMLElement) => { await act(async () => { el.focus(); el.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); }); };
const here = () => (document.activeElement as HTMLElement | null)?.dataset.row;
const box = () => host.querySelector<HTMLTextAreaElement>("textarea.body");
const said = () => host.querySelector(".sr-only[role=status]")?.textContent;

// The cards' code comes when they are first shown; here it is there already.
beforeAll(async () => { await import("../src/cards/CardGrid"); });
beforeEach(() => {
  vi.clearAllMocks();
  at.fake = fakeCtx(); at.collab = undefined; at.reads = []; at.before = undefined; at.listFails = false; at.held.clear();
  put("n_pin", "Studio\n- [x] Proofs\n- [ ] Frames\n- [ ] Van #studio", 9 * DAY, { pinned: true });
  put("n_a", "Kitchen budget\nUnder what we said. #home", 0);
  put("n_b", "Lisbon\n\n> Tram early\n\n#trip", 1000);
  put("n_c", "Old map", 400 * DAY, { kind: "clip" });
});
afterEach(async () => { render(null, host); await tick(2); });

describe("the switch and the choice", () => {
  it("off: no choice, no cards, and what was chosen before is not even read", async () => {
    at.fake.store.set("cards:view", { on: true, by: "tag" });
    await start({}, false);
    expect(button("Show as cards")).toBeUndefined();
    expect(cards()).toEqual([]);
    expect(at.reads).not.toContain("cards:view");
    expect(host.querySelector(".list .item")).toBeTruthy();
  });
  it("one press lays the notes out over the pane, pinned first, then by day; another brings the list back; it is remembered", async () => {
    await start({ labsCards: true }, false);
    expect(button("Show as cards")?.getAttribute("aria-pressed")).toBe("false");
    await press(button("Show as cards"));
    expect(titles()).toEqual(["Studio", "Kitchen budget", "Lisbon", "Old map"]);
    expect(groups()[0]).toBe("Pinned");
    expect(host.querySelector(".editor")).toBeNull();
    expect(at.fake.store.get("cards:view")).toMatchObject({ on: true, by: "day" });
    await press(button("Show as cards"));
    expect(cards()).toEqual([]);
    expect(host.querySelector(".editor")).toBeTruthy();
    expect(at.fake.store.get("cards:view")).toMatchObject({ on: false, by: "day" });
  });
  it("chosen while a note is open: its words are saved and it is closed first", async () => {
    await start({ labsCards: true }, false);
    await press(host.querySelector('.item[data-row="n_a"]'));
    await act(async () => { const ta = box(); if (ta) { ta.value += " More."; ta.dispatchEvent(new InputEvent("input", { bubbles: true })); } });
    await press(button("Show as cards"));
    expect(stored("n_a").text).toMatch(/More\.$/);
    expect(cards()).toHaveLength(4);
  });
  it("switched off while the cards show, the list is there again", async () => {
    await start();
    expect(cards()).toHaveLength(4);
    at.settings = {};
    await act(async () => { for (const cb of at.settingsCbs) cb({}); }); await tick();
    expect(cards()).toEqual([]);
    expect(host.querySelectorAll(".list .item")).toHaveLength(4);
  });
});

describe("the groups", () => {
  const by = async (name: string) => { await press(button(/^Arrange the cards/)); const pick = [...document.querySelectorAll<HTMLInputElement>(".cards-picks label")].find((l) => l.textContent === name)?.querySelector("input"); expect(pick).toBeTruthy(); await act(async () => { pick?.click(); }); await tick(); await key(document.activeElement, "Escape"); };
  it("by tag and by kind, and the choice is kept", async () => {
    await start();
    await by("Tag");
    expect(groups()).toEqual(["Pinned", "#home", "#trip", "No tag"]);
    await by("Kind");
    expect(groups()).toEqual(["Pinned", "Notes", "Clips"]);
    expect(at.fake.store.get("cards:view")).toMatchObject({ on: true, by: "kind" });
  });
  it("the same order as the list's is asked for in the same menu", async () => {
    await start();
    await by("Title");
    expect(at.updateSettings).toHaveBeenCalledWith({ sort: "title" });
  });
  it("by month, without groups, and by the day they were made", async () => {
    put("n_old", "Written long ago, changed now", 0, { createdAt: Date.now() - 800 * DAY });
    await start();
    await by("No groups");
    expect(groups()).toEqual(["Pinned", "Other notes"]);
    await by("Last made");
    expect(titles().slice(1)).toEqual(["Kitchen budget", "Lisbon", "Old map", "Written long ago, changed now"]);
    expect(at.updateSettings).not.toHaveBeenCalled();
    await by("Month");
    expect(groups()[0]).toBe("Pinned");
    expect(groups().at(-1)).toBe(new Date(Date.now() - 800 * DAY).toLocaleDateString(undefined, { month: "long", year: "numeric" }));
  });
  it("one is closed to its name and opened again, and stays so", async () => {
    await start();
    await by("Tag");
    const fold = () => [...host.querySelectorAll<HTMLElement>(".cards-fold")].find((b) => b.textContent?.includes("#home"));
    await press(fold());
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
    expect(titles()).not.toContain("Kitchen budget");
    expect(at.fake.store.get("cards:view")).toMatchObject({ closed: ["tag #home"] });
    await press(fold());
    expect(titles()).toContain("Kitchen budget");
  });
  it("+ and - change the size, and a cover and an icon stand on the card unless they are switched off", async () => {
    put("n_a", "Kitchen budget\nUnder what we said. #home", 0, { look: { icon: "🍳", cover: "gradient:dawn" } });
    await start();
    expect(card("n_a").querySelector('.look-cover[data-cover="gradient:dawn"]')).toBeTruthy();
    await focus(card("n_a"));
    await key(card("n_a"), "+");
    expect(host.querySelector(".cards")?.getAttribute("data-size")).toBe("l");
    expect(here()).toBe("n_a");
    await press(button(/^Arrange the cards/)); await press(document.querySelector('[role="switch"]'));
    expect(card("n_a").querySelector(".look-cover")).toBeNull();
    expect(card("n_a").querySelector(".look-icon")?.textContent).toBe("🍳");
  });
  it("a card says its title, marks and day, and its place in the group", async () => {
    await start();
    expect(card("n_pin").getAttribute("aria-label")).toMatch(/^Studio, pinned, 2 open to-dos, /);
    expect(card("n_c").getAttribute("aria-label")).toMatch(/^Old map, clip, /);
    const body = document.getElementById(card("n_pin").getAttribute("aria-describedby") ?? "");
    expect(body?.textContent).toBe("Done: ProofsTo do: FramesTo do: Van #studio");
    expect(card("n_pin").closest("li")?.getAttribute("aria-setsize")).toBe("1");
  });
});

describe("to a note and back", () => {
  it("a press opens the note in the cards' place, and Back returns the keyboard to its card", async () => {
    await start();
    await focus(card("n_b")); await press(card("n_b"));
    expect(box()?.value).toMatch(/^Lisbon/);
    expect(host.querySelector(".list")).toBeNull();
    await press(button("Back to notes"));
    expect(cards()).toHaveLength(4);
    expect(here()).toBe("n_b");
  });
  it("Escape goes out of the words first, then back; one that something else used does neither", async () => {
    await start();
    await focus(card("n_b")); await press(card("n_b"));
    box()?.focus();
    const used = (e: Event) => e.preventDefault();
    box()?.addEventListener("keydown", used);
    await key(box(), "Escape");
    expect(document.activeElement).toBe(box());
    box()?.removeEventListener("keydown", used);
    await key(box(), "Escape");
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toBe("Back to notes");
    await key(document.activeElement, "Escape");
    expect(here()).toBe("n_b");
  });
  it("an edited note keeps its place for now, and stands where it belongs at the next look", async () => {
    await start();
    await focus(card("n_c")); await press(card("n_c"));
    await act(async () => { const ta = box(); if (ta) { ta.value = "Old map, found"; ta.dispatchEvent(new InputEvent("input", { bubbles: true })); } });
    await press(button("Back to notes"));
    expect(stored("n_c").text).toBe("Old map, found");
    expect(titles()).toEqual(["Studio", "Kitchen budget", "Lisbon", "Old map, found"]);
    expect(here()).toBe("n_c");
    await press(button("Show as cards")); await press(button("Show as cards"));
    expect(titles()).toEqual(["Studio", "Old map, found", "Kitchen budget", "Lisbon"]);
  });
});

describe("the keyboard", () => {
  it("one Tab stop; the arrows go by row and column, and Home and End to the ends", async () => {
    await start();
    expect(cards().filter((c) => c.tabIndex === 0)).toHaveLength(1);
    await focus(card("n_pin"));
    const went: (string | undefined)[] = [];
    for (const k of ["ArrowDown", "ArrowRight", "End", "ArrowUp", "Home", "ArrowUp"]) { await key(document.activeElement, k); went.push(here()); }
    expect(went).toEqual(["n_a", "n_b", "n_c", "n_a", "n_pin", "n_pin"]);
    expect(cards().filter((c) => c.tabIndex === 0).map((c) => c.dataset.row)).toEqual(["n_pin"]);
  });
  it("leaves keys that belong to something else alone", async () => {
    await start();
    await focus(card("n_a"));
    for (const init of [{ altKey: true }, { metaKey: true }, { isComposing: true }]) expect((await key(document.activeElement, "ArrowRight", init)).defaultPrevented).toBe(false);
    expect(here()).toBe("n_a");
  });
});

describe("a to-do ticked on its card", () => {
  it("a press on its box ticks that line and nothing else, and the note stays closed", async () => {
    await start();
    await press(card("n_pin").querySelectorAll(".cb-box")[2]);
    expect(stored("n_pin").text).toBe("Studio\n- [x] Proofs\n- [ ] Frames\n- [x] Van #studio");
    expect(box()).toBeNull();
    expect(said()).toBe("Ticked “Van #studio”.");
    expect(at.toast).toHaveBeenCalledWith("Ticked “Van #studio”", "Undo");
  });
  it("Space ticks the next open one, never opens a checklist, and Undo puts the last one back", async () => {
    await start();
    await focus(card("n_pin"));
    await key(card("n_pin"), " ");
    expect(stored("n_pin").text).toContain("- [x] Frames");
    await key(card("n_pin"), " ");
    expect(stored("n_pin").text).toContain("- [x] Van");
    expect((await key(card("n_pin"), " ")).defaultPrevented).toBe(true);
    expect(box()).toBeNull();
    await act(async () => { for (const cb of at.commands) cb({ name: "toast.action", args: { action: "Undo" } }); }); await tick();
    expect(stored("n_pin").text).toBe("Studio\n- [x] Proofs\n- [x] Frames\n- [ ] Van #studio");
    expect((await key(card("n_a"), " ")).defaultPrevented).toBe(false);
  });
  it("a note that changed meanwhile is read again: the to-do is found by its words, and newer words are never lost", async () => {
    await start();
    let once = true;
    at.before = () => { if (once) { once = false; put("n_pin", "Studio\nA line from elsewhere\n- [x] Proofs\n- [ ] Frames\n- [ ] Van #studio", 0, { pinned: true }); } };
    await press(card("n_pin").querySelectorAll(".cb-box")[1]);
    expect(stored("n_pin").text).toBe("Studio\nA line from elsewhere\n- [x] Proofs\n- [x] Frames\n- [ ] Van #studio");
    put("n_pin", "Studio\nNo list any more", 0, { pinned: true });
    await press(card("n_pin").querySelectorAll(".cb-box")[2]);
    expect(stored("n_pin").text).toBe("Studio\nNo list any more");
    expect(at.toastError).toHaveBeenCalledWith(expect.stringContaining("nothing was changed"));
  });
});

describe("search, filters and what is not there", () => {
  const look = async (words: string) => { await act(async () => { const f = host.querySelector<HTMLInputElement>(".list-head input"); if (f) { f.value = words; f.dispatchEvent(new InputEvent("input", { bubbles: true })); } }); await act(async () => { await new Promise((r) => setTimeout(r, 220)); }); await tick(); };
  it("a search shows its matches without groups, the words marked; the kind's filter works on it as on the list", async () => {
    await start();
    await look("tram");
    expect(titles()).toEqual(["Lisbon"]);
    expect(groups()).toEqual([]);
    expect(card("n_b").querySelector("mark")?.textContent).toBe("Tram");
    await look("zebra");
    expect(host.textContent).toContain("No matches");
    await look("");
    await press(button(/^Clips/));
    expect(titles()).toEqual(["Old map"]);
  });
  it("no notes: the list's own words; one note: one card", async () => {
    at.fake.store.clear();
    await start();
    expect(host.textContent).toContain("No notes yet");
    expect(button("New note")).toBeTruthy();
    render(null, host);
    put("n_1", "Alone", 0);
    await start();
    expect(titles()).toEqual(["Alone"]);
    expect(groups()).toEqual(["Today"]);
  });
  it("Trash is a list as always", async () => {
    await start();
    await press(button(/^Trash/));
    expect(cards()).toEqual([]);
    expect(host.textContent).toContain("Trash is empty");
    expect(host.querySelector(".editor")).toBeTruthy();
    await press(button("Show all notes"));
    expect(cards()).toHaveLength(4);
  });
});

describe("picking (labsPickNotes)", () => {
  it("Ctrl and a press, Space and Shift with an arrow pick; Space then ticks nothing", async () => {
    await start({ labsCards: true, labsPickNotes: true });
    const picked = () => [...host.querySelectorAll<HTMLElement>(".card-cell[data-picked] .note-card")].map((c) => c.dataset.row);
    await press(card("n_a"), { ctrlKey: true });
    expect(picked()).toEqual(["n_a"]);
    await key(card("n_a"), "ArrowRight", { shiftKey: true });
    expect(picked()).toEqual(["n_a", "n_b"]);
    await key(card("n_pin"), " ");
    expect(picked()).toEqual(["n_pin", "n_a", "n_b"]);
    expect(stored("n_pin").text).toContain("- [ ] Frames");
    expect(host.querySelector(".pick-bar")?.textContent).toContain("3 picked");
  });
});

describe("a library past the listed 200", () => {
  const many = (n: number) => { for (let i = 0; i < n; i++) put(`n_x${String(i).padStart(4, "0")}`, `Page ${i}\nold words${i % 50 ? "" : " #rare"}`, 2 * DAY + i * 6 * HOURS); };
  const waitFor = async (ok: () => boolean) => { for (let i = 0; i < 60 && !ok(); i++) await tick(3); expect(ok()).toBe(true); };
  const total = () => [...host.querySelectorAll(".cards-n")].length;
  it("draws only the cards near the screen, and reads the older notes only when they are needed", async () => {
    many(420);
    await start();
    expect(cards().length).toBeLessThan(60);
    expect(at.reads).not.toContain("note:");
    await focus(card("n_pin"));
    await key(document.activeElement, "End");
    await waitFor(() => at.reads.includes("note:") && !host.querySelector(".cards-end"));
    await key(document.activeElement, "End");
    expect(here()).toBe("n_c"); // 400 days old: past the 200 that are listed
    await key(document.activeElement, "Home");
    expect(here()).toBe("n_pin");
    expect(total()).toBeGreaterThan(0);
  });
  it("a filter looks through the older ones too, and one that goes to Trash elsewhere goes from the cards", async () => {
    many(420);
    await start();
    await press(button(/^#rare/));
    await waitFor(() => titles().includes("Page 400"));
    expect(titles()).toHaveLength(9);
    at.fake.store.set("note:n_x0400", { ...stored("n_x0400"), trashedAt: Date.now() });
    await act(async () => { for (const cb of at.storageCbs) cb({ key: "note:n_x0400", workspace: "local:ws_1" }); await new Promise((r) => setTimeout(r, 340)); }); await tick();
    expect(titles()).not.toContain("Page 400");
  });
  const holdRead = (id: string) => {
    let release = () => {};
    const waiting = { started: false, until: new Promise<void>((r) => { release = r; }) };
    at.held.set(`note:${id}`, waiting);
    return { waiting, release };
  };
  const changed = async (...ids: string[]) => {
    await act(async () => {
      for (const id of ids) for (const cb of at.storageCbs) cb({ key: `note:${id}`, workspace: "local:ws_1" });
      await new Promise((r) => setTimeout(r, 340));
    });
    await tick();
  };
  const lab = async (on: boolean) => {
    at.settings = on ? { labsCards: true } : {};
    await act(async () => { for (const cb of at.settingsCbs) cb(at.settings); }); await tick();
  };
  const olderCard = "n_x0400", sibling = "n_x0350";
  const retitle = (id: string, title: string) => at.fake.store.set(`note:${id}`, { ...stored(id), text: `${title}\n#rare` });
  const rare = async () => { many(420); await start(); await press(button(/^#rare/)); await waitFor(() => titles().includes("Page 400")); };

  it("a retired older-card refresh cannot rewrite the reopened cards", async () => {
    await rare();
    retitle(olderCard, "Old captured title");
    const held = holdRead(olderCard);
    try {
      await changed(olderCard);
      expect(held.waiting.started).toBe(true);
      await lab(false);
      expect(cards()).toEqual([]);
      retitle(olderCard, "Current reopened title");
      await lab(true);
      await waitFor(() => titles().includes("Current reopened title"));
      expect(titles()).toContain("Page 350");
      await act(async () => held.release()); await tick();
      expect(titles()).toContain("Current reopened title");
      expect(titles()).not.toContain("Old captured title");
      expect(titles()).toContain("Page 350");
      retitle(olderCard, "Current refreshed title");
      await changed(olderCard);
      expect(titles()).toContain("Current refreshed title");
      at.fake.store.set(`note:${olderCard}`, { ...stored(olderCard), trashedAt: Date.now() });
      await changed(olderCard);
      expect(titles()).not.toContain("Current refreshed title");
      expect(titles()).toContain("Page 350");
    } finally { held.release(); }
  });

  it("older-card refreshes are ordered per card, not by when a read finishes", async () => {
    await rare();
    retitle(olderCard, "Old in-flight title");
    retitle(sibling, "Confirmed sibling title");
    const held = holdRead(olderCard);
    try {
      await changed(olderCard, sibling);
      expect(held.waiting.started).toBe(true);
      retitle(olderCard, "New confirmed title");
      await changed(olderCard);
      expect(titles()).toContain("New confirmed title");
      expect(titles()).toContain("Page 350");
      await act(async () => held.release()); await tick();
      expect(titles()).toContain("New confirmed title");
      expect(titles()).not.toContain("Old in-flight title");
      expect(titles()).toContain("Confirmed sibling title");
    } finally { held.release(); }
  });

  it("says so when they cannot be read, and tries again", async () => {
    many(420); at.listFails = true;
    await start();
    await focus(card("n_pin")); await key(document.activeElement, "End");
    await waitFor(() => !!host.querySelector(".cards-end")?.textContent?.includes("The disk is busy."));
    at.listFails = false;
    await press(button("Try again"));
    await waitFor(() => !host.querySelector(".cards-end"));
  });
});

it("a team's notes: a viewer sees them as cards, nothing on them can be ticked, and nothing is looked for on this device", async () => {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "local:ws_1" };
  const scope = { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role: "viewer", capabilities: capabilitiesFor("viewer", "workspace"), self: { id: "usr_me", name: "Me" } } as CollabScope;
  const rooms: { close(): void }[] = [];
  const kv = { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] };
  const room = async (name: string, opts: object = {}) => {
    const made = await createCollabRoom({ kv, scope: () => scope, onScope: () => () => {}, workspace: () => "local:ws_1", appId: () => "dev.mini.notes" } as unknown as CollabHost, name, { ...opts, driver: () => ({
      load: async () => ({ head: 2, ops: name === "notes" ? ["Rota\n- [ ] Call Noor", "Budget"].map((text, i) => ({ op: "set", id: `n_${i}`, seq: i + 1, value: { id: `n_${i}`, text, pinned: false, createdAt: 1, updatedAt: Date.now() - i } })) : [] }),
      send: async () => ({ head: 2, applied: [], rejected: [] }), presence() {}, listen: () => () => {}, close() {},
    }) } as never);
    rooms.push(made);
    return made;
  };
  at.collab = { scope: () => scope, teamScope: () => scope, onScope: () => () => {}, room, setMode: vi.fn() };
  await start(); await tick(30);
  expect(titles()).toEqual(["Rota", "Budget"]);
  expect(button("New note")?.hasAttribute("disabled")).toBe(true);
  expect(host.querySelector("[data-tick]")).toBeNull();
  await press(card("n_0"));
  expect(box()).toBeFalsy();
  await showWords(host);
  expect(box()?.getAttribute("aria-readonly")).toBe("true");
  expect(at.reads).not.toContain("note:");
  for (const r of rooms) r.close();
});
