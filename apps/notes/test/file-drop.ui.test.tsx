// @vitest-environment happy-dom
// Files carried over from Files into the open note (Labs, core switch `labs.filedrag`; src/files/): a picture by the path it has, any
// other file as a link with its name, one Undo, and never in a note other people read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { FilesAnswer, FilesTaken, TakeFiles } from "@mini/sdk/fileDrop";

const PLAN = { id: "n_1", text: "Plan\nfirst line\n\nsecond part", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as (typeof PLAN)[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(async (id: string, patch: { text?: string }) => ({ id, text: patch.text ?? "", title: "Plan", pinned: false, createdAt: 1, updatedAt: 4_000 })),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
const hub = vi.hoisted(() => ({ take: null as null | TakeFiles, commands: new Set<(c: unknown) => void>(), toast: vi.fn(), openView: vi.fn(), settings: {} as Record<string, unknown>, cap: vi.fn(async () => ({ status: "denied" })) }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return hub.settings; }, view: { params: { noteId: "n_1" }, slot: "pane" }, cap: hub.cap,
    on: (name: string, fn: (c: unknown) => void) => { if (name === "command") hub.commands.add(fn); return () => { hub.commands.delete(fn); }; },
    request: async () => [{ id: "dev.mini.files", enabled: true }],
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: hub.toast, toastError: vi.fn(), openView: hub.openView },
    files: { take: (how: TakeFiles) => { hub.take = how; return () => { if (hub.take === how) hub.take = null; }; } },
  },
}));
import { App } from "../src/App";
import { fileLink, fileRefusal, linkedFile, placeFiles, withoutFilePlaces } from "../src/files/model";
import { openLinkedFile } from "../src/files/useFileDrop";
import { Markdown } from "../src/markdown";
import { noteShare } from "../src/sendTo";
import { noteBoard } from "../src/sources/board";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const box = () => host.querySelector("textarea") as HTMLTextAreaElement;
const BUDGET = { path: "Reports 2026/Budget (final).xlsx", name: "Budget (final).xlsx", kind: "file" as const };
const SEA = { path: "Trip/sea.png", name: "sea.png", kind: "picture" as const };
const LINK = "[Budget (final).xlsx](Reports%202026/Budget%20%28final%29.xlsx)";
const command = (name: string, args: unknown) => act(async () => { for (const fn of [...hub.commands]) fn({ name, args }); await Promise.resolve(); });

