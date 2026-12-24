// @vitest-environment happy-dom
// Save to Files as the person meets it (useSaveToFiles.tsx, SaveToFiles.tsx): the first save, the file brought up to date in its place,
// up to date, changed or gone in Files, no Files, slides, the keyboard, and a board that can only be viewed. Files is played by a few
// lines that keep a disk and refuse as it does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type * as Sdk from "@mini/sdk";

const mocks = vi.hoisted(() => ({ settings: { labsOutAndBack: true } as Record<string, unknown>, heard: new Set<(s: unknown) => void>(), cap: vi.fn(), request: vi.fn(), send: vi.fn(), ink: "one" }));
vi.mock("@mini/sdk", async (actual) => ({
  ...await actual<typeof Sdk>(),
  mini: {
    get settings() { return mocks.settings; }, on: (_e: string, cb: (s: unknown) => void) => { mocks.heard.add(cb); return () => { mocks.heard.delete(cb); }; },
    cap: mocks.cap, request: mocks.request, intents: { send: mocks.send },
  },
}));
import { commands } from "../src/commands";
import { COPIES_KEY, readCopies } from "../src/copies";
import type { ExportScope } from "../src/exportScope";
import { ExportMenu } from "../src/ExportMenu";
import type { Shape, ShapeId } from "../src/model";
import type { Palette } from "../src/render";
import { Layout } from "../src/spatial";
import { useSaveToFiles, type SaveToFiles } from "../src/useSaveToFiles";

/** Where the host puts the workspace folder. */
const WORKSPACE = "$" + "{workspace}";
const id = (n: number) => `s:${n}` as ShapeId;
const box = (o: object): Shape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", ...o }) as Shape;
const palette: Palette = {
  ground: "#ffffff", ink: "#000000", muted: "#777777", accent: "#0000ff", sel: "#ccccff", font: "sans-serif",
  fills: Object.fromEntries(["neutral", "accent", "ok", "progress", "danger", "private", "none"].map((f) => [f, { fill: "#eeeeee", stroke: "#999999" }])) as Palette["fills"], peers: [],
};
const FRAME: ExportScope = { kind: "frame", id: id(2) };

// A 2D canvas that says nothing back; its picture holds `mocks.ink`, so two saves can be told apart.
const quiet = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7, actualBoundingBoxAscent: 7 }) : k === "getImageData" ? () => ({ data: [255, 255, 255, 255] }) : () => {}), set: () => true });
HTMLCanvasElement.prototype.getContext = (() => quiet) as unknown as typeof HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => { cb(new Blob([mocks.ink], { type: "image/png" })); };
HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,AAAA";

let doc: Map<ShapeId, Shape>, selection: ShapeId[], disk: Map<string, string>, store: Map<string, unknown>, board: string | null, installed: { id: string; enabled?: boolean }[] | null;
let files: SaveToFiles, root: HTMLElement;
const say = vi.fn();
const rev = (data: string) => `${data.length}-rev-${data.slice(0, 40)}`;
const kv = { get: async (k: string) => structuredClone(store.get(k)), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); } };
const refuse = (code: string, message: string) => { throw Object.assign(new Error(message), { code }); };
type Keep = { name: string; mediaType: string; data: string; replace?: { path: string; revision: string } };

