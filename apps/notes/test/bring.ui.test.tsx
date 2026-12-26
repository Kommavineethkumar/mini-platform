// @vitest-environment happy-dom
// The import window in the app: choose, see, add, take back from the toast and later; and Export all notes. The worker is the real one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Note } from "../src/core";
import { readMiniFile } from "../src/bring/miniFile";
import { fakeCtx } from "./fake-ctx";
import { file, KEEP, NOTION, zip } from "./bring.files";

type Handler = (e: unknown) => void;
const sdk = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), on: new Map<string, Set<(e: unknown) => void>>(), call: vi.fn(), handled: {} as Record<string, (input: unknown) => unknown> }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "pane" },
    on: (name: string, h: Handler) => { const all = sdk.on.get(name) ?? new Set(); all.add(h); sdk.on.set(name, all); return () => { all.delete(h); }; },
    handle: (name: string, fn: (input: unknown) => unknown) => { sdk.handled[name] = fn; return () => {}; }, sidebar: { on: () => () => {} }, typed: () => ({ call: sdk.call }),
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: sdk.toastError, openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import worker from "../src/worker";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
let fake = fakeCtx();
beforeEach(() => {
  fake = fakeCtx();
  sdk.call.mockImplementation(async (action: string, input: unknown) => (worker as unknown as Record<string, (i: unknown, c: unknown) => unknown>)[action]?.(input, fake.ctx));
});
afterEach(() => { render(null, host); vi.clearAllMocks(); vi.restoreAllMocks(); sdk.on.clear(); });

const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const press = async (el: HTMLElement | undefined | null) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.click(); }); await tick(); };
/** The note's More menu, with the rows it keeps behind "More…" when it is long. */
const openMore = async () => {
  await press(host.querySelector<HTMLElement>('.editor .bar [aria-label="More"]'));
  const rest = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === "More…");
  if (rest) await press(rest);
};
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const said = () => dialog()?.textContent ?? "";
const live = () => [...fake.store.entries()].filter(([k, v]) => k.startsWith("note:") && !(v as Note).trashedAt).map(([, v]) => v as Note);
async function openImport() { await press(button("Import notes…")); await vi.waitFor(() => { if (!dialog()) throw new Error("no window yet"); }, 5_000); await tick(); }
async function choose(...files: { file: File }[]) {
  const el = dialog()?.querySelector<HTMLInputElement>('input[type="file"]:not([hidden])');
  if (!el) throw new Error("no picker");
  Object.defineProperty(el, "files", { configurable: true, value: files.map((f) => f.file) });
  await act(async () => { el.dispatchEvent(new Event("change", { bubbles: true })); });
  await tick(20);
}
const toastAction = async (action: string) => { await act(async () => { for (const h of sdk.on.get("command") ?? []) h({ name: "toast.action", args: { action } }); }); await tick(); };