describe("how a note keeps a file", () => {
  it("is a link that reads back as the same place, whatever the name", () => {
    expect(fileLink(BUDGET)).toBe(LINK);
    for (const path of [BUDGET.path, "a/[x] 50%.txt", "Note: today.md", "ರಾಜ್ಯ/వి.md", "a#b?c.md", "Makefile", "README.md", "acme.inc/plan.md", "www.old/site.html"]) {
      const m = /^\[([^\]\n]*)\]\(([^)\s]+)\)$/.exec(fileLink({ path, name: path.slice(path.lastIndexOf("/") + 1) }));
      expect(linkedFile(m?.[2]), path).toBe(path);
    }
  });
  it("a web address, a way out of the workspace or a hidden file is no such link", () => {
    for (const url of ["https://a.example/x", "javascript:alert(1)", "mailto:a@b.c", "../x", "%2e%2e/x", "/etc/passwd", "~/x", "#part", ".env", "a/.git/config", "a%0Ab", "%", "", 4, "example.com", "example.com/cart", "www.example.co.uk/a/b.html", "docs/page?tab=2", "docs/page#top"]) expect(linkedFile(url), String(url)).toBeNull();
  });
  it("stands on its own lines, pictures first; several files are a list, and in a list line they stay in it", () => {
    const put = (text: string, at: number, files: Parameters<typeof placeFiles>[2], pictures = true) => { const e = placeFiles(text, at, files, pictures); return text.slice(0, e.from) + e.insert + text.slice(e.to); };
    expect(put("one", 3, [BUDGET])).toBe(`one\n\n${LINK}\n\n`);
    expect(put("one", 3, [BUDGET, SEA, { path: "a.md", name: "a.md", kind: "file" }])).toBe(`one\n\n![sea](Trip/sea.png)\n\n- ${LINK}\n- [a.md](./a.md)\n\n`);
    // Without Pictures in notes a picture is a file like any other.
    expect(put("one", 3, [SEA], false)).toBe("one\n\n[sea.png](Trip/sea.png)\n\n");
    // Never the title: under the one there is, or under the file's own name.
    expect(put("Plan\nmore", 0, [BUDGET])).toBe(`Plan\n\n${LINK}\n\n\n\nmore`);
    expect(put("", 0, [BUDGET])).toBe(`Budget (final).xlsx\n\n${LINK}\n\n`);
    expect(put("", 0, [SEA])).toBe("![sea](Trip/sea.png)\n\n");
    expect(put("- milk\n- tea", 6, [BUDGET, SEA])).toBe(`- milk ![sea](Trip/sea.png) ${LINK}\n- tea`);
  });
  it("says why not, in words, and other people's notes come before anything else about the note", () => {
    const ok = { trash: false, open: true, shared: false, readOnly: false, conflict: false, locked: false, full: null };
    expect(fileRefusal(ok)).toBeNull();
    expect(fileRefusal({ ...ok, shared: true, readOnly: true })).toBe("Other people read this note, so your file was not added to it.");
    expect(fileRefusal({ ...ok, trash: true })).toBe("This note is in Trash. Restore it, then add the file.");
    expect(fileRefusal({ ...ok, open: false })).toBe("Open a note first, then add the file.");
    expect(fileRefusal({ ...ok, readOnly: true })).toBe("This note is view only, so the file was not added.");
    expect(fileRefusal({ ...ok, conflict: true })).toBe("This note has two versions. Choose one, then add the file.");
    expect(fileRefusal({ ...ok, locked: true })).toBe("This note is being deleted, so the file was not added.");
    expect(fileRefusal({ ...ok, full: "Full." })).toBe("Full.");
  });
  it("goes to other people as its name alone: a page, a brief, a board", () => {
    const text = `Plan\n\nSee ${LINK} and [the site](https://a.example/x)\n![sea](Trip/sea.png)\n![kept](Pictures/kept.png)\n\`\`\`\n[a](b/c.md)\n\`\`\``;
    expect(withoutFilePlaces(text)).toBe("Plan\n\nSee Budget (final).xlsx and [the site](https://a.example/x)\nsea\n![kept](Pictures/kept.png)\n```\n[a](b/c.md)\n```");
    expect(withoutFilePlaces("[my sheet](Reports/Budget.xlsx) [READ me](./README.md) [plan.md](./acme.inc/plan.md) [Makefile](Makefile)\n![](./acme.inc/logo.png) ![s](sea.png)"))
      .toBe("my sheet READ me plan.md Makefile\nlogo s");
    for (const path of ["README.md", "acme.inc/plan.md", "HR/a [b].txt", "Makefile", "Note: x.md"]) expect(withoutFilePlaces(fileLink({ path, name: path.slice(path.lastIndexOf("/") + 1) })), path).not.toMatch(/\]\(|HR|acme/);
    const acme = placeFiles("- x", 3, [{ path: "acme.inc/logo.png", name: "logo.png", kind: "picture" }], true).insert;
    expect(acme).toContain("![logo](./acme.inc/logo.png)");
    expect(withoutFilePlaces(acme)).not.toContain("acme");
    expect(noteShare({ id: "n", title: "Plan", text: `See ${LINK}` })?.data.text).toBe("See Budget (final).xlsx");
    expect(JSON.stringify(noteBoard(`Plan\n\nSee ${LINK} soon`, "Plan"))).not.toContain("Reports");
  });
});

it("a web link and the person's own words go to other people exactly as written", () => {
  for (const text of [
    "[site](https://a.example/x.pdf) https://a.example/b/c.md <https://a.example>", "[Shop](example.com) [Shop](example.com/cart/list.html) [x](www.example.co.uk/a)", "[mail](mailto:a@b.example) [tel](tel:123) [part](#part)",
    "![logo](https://a.example/logo.png) ![logo](example.com/logo.png)", "[a](/etc/x) [b](../up.md) [c](docs/page?tab=2) [d](docs/page#top)", "[[Reports/Budget.xlsx]] and [[Plan|the plan]]",
    "as noted [1](sic) and [he](they), items[0](x)", "write `[Budget](Reports/Budget.xlsx)` or ``[a](b/c.md)`` like that", "Reports/Budget.xlsx (HR/Pay.xlsx) [draft] (a/b.md)", "- [ ] call Sam [x] (done)", "~~~\n[a](b/c.md)\n~~~",
  ]) expect(withoutFilePlaces(text), text).toBe(text);
});

