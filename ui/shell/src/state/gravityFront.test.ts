// @vitest-environment happy-dom
// Gravity (lab, design hub sidebar.html#gravity, "you open ADMP audit design, and Elasticsearch bulk API is cited in it"): the
// note open in a Notes pane as the thing in front, and which sunk tabs it makes relevant. Message checks, the per-pane store
// and the pure relation. The offer itself: frame/sidebar/gravity.frontNote.ui.test.ts; the wiring: frame/gravityNotes.ui.test.ts.
import { beforeEach, describe, expect, it } from "vitest";
import { BESIDE_WHEN, clearFrontNotes, firstOffer, frontNotes, noteFront, noteInFront, notesBeside, resurfaceOfNote, resurfaceOfNotesBeside } from "./gravityFront";
import type { ShellLayout } from "./layout";
import { FRONT_MAX_PAGES, FRONT_MAX_TABS, frontIdFits, parseGravityFront, type FrontNote } from "./gravityFrontMsg";
import { RESURFACE_MAX } from "./gravityResurface";
import type { SbEntry } from "./sidebarModel";

const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, ...extra });
const note = (extra: Partial<FrontNote> = {}): FrontNote => ({ id: "n_1", title: "ADMP audit design", pages: [], tabs: [], ...extra });

beforeEach(() => clearFrontNotes());

describe("parseGravityFront", () => {
  it("keeps ids, a title and web addresses, and drops the rest", () => {
    const m = parseGravityFront({ type: "gravity.front", note: { id: "n_1", title: "  ADMP   audit design ", pages: ["https://elastic.co/guide/bulk", "mailto:a@b.c", "javascript:alert(1)", 4, "https://elastic.co/guide/bulk"], tabs: ["t1", "", " t2", 5, "t1"], text: "secret words" } });
    expect(m).toEqual({ type: "gravity.front", note: { id: "n_1", title: "ADMP audit design", pages: ["https://elastic.co/guide/bulk"], tabs: ["t1"] } });
    expect(JSON.stringify(m)).not.toContain("secret");
  });

  it("takes null as nothing open, and refuses a note with no id or no title", () => {
    expect(parseGravityFront({ note: null })).toEqual({ type: "gravity.front", note: null });
    expect(parseGravityFront({ note: { title: "A" } })).toBeNull();
    expect(parseGravityFront({ note: { id: " bad id", title: "A" } })).toBeNull();
    expect(parseGravityFront({ note: { id: "n_1", title: "   " } })).toBeNull();
    expect(parseGravityFront({ note: [] })).toBeNull();
    expect(parseGravityFront({})).toBeNull();
  });

  it("reads at most so many pages and tabs", () => {
    const pages = Array.from({ length: 100 }, (_, i) => `https://example.com/p${i}`);
    const tabs = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const m = parseGravityFront({ note: { id: "n_1", title: "A", pages, tabs } });
    expect(m?.note?.pages).toHaveLength(FRONT_MAX_PAGES);
    expect(m?.note?.tabs).toHaveLength(FRONT_MAX_TABS);
  });
});

describe("the note in each Notes pane", () => {
  it("is kept per pane with its pages written as a tab's address compares, and forgotten on null", () => {
    noteFront("notes-1", note({ pages: ["https://www.Elastic.co/guide/bulk/?q=1#x", "https://elastic.co/guide/bulk"] }));
    expect(frontNotes.value.get("notes-1")?.pages).toEqual(["https://elastic.co/guide/bulk"]);
    noteFront("notes-1", null);
    expect(frontNotes.value.size).toBe(0);
  });

  it("is in front only while its Notes pane is the focused one", () => {
    noteFront("notes-1", note());
    expect(noteInFront({ id: "notes-1", appId: NOTES })?.title).toBe("ADMP audit design");
    expect(noteInFront({ id: "notes-2", appId: NOTES })).toBeNull();
    expect(noteInFront({ id: "notes-1", appId: BROWSER })).toBeNull();
    expect(noteInFront(null)).toBeNull();
  });
});