describe("importing notes", () => {
  it("brings a Kindle's highlights in through a window of their own, from Mini and from the button, and takes them back", async () => {
    const clips = "Dune (Herbert, Frank)\n- Your Highlight on page 12 | location 170-172 | Added on Sunday, March 3, 2019 8:24:11 PM\n\nFear is the mind-killer.\n==========\nDune (Herbert, Frank)\n- Your Bookmark on page 14 | Added on Sunday, March 3, 2019 8:24:11 PM\n\n\n==========\n";
    await mount();
    await act(async () => { sdk.handled["file.bring"]?.({ id: "k", file: file("My Clippings.txt", clips).file }); });
    await vi.waitFor(() => { if (!button("Add 1 highlight")) throw new Error(said()); }, 5_000);
    expect(said()).toContain("1 highlight from 1 book to add.");
    expect(said()).toContain("1 entry is a bookmark with no words.");
    expect(said()).toContain("Line 6");
    expect(live()).toEqual([]);
    await press(button("Add 1 highlight"));
    await vi.waitFor(() => { expect(live().map((n) => n.text)).toEqual(["# Dune\n\nby Frank Herbert\n\n> Fear is the mind-killer.\n\n> — Source: Dune, by Frank Herbert · page 12, location 170-172 · via Kindle"]); });
    await vi.waitFor(() => expect(sdk.toast).toHaveBeenCalledWith("1 highlight added from Kindle", "Take them back"));
    // Chosen in the window for notes, the file goes to the same place, and nothing is new.
    await press(host.querySelector<HTMLElement>(".list .item"));
    await openMore(); await openImport();
    await choose(file("My Clippings.txt", clips));
    await vi.waitFor(() => { if (!said().includes("These highlights are already here")) throw new Error(said()); }, 5_000);
    expect(dialog()?.getAttribute("aria-label") ?? said()).toContain("Import highlights");
    await press(button("Close"));
    await toastAction("Take them back");
    await vi.waitFor(() => expect(live()).toEqual([]));
  });
  it("opens the window with files brought in from Mini, each with its place in the folder, and adds nothing by itself", async () => {
    await mount();
    let said: unknown;
    const files = ["Trip/Day 1.md", "Trip/Day 2.md"].map((path) => ({ file: new File([`# ${path.slice(5, 10)}\n\nWords of ${path}.`], path.slice(5)), path }));
    await act(async () => { said = sdk.handled["file.bring"]?.({ id: "1", file: files[0]?.file, files }); });
    expect(said).toEqual({ taken: true });
    await vi.waitFor(() => { if (!button("Add 2 notes")) throw new Error(said ? dialog()?.textContent ?? "no window yet" : ""); }, 5_000);
    expect(live()).toEqual([]);
  });
  it("shows what it would add before anything changes, adds it with one press, and the toast takes it back", async () => {
    await mount();
    await openImport();
    expect(button("Add 5 notes")).toBeUndefined();
    await choose(zip("Export.zip", NOTION));
    expect(said()).toContain("4 notes from Notion to add.");
    expect(said()).toContain("1 picture does not come along. The text says where it was.");
    expect(said()).toContain("A tag like #Home keeps them together.");
    expect(live()).toEqual([]);
    await press(button("Add 4 notes"));
    expect(dialog()).toBeNull();
    expect(live()).toHaveLength(4);
    expect(sdk.toast).toHaveBeenLastCalledWith("4 notes added from Notion", "Take them back");
    expect(host.querySelector(".list")?.textContent).toContain("Reading list");
    await toastAction("Take them back");
    expect(live()).toEqual([]);
    expect(sdk.toast).toHaveBeenLastCalledWith("4 notes moved to Trash.");
    // Said once, done once.
    await toastAction("Take them back");
    expect(sdk.toastError).not.toHaveBeenCalled();
  });

  it("leaves folders out of the text when asked, says what is here already, and adds copies only when asked", async () => {
    await mount();
    await openImport();
    await choose(zip("Export.zip", NOTION));
    await press(dialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]'));
    await press(button("Add 4 notes"));
    expect(live().some((n) => n.text.includes("#Home"))).toBe(false);
    render(null, host);
    await worker["notes.delete.v1"]({ id: live().find((n) => n.text.startsWith("# Dune"))?.id ?? "" }, fake.ctx);
    await mount();
    await press(host.querySelector<HTMLElement>(".list .item"));
    await openMore();
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Import notes…"));
    await press(row);
    await vi.waitFor(() => { if (!dialog()) throw new Error("no window yet"); }, 5_000);
    await tick();
    expect(said()).toMatch(/Last import: 4 notes from Notion, just now\. Take them back/);
    await choose(zip("Export.zip", NOTION));
    // They came in without their folders' tags, and are the same notes with them.
    expect(said()).toContain("1 note from Notion to add.");
    expect(said()).toContain("3 notes are already here, so they are not added again.");
    await press([...(dialog()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])][1]);
    expect(button("Add 4 notes")).toBeTruthy();
  });

  it("takes the last import back from the window, and says which notes stay", async () => {
    await mount();
    await openImport();
    await choose(zip("takeout.zip", KEEP));
    await press(button("Add 3 notes"));
    const first = live().find((n) => n.text.startsWith("Our door"));
    await worker["notes.update.v1"]({ id: first?.id ?? "", text: "Our green door" }, fake.ctx);
    await press(host.querySelector<HTMLElement>(".list .item"));
    await openMore();
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Import notes…")));
    await vi.waitFor(() => { if (!button("Take them back")) throw new Error("not asked yet"); }, 5_000);
    await press(button("Take them back"));
    expect(sdk.toast).toHaveBeenLastCalledWith("2 notes moved to Trash. 1 note you changed since stays.");
    expect(live().map((n) => n.text)).toEqual(["Our green door"]);
  });

  it("names what it leaves out, and says when a file cannot be opened", async () => {
    await mount();
    await openImport();
    await choose(file("a.md", "# A"), file("photo.docx", "x"));
    expect(said()).toContain("1 note from your files to add.");
    expect(said()).toContain("1 is left out");
    await choose(file("bad.zip", "nope"));
    expect(said()).toContain("This file is damaged, so it could not be opened.");
    expect(button("Add 1 note")).toBeUndefined();
    await press(button("Cancel"));
    expect(live()).toEqual([]);
  });

  it("says when a dropped folder held more than a drop gives", async () => {
    await mount();
    await openImport();
    await choose(...Array.from({ length: 5_000 }, (_, i) => file(`${i}.png`, "")));
    await vi.waitFor(() => { expect(said()).toContain("Only the first 5,000 files of the folder were read."); }, 5_000);
    expect(said()).toContain("There are no notes to add in these files.");
  });

  it("says that nothing was added when it was not", async () => {
    await mount();
    await openImport();
    await choose(file("a.md", "# A"));
    const real = sdk.call.getMockImplementation();
    sdk.call.mockImplementation(async (action: string, input: unknown) => { if (action === "notes.import.add.v1") throw Object.assign(new Error("x"), { code: "network_error" }); return real?.(action, input); });
    await press(button("Add 1 note"));
    await vi.waitFor(() => { expect(said()).toContain("No notes were added. Can't reach Mini right now. Is it still running?"); }, 3_000);
  });

  it("says so, with the way back, when they were added and only the answer was lost", async () => {
    await mount();
    await openImport();
    await choose(file("a.md", "# A"));
    const real = sdk.call.getMockImplementation();
    sdk.call.mockImplementation(async (action: string, input: unknown) => { const r = await real?.(action, input); if (action === "notes.import.add.v1") throw Object.assign(new Error("x"), { code: "timeout" }); return r; });
    await press(button("Add 1 note"));
    expect(dialog()).toBeNull();
    expect(sdk.toast).toHaveBeenLastCalledWith("1 note added from your files", expect.anything());
    expect(live()).toHaveLength(1);
    await toastAction("Take them back");
    expect(live()).toHaveLength(0);
  });
});