describe("the link in the note", () => {
  const show = (onFile?: (path: string) => void) => act(async () => { render(<Markdown text={`See ${LINK} and [x](javascript:alert(1)) and [out](../secret.txt)`} onFile={onFile} />, host); });
  afterEach(() => { render(null, host); });
  it("is a button that opens the file, and with the switch off only its words, as before", async () => {
    const open = vi.fn();
    await show(open);
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map((b) => [b.textContent, b.title])).toEqual([["Budget (final).xlsx", `Open ${BUDGET.path} in Files`]]);
    buttons[0]?.click();
    expect(open).toHaveBeenCalledExactlyOnceWith(BUDGET.path);
    await show();
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).toContain("Budget (final).xlsx");
  });
  it("opens in Files, or says that Files is not there", async () => {
    const h = { apps: async () => [{ id: "dev.mini.files", enabled: true }] as unknown, openView: vi.fn(), openPlain: vi.fn(), say: vi.fn() };
    await openLinkedFile(BUDGET.path, h);
    expect(h.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.files", view: "main", params: { path: BUDGET.path } });
    h.openView.mockClear();
    await openLinkedFile(BUDGET.path, { ...h, apps: async () => [] });
    expect(h.openView).not.toHaveBeenCalled();
    expect(h.say).toHaveBeenCalledWith("Files is not installed here. Install it from the Library, then try again.");
  });
});

describe("in the app", () => {
  const drop = async (taken: FilesTaken): Promise<FilesAnswer> => { let out: unknown; await act(async () => { out = await hub.take?.onFiles(taken); }); return out as FilesAnswer; };
  beforeEach(async () => {
    hub.toast.mockClear(); hub.settings = { labsPictures: true };
    apiMocks.list.mockResolvedValue([PLAN]);
    await act(async () => { render(<App />, host); });
    await tick();
  });
  afterEach(async () => { await command("labs.filedrag", { on: false }); await act(async () => { render(null, host); }); });

  it("takes files while a note is open, and nothing once the view is gone", async () => {
    expect(hub.take).toMatchObject({ says: "note" });
    expect(hub.take?.accept).toBeUndefined();
    await act(async () => { render(null, host); });
    expect(hub.take).toBeNull();
  });
  it("adds the file from the menu at the end, says so with Undo, and Undo takes exactly that back out", async () => {
    expect(await drop({ files: [BUDGET] })).toEqual({ ok: true });
    expect(box().value).toBe(`${PLAN.text}\n\n${LINK}\n\n`);
    expect(hub.toast).toHaveBeenCalledExactlyOnceWith("File added to this note", "Undo");
    await command("toast.action", { action: "Undo" });
    expect(box().value).toBe(PLAN.text);
  });
  it("adds a picture by the path it has, where it was let go, and keeps no second copy", async () => {
    const text = box();
    vi.spyOn(document, "elementFromPoint").mockReturnValue(text);
    expect(await drop({ files: [SEA], at: { x: 5, y: -100 } })).toEqual({ ok: true });
    expect(box().value).toBe(`![sea](Trip/sea.png)\n\n${PLAN.text}`);
    expect(hub.toast).toHaveBeenLastCalledWith("Picture added to this note", "Undo");
    expect(JSON.stringify(hub.cap.mock.calls)).not.toContain("files.picture.keep.v1");
    vi.restoreAllMocks();
  });
  it("Undo is only ever about the last drop", async () => {
    await drop({ files: [BUDGET] });
    await drop({ files: [SEA] });
    await command("toast.action", { action: "Undo" });
    expect(box().value).toContain(LINK);
    expect(box().value).not.toContain("sea.png");
  });
});