describe("resurfaceOfNote", () => {
  it("offers a sunk tab whose page the note links to, saying it is cited there", () => {
    const es = tab("es", { title: "Elasticsearch bulk API", url: "https://www.elastic.co/guide/bulk?lang=en" });
    const other = tab("other", { url: "https://example.com/x" });
    const r = resurfaceOfNote(note({ pages: ["https://elastic.co/guide/bulk"] }), [es, other]);
    expect(r?.focus).toBeNull();
    expect(r?.about).toBe("ADMP audit design");
    expect(r?.rows.map((x) => [x.entry.id, x.why])).toEqual([["es", "cited in ADMP audit design"]]);
  });

  it("puts the tab it was saved from first, then tabs opened from it, then cited pages", () => {
    const cited = tab("cited", { url: "https://a.example/one" });
    const opened = tab("opened", { from: [{ rel: "opened", id: "n_1", appId: NOTES }] });
    const saved = tab("saved");
    const r = resurfaceOfNote(note({ pages: ["https://a.example/one"], tabs: ["saved"] }), [cited, opened, saved]);
    expect(r?.rows.map((x) => [x.entry.id, x.why])).toEqual([
      ["saved", "saved to ADMP audit design"], ["opened", "opened from ADMP audit design"], ["cited", "cited in ADMP audit design"],
    ]);
  });

  it("names a tab once, never a private, redacted or other app's row, and at most a few", () => {
    const both = tab("both", { url: "https://a.example/one" });
    const priv = tab("priv", { url: "https://a.example/two", private: true });
    const red = tab("red", { url: "https://a.example/three", redacted: true });
    const otherApp: SbEntry = { appId: "dev.mini.terminal", id: "saved", kind: "tab", title: "zsh" };
    const notOpened = tab("notOpened", { from: [{ rel: "opened", id: "n_1", appId: "dev.mini.agent" }] });
    const r = resurfaceOfNote(note({ pages: ["https://a.example/one", "https://a.example/two", "https://a.example/three"], tabs: ["both", "saved"] }), [both, priv, red, otherApp, notOpened]);
    expect(r?.rows.map((x) => x.entry.id)).toEqual(["both"]);
    const many = Array.from({ length: 6 }, (_, i) => tab(`m${i}`, { url: `https://b.example/${i}` }));
    const r2 = resurfaceOfNote(note({ pages: many.map((m) => m.url ?? "") }), many);
    expect(r2?.rows).toHaveLength(RESURFACE_MAX);
    expect(resurfaceOfNote(note({ pages: ["https://b.example/0"] }), [tab("x", { url: "https://b.example/0" })], () => true)).toBeNull();
  });

  it("offers nothing without a note, a sunk tab or a relation, and each offer has its own id", () => {
    const es = tab("es", { url: "https://elastic.co/guide/bulk" });
    expect(resurfaceOfNote(null, [es])).toBeNull();
    expect(resurfaceOfNote(note({ pages: ["https://elastic.co/guide/bulk"] }), [])).toBeNull();
    expect(resurfaceOfNote(note({ pages: ["https://elastic.co/other"] }), [es])).toBeNull();
    const a = resurfaceOfNote(note({ pages: ["https://elastic.co/guide/bulk"] }), [es]);
    const b = resurfaceOfNote(note({ id: "n_2", pages: ["https://elastic.co/guide/bulk"] }), [es]);
    expect(a?.id).not.toBe(b?.id);
  });
});