function Harness() {
  files = useSaveToFiles({
    kv: kv as never, layout: () => new Layout(doc), selection: () => selection, board: () => board, workspace: () => "ws_1", boardName: () => "Team board", frameName: () => "Launch plan",
    palette: () => palette, team: () => null, target: () => { const was = board; return was === null ? null : () => board === was; }, say,
  });
  return <><ExportMenu doc={() => doc} selection={selection} palette={() => palette} say={say} onSaveFiles={files.open} />{files.dialog}</>;
}
const draw = () => act(() => { render(<Harness />, root); });
/** In short turns: what one turn sets on its way is drawn, and its effects run, before the next. */
const tick = async (ms = 60) => { for (let t = 0; t < ms; t += 15) await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (name: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no "${name}" in: ${dialog()?.textContent}`); await act(async () => { b.click(); }); await tick(100); };
const nameBox = () => dialog()?.querySelector<HTMLInputElement>(".files-name input") ?? null;
const bar = () => [dialog()?.querySelector(".files-words > b")?.textContent, dialog()?.querySelector('.files-words [role="status"]')?.textContent, dialog()?.querySelector(".files-go")?.textContent];
const type = (v: string) => act(async () => { const f = nameBox(); if (!f) throw new Error("no name"); f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); });
const open = async (scope: ExportScope = FRAME, clear = false) => { await act(async () => { files.open?.(scope, clear); }); await tick(100); };
const close = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>('[aria-label="Close"]')?.click(); }); await tick(20); };
const calls = (action: string) => mocks.cap.mock.calls.filter(([, , i]) => (i as { action: string }).action === action).map(([, , i]) => (i as { input: Keep }).input);
const keeps = () => calls("files.made.keep.v1");
const book = () => readCopies(store.get(COPIES_KEY));

beforeEach(() => {
  doc = new Map([
    [id(1), box({ x: 900 })],
    [id(2), box({ kind: "frame", x: 200, y: 100, w: 400, h: 300, text: "Launch plan", parent: { id: "root", pos: "b" } })],
    [id(3), box({ kind: "text", x: 10, y: 10, text: "Hello", parent: { id: id(2), pos: "a" } })],
    [id(4), box({ kind: "frame", x: 200, y: 900, w: 400, h: 300, text: "Next", parent: { id: "root", pos: "c" } })],
  ]);
  selection = []; disk = new Map(); store = new Map(); board = "team|"; mocks.ink = "one"; mocks.settings = { labsOutAndBack: true };
  installed = [{ id: "dev.mini.files", enabled: true }];
  say.mockReset();
  mocks.request.mockReset().mockImplementation(async () => { if (!installed) throw new Error("offline"); return installed; });
  mocks.send.mockReset().mockResolvedValue({ ok: true });
  mocks.cap.mockReset().mockImplementation(async (_cap: string, _op: string, { action, input }: { action: string; input: Keep & { path: string } }) => {
    if (action === "files.made.look.v1") { const at = disk.get(input.path); return { status: "ok", output: at === undefined ? { path: input.path, exists: false } : { path: input.path, exists: true, revision: rev(at) } }; }
    const { replace, data } = input;
    if (replace) {
      const at = disk.get(replace.path);
      if (at === undefined) refuse("not_found", "It is no longer there.");
      if (rev(at as string) !== replace.revision) refuse("conflict", "It was changed since it was saved, so it was left as it is.");
      disk.set(replace.path, data);
      return { status: "ok", output: { path: replace.path, name: replace.path.split("/").pop(), bytes: 1, revision: rev(data), replaced: true } };
    }
    const deck = input.mediaType !== "image/png", folder = deck ? "Presentations" : "Pictures", end = deck ? ".pptx" : ".png";
    let name = `${input.name}${end}`;
    for (let n = 2; disk.has(`${folder}/${name}`); n++) name = `${input.name} ${n}${end}`;
    disk.set(`${folder}/${name}`, data);
    return { status: "ok", output: { path: `${folder}/${name}`, name, bytes: 1, revision: rev(data), replaced: false } };
  });
  root = document.createElement("div");
  document.body.append(root);
  draw();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("the way in", () => {
  const row = async () => {
    await act(async () => { root.querySelector<HTMLElement>('[aria-label="Export"]')?.click(); });
    return [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent === "Save to Files…");
  };
  it("is a row of the export menu, with what was chosen there", async () => {
    selection = [id(2)]; draw();
    const r = await row();
    await act(async () => { r?.click(); }); await tick(100);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(bar()).toEqual(["Launch plan.png", "Picture", "Save to Files"]);
  });
  it("is not there while the switch is off, and nothing is asked, read or drawn", async () => {
    await act(async () => { for (const cb of mocks.heard) cb({}); });
    expect(files.open).toBeUndefined();
    expect(await row()).toBeUndefined();
    expect(commands.list().map((c) => c.id)).not.toContain("handoff.files");
    expect(mocks.cap).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("is a command for the selection, or the whole board when nothing is selected", async () => {
    const command = () => commands.list().find((c) => c.id === "handoff.files");
    expect(command()?.label).toBe("Save to Files");
    // It only reads, so a board that can only be viewed has it too.
    const ctx = { doc, selection: [], readOnly: true, presenting: false } as never;
    expect(command()?.enabled?.(ctx)).toBe(true);
    expect(command()?.enabled?.({ ...ctx as object, doc: new Map() } as never)).toBe(false);
    await act(async () => { command()?.run({} as never); }); await tick(100);
    expect(nameBox()?.value).toBe("Team board");
    await close();
    selection = [id(1)];
    await act(async () => { command()?.run({} as never); }); await tick(100);
    expect(nameBox()?.value).toBe("Team board selection");
  });
  it("says so when there is nothing to save", async () => {
    doc = new Map();
    await open({ kind: "board" });
    expect(dialog()).toBeNull();
    expect(say).toHaveBeenCalledWith("Nothing to save. Choose what to save and try again.", false);
  });
});

describe("a picture", () => {
  it("is kept under the name given, remembered on this device, and shown in Files", async () => {
    await open();
    expect(document.activeElement).toBe(nameBox());
    expect(dialog()?.querySelectorAll(".files-sheet img")).toHaveLength(1);
    await type("Plan for May");
    expect(bar()).toEqual(["Plan for May.png", "Picture", "Save to Files"]);
    await act(async () => { nameBox()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await tick(150);
    expect(keeps()).toEqual([{ name: "Plan for May", mediaType: "image/png", data: btoa("one") }]);
    expect(bar()).toEqual(["Plan for May.png", "Saved to Files as Plan for May.png", "Show in Files"]);
    // The field left with the save: the keyboard is on the button that follows.
    expect(document.activeElement?.textContent).toBe("Show in Files");
    expect(book()).toEqual([expect.objectContaining({ board: "team|", workspace: "ws_1", frame: id(2), kind: "picture", ref: "Pictures/Plan for May.png", title: "Plan for May.png", stamp: rev(btoa("one")) })]);
    await press("Show in Files");
    expect(mocks.send).toHaveBeenCalledWith({ intent: "show.file", data: { path: `${WORKSPACE}/Pictures/Plan for May.png` } });
    expect(dialog()).toBeNull();
  });
  it("is saved once however fast the button is pressed, and says it is saving", async () => {
    await open();
    await act(async () => { button("Save to Files")?.click(); button("Save to Files")?.click(); });
    expect(bar()[1]).toBe("Saving…");
    await tick(150);
    expect(keeps()).toHaveLength(1);
  });
  it("is up to date while the frame is as it was, and is brought up to date in the same file once it is not", async () => {
    await open(); await press("Save to Files"); await close();
    // Something outside the frame, and where the frame stands, are not in its picture.
    doc.set(id(1), box({ x: 5 })); doc.set(id(2), { ...doc.get(id(2)), x: 700 } as Shape);
    await open();
    expect(bar()).toEqual(["Launch plan.png", "This is up to date. Saved just now.", "Show in Files"]);
    expect(nameBox()).toBeNull();
    await close();
    doc.set(id(3), { ...doc.get(id(3)), text: "Hello there" } as Shape); mocks.ink = "two";
    await open();
    expect(bar()).toEqual(["Launch plan.png", "Saved just now. The frame has changed since.", "Update the file"]);
    await press("Update the file");
    expect(keeps()[1]).toMatchObject({ replace: { path: "Pictures/Launch plan.png", revision: rev(btoa("one")) } });
    expect(disk).toEqual(new Map([["Pictures/Launch plan.png", btoa("two")]]));
    expect(bar()).toEqual(["Launch plan.png", "Launch plan.png is up to date now", "Show in Files"]);
    expect(book()).toHaveLength(1);
    await close(); await open();
    expect(bar()[2]).toBe("Show in Files");
  });
  it("can be saved again as another file, which is then the one to update", async () => {
    await open(); await press("Save to Files"); await close(); await open();
    await press("Save as a new file");
    expect(bar()[2]).toBe("Save as a new file");
    await press("Save as a new file");
    expect([...disk.keys()]).toEqual(["Pictures/Launch plan.png", "Pictures/Launch plan 2.png"]);
    expect(book().map((c) => c.ref)).toEqual(["Pictures/Launch plan 2.png"]);
  });
  it("is never written over once it was changed in Files", async () => {
    await open(); await press("Save to Files"); await close();
    disk.set("Pictures/Launch plan.png", "theirs");
    await open();
    expect(bar()[1]).toContain("changed after it was saved here");
    await press("Save as a new file");
    expect(disk.get("Pictures/Launch plan.png")).toBe("theirs");
    expect(disk.get("Pictures/Launch plan 2.png")).toBe(btoa("one"));
    expect(keeps().every((k) => !k.replace)).toBe(true);
  });
  it("says so when it changes between the look and the press", async () => {
    await open(); await press("Save to Files"); await close();
    doc.set(id(3), box({ kind: "text", text: "New", parent: { id: id(2), pos: "a" } }));
    await open();
    disk.set("Pictures/Launch plan.png", "theirs");
    await press("Update the file");
    expect(disk.get("Pictures/Launch plan.png")).toBe("theirs");
    expect(bar()[1]).toContain("changed after it was saved here");
    expect(bar()[2]).toBe("Save as a new file");
  });
  it("says so when it is no longer there, and offers a new one", async () => {
    await open(); await press("Save to Files"); await close();
    disk.clear();
    await open();
    expect(bar()).toEqual(["Launch plan.png", "“Launch plan.png” was moved, renamed or deleted. You can save a new one.", "Save as a new file"]);
    expect(nameBox()).not.toBeNull();
  });
  it("of a selection makes a new file each time and leaves the board's own alone", async () => {
    await open({ kind: "board" }); await press("Save to Files"); await close();
    await open({ kind: "selection", ids: [id(1)] }); await press("Save to Files");
    expect(bar()[2]).toBe("Show in Files");
    await close(); await open({ kind: "selection", ids: [id(1)] });
    expect(bar()[1]).toBe("Picture");
    expect(book().map((c) => [c.frame, c.ref])).toEqual([[null, "Pictures/Team board.png"]]);
  });
  it("keeps a see-through ground when it is brought up to date", async () => {
    await open(FRAME, true); await press("Save to Files"); await close();
    expect(book()[0]?.drawn).toMatch(/:clear$/);
    await open();
    expect(bar()[1]).toContain("up to date");
  });
  it("too large for Files is not sent", async () => {
    mocks.ink = "x".repeat(10 * 1024 * 1024 + 1);
    await open(); await press("Save to Files");
    expect(dialog()?.textContent).toContain("larger than 10 MB");
    expect(keeps()).toEqual([]);
    expect(bar()[2]).toBe("Save to Files");
  });
});

describe("slides", () => {
  it("are offered for the frames there are, and kept beside the picture", async () => {
    await open({ kind: "board" });
    const slides = [...(dialog()?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])].find((b) => b.textContent === "Slides");
    await act(async () => { slides?.click(); }); await tick(100);
    expect(bar()).toEqual(["Team board.pptx", "2 slides", "Save to Files"]);
    expect(dialog()?.querySelectorAll(".files-sheet img")).toHaveLength(2);
    await press("Save to Files");
    const [sent] = keeps();
    expect(sent?.mediaType).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
    expect(atob(sent?.data ?? "").slice(0, 2)).toBe("PK");
    expect(book()).toEqual([expect.objectContaining({ kind: "slides", frame: null, ref: "Presentations/Team board.pptx" })]);
    await close(); await open({ kind: "board" });
    // It opens on what was kept last.
    expect(bar()).toEqual(["Team board.pptx", "This is up to date. Saved just now.", "Show in Files"]);
  });
  it("are not offered where there is no frame", async () => {
    await open({ kind: "selection", ids: [id(1)] });
    expect(dialog()?.querySelector('[role="radiogroup"]')).toBeNull();
  });
});

describe("when it cannot be done", () => {
  it("says that Files is not installed or is turned off, and tries again when asked", async () => {
    installed = [];
    await open();
    expect(bar()).toEqual(["Launch plan.png", "Files is not installed here. Install it from the Library, then try again.", "Try again"]);
    installed = [{ id: "dev.mini.files", enabled: false }];
    await press("Try again");
    expect(bar()[1]).toBe("Files is turned off. Turn it on in the Library, then try again.");
    installed = [{ id: "dev.mini.files" }];
    await press("Try again");
    expect(bar()[2]).toBe("Save to Files");
    expect(mocks.cap).not.toHaveBeenCalled();
  });
  it("gives the reason Files gave, and the name stays", async () => {
    await open(); await type("May");
    mocks.cap.mockRejectedValueOnce(Object.assign(new Error("No space left on device"), { code: "worker_error" }));
    await press("Save to Files");
    expect(dialog()?.textContent).toContain("No space left on device");
    expect(nameBox()?.value).toBe("May");
    expect(book()).toEqual([]);
    await press("Save to Files");
    expect(bar()[2]).toBe("Show in Files");
  });
  it("saves nothing without a name", async () => {
    await open(); await type("  ");
    expect(button("Save to Files")?.disabled).toBe(true);
  });
  it("tells the board how it went when the dialog was closed meanwhile", async () => {
    await open();
    await act(async () => { button("Save to Files")?.click(); });
    await close(); await tick(150);
    expect(say).toHaveBeenCalledWith("Saved to Files as Launch plan.png", true);
    expect(book()).toHaveLength(1);
  });
  it("closes, and saves nothing, when another board opens", async () => {
    await open();
    await act(async () => { button("Save to Files")?.click(); });
    board = "other|"; draw(); await tick(150);
    expect(dialog()).toBeNull();
    expect(keeps()).toEqual([]);
    expect(say).toHaveBeenCalledWith("This board is no longer open, so nothing was saved.", false);
  });
});
