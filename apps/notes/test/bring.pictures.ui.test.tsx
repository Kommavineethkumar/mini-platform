// @vitest-environment happy-dom
// The import window with "Pictures in notes" (labs): what it says before anything is kept, one button for notes and pictures,
// Stop, the way back, and the switch turned on or off while the window is open. The worker is the real one; Files is a map.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Note } from "../src/core";
import { fakeCtx } from "./fake-ctx";
import { file, KEEP, PNG, zip } from "./bring.files";

type Handler = (e: unknown) => void;
type Args = { action: string; input: { name: string; path: string; data: string } };
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, toast: vi.fn(), toastError: vi.fn(), on: new Map<string, Set<(e: unknown) => void>>(), call: vi.fn(), cap: vi.fn(), kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return sdk.settings; }, view: { params: {}, slot: "pane" }, cap: sdk.cap,
    kv: { get: async (k: string) => sdk.kv.get(k), set: async (k: string, v: unknown) => { sdk.kv.set(k, v); } },
    on: (name: string, h: Handler) => { const all = sdk.on.get(name) ?? new Set(); all.add(h); sdk.on.set(name, all); return () => { all.delete(h); }; },
    handle: () => () => {}, sidebar: { on: () => () => {} }, typed: () => ({ call: sdk.call }),
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: sdk.toastError, openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import worker from "../src/worker";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
let fake = fakeCtx(), disk = new Map<string, string>(), gate: Promise<void> | null = null, fail = false;
beforeEach(() => {
  fake = fakeCtx(); disk = new Map(); gate = null; fail = false; sdk.kv.clear(); sdk.settings = { labsPictures: true };
  sdk.call.mockImplementation(async (action: string, input: unknown) => (worker as unknown as Record<string, (i: unknown, c: unknown) => unknown>)[action]?.(input, fake.ctx));
  sdk.cap.mockImplementation(async (_c: string, _o: string, args: Args) => {
    if (args?.action === "files.picture.keep.v1") {
      if (gate) await gate;
      if (fail) throw Object.assign(new Error("No installed app provides files.picture.keep.v1 here."), { code: "not_found" });
      const path = `Pictures/${args.input.name}.png`;
      disk.set(path, args.input.data);
      return { status: "ok", output: { path } };
    }
    return { status: "ok", output: { data: disk.get(args?.input?.path) ?? "", mediaType: "image/png" } };
  });
});
afterEach(() => { render(null, host); vi.clearAllMocks(); sdk.on.clear(); });