describe("a note open beside the focused pane", () => {
  const pane = (id: string, appId: string, extra: Record<string, unknown> = {}) => ({ id, appId, viewId: "main", slot: "pane" as const, ...extra });
  const split: ShellLayout = { mode: 3, items: [pane("b", BROWSER), pane("n1", NOTES), pane("n2", NOTES)] };

  it("lists the notes in visible Notes panes left to right, never the focused one", () => {
    noteFront("n1", note({ id: "a", title: "Left" }));
    noteFront("n2", note({ id: "b", title: "Right" }));
    expect(notesBeside(split, "b").map((n) => n.title)).toEqual(["Left", "Right"]);
    expect(notesBeside(split, "n1").map((n) => n.title)).toEqual(["Right"]);
  });

  it("leaves out a column the split does not show, then adds the dock and the sidebar panel", () => {
    noteFront("n1", note({ id: "a", title: "Left" }));
    noteFront("n2", note({ id: "b", title: "Hidden" }));
    noteFront("d", note({ id: "c", title: "Dock" }));
    noteFront("s", note({ id: "d", title: "Panel" }));
    const l: ShellLayout = { mode: 2, items: [pane("b", BROWSER), pane("n1", NOTES), pane("n2", NOTES), { id: "s", appId: NOTES, viewId: "main", slot: "sidebar-panel" }, { id: "d", appId: NOTES, viewId: "main", slot: "dock" }] };
    expect(notesBeside(l, "b").map((n) => n.title)).toEqual(["Left", "Dock", "Panel"]);
  });

  it("reads only Notes panes that told the shell something, and one note open twice once", () => {
    noteFront("b", note({ id: "x", title: "Not a Notes pane" }));
    expect(notesBeside(split, null)).toEqual([]);
    noteFront("n1", note());
    noteFront("n2", note());
    expect(notesBeside(split, "b")).toHaveLength(1);
  });

  it("offers from the first note that relates, saying it is open in another pane", () => {
    const es = tab("es", { title: "Elasticsearch bulk API", url: "https://elastic.co/guide/bulk" });
    const none = note({ id: "a", title: "Shopping", pages: ["https://shop.example/list"] });
    const audit = note({ id: "b", pages: ["https://elastic.co/guide/bulk"] });
    const r = resurfaceOfNotesBeside([none, audit], [es]);
    expect(r?.about).toBe("ADMP audit design");
    expect(r?.when).toBe(BESIDE_WHEN);
    expect(r?.rows.map((x) => [x.entry.id, x.why])).toEqual([["es", "cited in ADMP audit design"]]);
    // The same id as when the note is in front, so Not now on one holds for the other.
    expect(r?.id).toBe(resurfaceOfNote(audit, [es])?.id);
    expect(resurfaceOfNotesBeside([none], [es])).toBeNull();
    expect(resurfaceOfNotesBeside([audit], [es], () => true)).toBeNull();
    expect(resurfaceOfNotesBeside([], [es])).toBeNull();
  });
});

