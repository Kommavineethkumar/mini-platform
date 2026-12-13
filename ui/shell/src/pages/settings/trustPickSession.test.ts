// @vitest-environment happy-dom
// Round two hundred and thirty-eight: the Trust ledger's Sort, Source and list kept across a reload of the same window, in this
// window's sessionStorage, only while What it can touch is on, read only when a ledger opens, the search never written, and what
// is read checked against the known picks.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  DEFAULT_PICK, PICK_STORAGE_KEY, PICK_STORED_MAX, forgetLedgerPicks, openLedgerPick, parseStoredPicks, rememberPick, rememberedPick,
} from "./trustPick";

let getItem: MockInstance<Storage["getItem"]>;
let setItem: MockInstance<Storage["setItem"]>;
const storedNow = () => sessionStorage.getItem(PICK_STORAGE_KEY);
/** A reload of the window: the module's memory goes, the window's session storage stays. */
const reload = () => { forgetLedgerPicks(); };

beforeEach(() => {
  sessionStorage.clear();
  forgetLedgerPicks();
  getItem = vi.spyOn(sessionStorage, "getItem");
  setItem = vi.spyOn(sessionStorage, "setItem");
});
afterEach(() => { vi.restoreAllMocks(); forgetLedgerPicks(); sessionStorage.clear(); });

const keyCalls = (spy: { mock: { calls: readonly (readonly unknown[])[] } }) => spy.mock.calls.filter(([k]) => k === PICK_STORAGE_KEY).length;

describe("reading what this window kept", () => {
  it("keeps only known places and known values", () => {
    expect(parseStoredPicks(JSON.stringify({ settings: { sort: "used", source: "task", view: "blocks" }, sheet: { sort: "newest" } })))
      .toEqual({ settings: { sort: "used", source: "task", view: "blocks" }, sheet: { sort: "newest" } });
    expect(parseStoredPicks(JSON.stringify({ settings: { sort: "loudest", source: "everyone", view: "maybe" } }))).toEqual({});
    expect(parseStoredPicks(JSON.stringify({ settings: { sort: "used", source: 3, view: null } }))).toEqual({ settings: { sort: "used" } });
    expect(parseStoredPicks(JSON.stringify({ window: { sort: "used" }, __proto__: { sort: "used" } }))).toEqual({});
    // Names that only an object's prototype holds are not picks.
    expect(parseStoredPicks(JSON.stringify({ settings: { sort: "toString", source: "constructor", view: "hasOwnProperty" } }))).toEqual({});
  });

  it("never takes a search from storage", () => {
    expect(parseStoredPicks(JSON.stringify({ settings: { sort: "used", query: "secret" } }))).toEqual({ settings: { sort: "used" } });
  });

  it("ignores a broken, long or odd entry whole", () => {
    expect(parseStoredPicks(null)).toEqual({});
    expect(parseStoredPicks("")).toEqual({});
    expect(parseStoredPicks("{not json")).toEqual({});
    expect(parseStoredPicks("[1,2]")).toEqual({});
    expect(parseStoredPicks("\"used\"")).toEqual({});
    expect(parseStoredPicks(JSON.stringify({ settings: ["used"] }))).toEqual({});
    const long = JSON.stringify({ settings: { sort: "used" }, pad: "x".repeat(PICK_STORED_MAX) });
    expect(long.length).toBeGreaterThan(PICK_STORED_MAX);
    expect(parseStoredPicks(long)).toEqual({});
  });
});