describe("exporting all notes", () => {
  it("saves one ZIP of every note, named by the day", async () => {
    await worker["notes.create.v1"]({ text: "# Plan" }, fake.ctx);
    await worker["notes.create.v1"]({ text: "# plan\nother" }, fake.ctx);
    const blobs: Blob[] = [], names: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:x"; });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    await mount();
    await press(host.querySelector<HTMLElement>(".list .item"));
    await openMore();
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Export all notes")));
    await vi.waitFor(() => { if (!names.length) throw new Error("not saved yet"); }, 5_000);
    expect(names[0]).toMatch(/^Notes \d{4}-\d\d-\d\d\.zip$/);
    expect(sdk.toast).toHaveBeenLastCalledWith(`Saving 2 notes as ${names[0]}`);
    const { openZip } = await import("@mini/bring/unzip");
    const back = await Promise.all(openZip(new Uint8Array(await (blobs[0] ?? new Blob()).arrayBuffer())).entries.map(async (e) => [e.path.toLowerCase(), readMiniFile(await e.text())?.text]));
    expect(back.map(([p]) => p).sort()).toEqual(["plan 2.md", "plan.md"]);
    expect(back.map(([, t]) => t).sort()).toEqual(["# Plan", "# plan\nother"]);
  });
});

describe("a library longer than the list", () => {
  it("says how many there are after an import, and offers the rest", async () => {
    for (const from of [0, 125]) await worker["notes.import.add.v1"]({ from: "files", notes: Array.from({ length: 125 }, (_, i) => ({ text: `# Note ${from + i}` })) }, fake.ctx);
    await mount();
    await vi.waitFor(() => expect(host.querySelector(".list")?.textContent).toContain("Showing 200 of 250 notes. Search looks through all of them."));
    expect(host.querySelector(".list-more button")?.textContent).toBe("Show more notes");
  });
});