// A file open in the Editor (apps/editor/src/gravityFront.ts) counts as a note: its path is its id, and it is saved from no tab.
describe("a file open in the Editor", () => {
  const EDITOR = "dev.mini.editor";
  const file = (extra: Partial<FrontNote> = {}): FrontNote => ({ id: "docs/audit design.md", title: "audit design.md", pages: ["https://elastic.co/guide/bulk"], tabs: [], ...extra });

  it("takes a folder path as an Editor id and a Notes id only from Notes", () => {
    expect(parseGravityFront({ note: { id: "docs/audit design.md", title: "audit design.md", pages: [] } })?.note?.id).toBe("docs/audit design.md");
    expect(frontIdFits(EDITOR, "docs/audit design.md")).toBe(true);
    expect(frontIdFits(NOTES, "docs/audit design.md")).toBe(false);
    expect(frontIdFits(NOTES, "n_1")).toBe(true);
    expect(frontIdFits(EDITOR, "draft:1")).toBe(false);
    expect(frontIdFits(EDITOR, " lead.md")).toBe(false);
    expect(frontIdFits(BROWSER, "n_1")).toBe(false);
  });

  it("is kept per pane with the app it is open in, and never with a tab it was saved from", () => {
    noteFront("ed-1", file({ tabs: ["t1"], app: "dev.mini.agent" }), EDITOR);
    expect(frontNotes.value.get("ed-1")).toEqual({ id: "docs/audit design.md", title: "audit design.md", pages: ["https://elastic.co/guide/bulk"], tabs: [], app: EDITOR });
    // Notes' own word never carries an app, whatever the message said.
    noteFront("n-1", note({ app: EDITOR }));
    expect(frontNotes.value.get("n-1")?.app).toBeUndefined();
  });

  it("is in front only while its own Editor pane is focused", () => {
    noteFront("ed-1", file(), EDITOR);
    noteFront("n-1", note());
    expect(noteInFront({ id: "ed-1", appId: EDITOR })?.title).toBe("audit design.md");
    expect(noteInFront({ id: "ed-1", appId: NOTES })).toBeNull();
    expect(noteInFront({ id: "n-1", appId: EDITOR })).toBeNull();
  });

  it("offers what it cites or opened, named by the file, with its own id", () => {
    noteFront("ed-1", file(), EDITOR);
    const f = noteInFront({ id: "ed-1", appId: EDITOR });
    const cited = tab("cited", { url: "https://www.elastic.co/guide/bulk/" });
    const opened = tab("opened", { from: [{ rel: "opened", id: "docs/audit design.md", appId: EDITOR }] });
    const notesOpened = tab("notesOpened", { from: [{ rel: "opened", id: "docs/audit design.md", appId: NOTES }] });
    const r = resurfaceOfNote(f, [cited, opened, notesOpened]);
    expect(r?.rows.map((x) => [x.entry.id, x.why])).toEqual([["opened", "opened from audit design.md"], ["cited", "cited in audit design.md"]]);
    expect(r?.id.startsWith(`${EDITOR}\u001f`)).toBe(true);
    const asNote = resurfaceOfNote({ ...file(), id: "n_1" }, [cited]);
    expect(asNote?.id).not.toBe(r?.id);
  });

  it("counts beside you like a note, in the order the panes are shown", () => {
    const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", slot: "pane" as const });
    const l: ShellLayout = { mode: 3, items: [pane("b", BROWSER), pane("ed-1", EDITOR), pane("n-1", NOTES)] };
    noteFront("ed-1", file(), EDITOR);
    noteFront("n-1", note());
    expect(notesBeside(l, "b").map((n) => n.title)).toEqual(["audit design.md", "ADMP audit design"]);
    // A word kept for a pane under another app (the pane was reused) is not read.
    noteFront("b", file(), EDITOR);
    expect(notesBeside(l, "ed-1").map((n) => n.title)).toEqual(["ADMP audit design"]);
  });
});

describe("firstOffer, the next reason after Not now", () => {
  const es = tab("es", { url: "https://elastic.co/guide/bulk" });
  const a = () => resurfaceOfNote(note({ id: "a", title: "First" }), [es]);
  const b = () => resurfaceOfNote(note({ id: "b", title: "Second", pages: ["https://elastic.co/guide/bulk"] }), [es]);
  const c = () => resurfaceOfNote(note({ id: "c", title: "Third", pages: ["https://elastic.co/guide/bulk"] }), [es]);

  it("gives the first reason that relates a tab, and the next one once that is set aside", () => {
    expect(firstOffer([a, b, c], new Set())?.about).toBe("Second");
    const second = b();
    expect(firstOffer([a, b, c], new Set([second?.id ?? ""]))?.about).toBe("Third");
    expect(firstOffer([a, b, c], new Set([second?.id ?? "", c()?.id ?? ""]))).toBeNull();
    expect(firstOffer([], new Set())).toBeNull();
  });

  it("asks a later reason only when the ones before give nothing to show", () => {
    let asked = 0;
    const counted = () => { asked++; return c(); };
    firstOffer([b, counted], new Set());
    expect(asked).toBe(0);
  });
});