describe("the picks across a reload, with What it can touch on", () => {
  it("opens with the Sort, Source and list the person left, and no search", () => {
    expect(openLedgerPick("settings", true)).toEqual(DEFAULT_PICK);
    rememberPick("settings", { sort: "used" }, true);
    rememberPick("settings", { view: "blocks" }, true);
    rememberPick("settings", { source: "guest" }, true);
    rememberPick("settings", { query: "mail.google.com secret" }, true);
    expect(storedNow()).not.toContain("secret");
    expect(storedNow()).not.toContain("query");
    reload();
    expect(rememberedPick("settings")).toEqual(DEFAULT_PICK);
    expect(openLedgerPick("settings", true)).toEqual({ sort: "used", source: "guest", view: "blocks", query: "" });
  });

  it("keeps Settings and the pane's sheet apart, and writing one leaves the other as stored", () => {
    openLedgerPick("sheet", true);
    rememberPick("sheet", { source: "task" }, true);
    reload();
    openLedgerPick("settings", true);
    rememberPick("settings", { sort: "newest" }, true);
    reload();
    expect(openLedgerPick("settings", true)).toEqual({ ...DEFAULT_PICK, sort: "newest" });
    expect(openLedgerPick("sheet", true)).toEqual({ ...DEFAULT_PICK, source: "task" });
  });

  it("lets a pick made since the window loaded win over what was stored", () => {
    sessionStorage.setItem(PICK_STORAGE_KEY, JSON.stringify({ settings: { sort: "used" } }));
    rememberPick("settings", { sort: "newest" });
    expect(openLedgerPick("settings", true).sort).toBe("newest");
  });

  it("ignores what it cannot read and opens at the defaults", () => {
    sessionStorage.setItem(PICK_STORAGE_KEY, "{\"settings\":");
    expect(openLedgerPick("settings", true)).toEqual(DEFAULT_PICK);
    sessionStorage.setItem(PICK_STORAGE_KEY, JSON.stringify({ settings: { sort: "used", source: "nobody", query: "x" } }));
    expect(openLedgerPick("settings", true)).toEqual({ ...DEFAULT_PICK, sort: "used" });
  });

  it("writes nothing until a ledger has opened and read the window's storage, and nothing for a search alone", () => {
    rememberPick("settings", { sort: "used" }, true);
    expect(keyCalls(setItem)).toBe(0);
    expect(keyCalls(getItem)).toBe(0);
    openLedgerPick("settings", true);
    expect(keyCalls(getItem)).toBe(1);
    rememberPick("settings", { query: "notes" }, true);
    expect(keyCalls(setItem)).toBe(1);
    rememberPick("settings", { query: "notes again" }, true);
    expect(keyCalls(setItem)).toBe(1);
    expect(JSON.parse(storedNow() ?? "{}")).toEqual({ settings: { sort: "used", source: "all", view: "yes" } });
  });

  it("keeps working when storage refuses", () => {
    getItem.mockImplementation(() => { throw new Error("refused"); });
    setItem.mockImplementation(() => { throw new Error("full"); });
    expect(openLedgerPick("settings", true)).toEqual(DEFAULT_PICK);
    rememberPick("settings", { sort: "used" }, true);
    expect(rememberedPick("settings").sort).toBe("used");
  });
});

describe("with What it can touch off", () => {
  it("reads and writes nothing, and a reload forgets the picks as before", () => {
    sessionStorage.setItem(PICK_STORAGE_KEY, JSON.stringify({ settings: { sort: "used" } }));
    setItem.mockClear();
    expect(openLedgerPick("settings", false)).toEqual(DEFAULT_PICK);
    rememberPick("settings", { sort: "newest", view: "blocks" }, false);
    expect(rememberedPick("settings")).toEqual({ ...DEFAULT_PICK, sort: "newest", view: "blocks" });
    reload();
    expect(openLedgerPick("settings", false)).toEqual(DEFAULT_PICK);
    expect(keyCalls(getItem)).toBe(0);
    expect(keyCalls(setItem)).toBe(0);
  });

  it("does not write once the lab is turned off after a read", () => {
    openLedgerPick("settings", true);
    rememberPick("settings", { sort: "used" }, false);
    expect(keyCalls(setItem)).toBe(0);
  });
});

describe("loading the module", () => {
  it("reads nothing from storage", async () => {
    vi.resetModules();
    getItem.mockClear();
    await import("./trustPick");
    expect(getItem).not.toHaveBeenCalled();
  });
});