const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => { const el = button(name); if (!el) throw new Error(`no "${name}"`); await act(async () => { el.click(); }); await tick(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const said = () => dialog()?.textContent ?? "";
const texts = () => [...fake.store].filter(([k, v]) => k.startsWith("note:") && !(v as Note).trashedAt).map(([, v]) => (v as Note).text).sort();
async function open() {
  await act(async () => { render(<App />, host); }); await tick();
  await press("Import notes…");
  await vi.waitFor(() => { if (!dialog()) throw new Error("no window yet"); }, 5_000); await tick();
}
async function choose(...files: { file: File }[]) {
  const el = dialog()?.querySelector<HTMLInputElement>('input[type="file"]:not([hidden])');
  if (!el) throw new Error("no picker");
  Object.defineProperty(el, "files", { configurable: true, value: files.map((f) => f.file) });
  await act(async () => { el.dispatchEvent(new Event("change", { bubbles: true })); });
  await tick(20);
}
const flip = async (settings: Record<string, unknown>) => { sdk.settings = settings; await act(async () => { for (const h of sdk.on.get("settings") ?? []) h(settings); }); await tick(20); };
const png = (n: number) => { const b = new Uint8Array(12); b.set(PNG); b[8] = n; return b; };
const TRIP = zip("Trip.zip", [["Day 1.md", "# Day 1\n\n![[harbour.png]]\n\nRain.\n\n![[gone.png]]"], ["Day 2.md", "# Day 2\n\n![[tower.png]]"], ["harbour.png", png(1)], ["tower.png", png(2)]]);
const FILES = () => sdk.cap.mock.calls.filter((c) => String((c[2] as Args | undefined)?.action).startsWith("files."));

describe("pictures come along", () => {
  it("says so before anything is kept; one press adds both; the toast takes the notes back and says the pictures stay", async () => {
    await open(); await choose(TRIP);
    // The reader of highlights is fetched for the first files chosen, so the first look takes a moment longer.
    await vi.waitFor(() => { expect(said()).toContain("2 pictures come along (1 KB). They are kept in your Pictures folder."); }, 5_000); await tick();
    expect(said()).toContain("1 picture does not come along: it is not in these files. The text says where it was.");
    expect(said()).not.toContain("under Labs");
    expect(FILES()).toEqual([]);
    await press("Add 2 notes and 2 pictures");
    expect(dialog()).toBeNull();
    expect([...disk.keys()]).toEqual(["Pictures/harbour.png", "Pictures/tower.png"]);
    expect(texts()).toEqual(["# Day 1\n\n![harbour](Pictures/harbour.png)\n\nRain.\n\n(Picture: gone.png)", "# Day 2\n\n![tower](Pictures/tower.png)"]);
    expect(sdk.toast).toHaveBeenLastCalledWith("2 notes and 2 pictures added from Obsidian", "Take them back");
    await act(async () => { for (const h of sdk.on.get("command") ?? []) h({ name: "toast.action", args: { action: "Take them back" } }); }); await tick();
    expect(texts()).toEqual([]);
    expect(sdk.toast).toHaveBeenLastCalledWith("2 notes moved to Trash. The 2 pictures stay in your Pictures folder.");
  });

  it("shows how far it is, and Stop keeps what is whole", async () => {
    let go = () => {}; gate = new Promise((ok) => { go = ok; });
    await open(); await choose(TRIP); await press("Add 2 notes and 2 pictures");
    expect(said()).toContain("0 of 2 pictures and 0 of 2 notes added so far");
    expect(dialog()?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBeTruthy();
    expect(button("Cancel")).toBeUndefined();
    await press("Stop");
    expect(button("Stopping…")?.disabled).toBe(true);
    go(); await tick(20);
    expect(texts()).toEqual(["# Day 1\n\n![harbour](Pictures/harbour.png)\n\nRain.\n\n(Picture: gone.png)"]);
    expect(sdk.toast).toHaveBeenLastCalledWith("1 note and 1 picture added from Obsidian. You stopped it, so the rest was not added.", "Take them back");
  });

  it("a stop before any note is whole is no error: the window stays, and the next try keeps no picture twice", async () => {
    let go = () => {}; gate = new Promise((ok) => { go = ok; });
    await open(); await choose(zip("Trip.zip", [["Day.md", "# Day\n\n![[harbour.png]] ![[tower.png]]"], ["harbour.png", png(1)], ["tower.png", png(2)]]));
    const line = dialog()?.querySelector('.bring > p[role="status"]');
    await press("Add 1 note and 2 pictures"); await press("Stop"); go(); await tick(20);
    expect(line?.textContent).toContain("Stopped. No notes were added.");
    expect(said()).toContain("Stopped. No notes were added. 1 picture is in your Pictures folder already, and is not kept twice when you try again.");
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
    expect(texts()).toEqual([]);
    await tick(); expect(document.activeElement?.textContent).toBe("Add 1 note and 2 pictures");
    await press("Add 1 note and 2 pictures");
    expect(FILES().filter((c) => (c[2] as Args).action === "files.picture.keep.v1")).toHaveLength(2);
    expect(texts()).toEqual(["# Day\n\n![harbour](Pictures/harbour.png) ![tower](Pictures/tower.png)"]);
  });

  it("adds every note when no picture can be kept, and says why", async () => {
    fail = true;
    await open(); await choose(TRIP); await press("Add 2 notes and 2 pictures");
    expect(texts()).toEqual(["# Day 1\n\n(Picture: harbour.png)\n\nRain.\n\n(Picture: gone.png)", "# Day 2\n\n(Picture: tower.png)"]);
    expect(sdk.toast.mock.lastCall?.[0]).toMatch(/^2 notes added from Obsidian\. 2 pictures were not kept, so the notes say their names\. Pictures are kept by the Files app/);
  });

  it("the switch: off offers it in a line and touches no picture; turned on, the same files are read again", async () => {
    sdk.settings = {};
    await open(); await choose(TRIP);
    expect(said()).toContain("3 pictures do not come along. The text says where they were.");
    expect(said()).toContain("To bring the pictures too, turn on “Pictures in notes” in Settings › Advanced › Labs.");
    expect(button("Add 2 notes")).toBeDefined();
    await flip({ labsPictures: true });
    expect(button("Add 2 notes and 2 pictures")).toBeDefined();
    await flip({});
    await press("Add 2 notes");
    expect(texts()).toEqual(["# Day 1\n\n(Picture: harbour.png)\n\nRain.\n\n(Picture: gone.png)", "# Day 2\n\n(Picture: tower.png)"]);
    expect(FILES()).toEqual([]);
    expect(sdk.kv.has("bring:pictures")).toBe(false);
  });

  it("says nothing of pictures where there are none, on or off", async () => {
    await open(); await choose(file("a.md", "# A"));
    expect(said()).not.toMatch(/picture/i);
    await flip({});
    expect(said()).not.toMatch(/picture/i);
    await choose(zip("takeout.zip", KEEP));
    expect(said()).toContain("1 picture does not come along.");
  });
});
