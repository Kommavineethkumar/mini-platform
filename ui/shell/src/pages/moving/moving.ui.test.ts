// @vitest-environment happy-dom
// Moving day's page: off behind its lab; a bookmarks file is counted by the Browser's dry run, moves only on Move in, and can
// be undone; boxes from an installed browser are disabled with the reason and no made-up counts.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { labMoving } from "../../state/labSignals";
import { apps } from "../../state/store";
import { IMPORT_ACTION, UNDO_ACTION, __resetMovingForTests, previewNote, stripIcons } from "../../state/movingStore";
import { MovingPage } from "./index";

let root: HTMLElement;
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const box = (kind: string) => root.querySelector<HTMLElement>(`.mv-box[data-kind="${kind}"]`)!;
const browser = (actions = [{ id: IMPORT_ACTION }]) => ({ id: "dev.mini.browser", enabled: true, manifest: { id: "dev.mini.browser", name: "Browser", actions, views: [], capabilities: [] } });
const FILE = `<DL><p><DT><A HREF="https://a.example/" ICON="data:image/png;base64,AAAA">A</A></DL>`;

let invoke: MockInstance<typeof api.invoke>;
beforeEach(() => {
  localStorage.clear();
  __resetMovingForTests();
  apps.value = [browser()] as never;
  invoke = vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    const input = r.input as Record<string, unknown> | undefined;
    if (r.action === IMPORT_ACTION && input?.dryRun) return { status: "ok", invocation: "i1", output: { recognized: true, found: 215, added: 203, duplicates: 12, overCap: 0, newFolders: 3, batch: null } } as never;
    if (r.action === IMPORT_ACTION) return { status: "ok", invocation: "i2", output: { recognized: true, found: 215, added: 203, duplicates: 12, foldersAdded: 3, batch: "imp_1" } } as never;
    if (r.action === UNDO_ACTION) return { status: "ok", invocation: "i3", output: { found: true, removed: 203, foldersRemoved: 3 } } as never;
    throw new Error("unexpected " + r.action);
  });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  labMoving.value = false;
  apps.value = [];
  vi.restoreAllMocks();
});

async function pick(html = FILE) {
  const input = box("bookmarks").querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [new File([html], "bookmarks.html", { type: "text/html" })] });
  await act(async () => { input.dispatchEvent(new Event("change")); });
  await settle();
}

describe("Moving day", () => {
  it("is a lab: off, the page points to Settings, Labs", async () => {
    act(() => render(h(MovingPage, props), root));
    expect(root.textContent).toContain("Moving day is a lab");
    act(() => { button("Open Labs")!.click(); });
    expect(props.navigate).toHaveBeenCalledWith("settings", { section: "labs" });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("a bookmarks file is counted first, moves only on the press, and can be undone", async () => {
    act(() => { labMoving.value = true; });
    act(() => render(h(MovingPage, props), root));
    await settle();
    expect(box("bookmarks").dataset.state).toBe("packed");
    expect(button("Move in")!.disabled).toBe(true);
    expect(root.textContent).toContain("Choose the file your old browser exported.");

    await pick();
    expect(invoke).toHaveBeenCalledTimes(1);
    const dry = invoke.mock.calls[0]![0] as { action: string; input: Record<string, unknown> };
    expect(dry).toMatchObject({ action: IMPORT_ACTION, input: { dryRun: true, source: "Bookmarks file" } });
    expect(String(dry.input.html)).not.toContain("ICON");
    expect(box("bookmarks").textContent).toContain("203 bookmarks");
    expect(box("bookmarks").textContent).toContain("203 new bookmarks, 3 new folders, 12 already here. Nothing has moved yet.");
    expect(root.textContent).toContain("Ready to move 203 bookmarks. Nothing has moved yet.");

    await act(async () => { button("Move in")!.click(); });
    await settle();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls[1]![0]).toMatchObject({ action: IMPORT_ACTION, input: { source: "Bookmarks file" } });
    expect((invoke.mock.calls[1]![0] as { input: Record<string, unknown> }).input.dryRun).toBeUndefined();
    expect(box("bookmarks").dataset.state).toBe("unpacked");
    expect(box("bookmarks").textContent).toContain("Moved 203 bookmarks into 3 new folders.");
    expect(root.textContent).toContain("203 bookmarks unpacked.");
    expect(JSON.stringify(localStorage)).not.toContain("a.example");

    await act(async () => { button("Undo")!.click(); });
    await settle();
    expect(invoke.mock.calls[2]![0]).toEqual({ action: UNDO_ACTION, input: { batch: "imp_1" } });
    expect(box("bookmarks").dataset.state).toBe("packed");
    expect(box("bookmarks").textContent).toContain("Took back 203 bookmarks.");
    expect(button("Choose a file…")).toBeTruthy();
    expect(root.textContent).not.toMatch(/[—–]/);
  });

  it("leaving the bookmarks box out keeps Move in from moving it", async () => {
    act(() => { labMoving.value = true; });
    act(() => render(h(MovingPage, props), root));
    await settle();
    await pick();
    act(() => { box("bookmarks").querySelector<HTMLElement>('[role="switch"]')!.click(); });
    expect(box("bookmarks").dataset.bring).toBe("no");
    expect(button("Move in")!.disabled).toBe(true);
  });

  it("an installed browser's boxes are disabled with the reason, with no counts and no press", async () => {
    act(() => { labMoving.value = true; });
    act(() => render(h(MovingPage, props), root));
    await settle();
    await act(async () => { button("Chrome")!.click(); });
    for (const kind of ["bookmarks", "history", "passwords", "cookies"]) {
      expect(box(kind).dataset.state).toBe("unavailable");
      expect(box(kind).textContent).toContain("Needs Mini's desktop app to read Chrome's profile.");
      expect(box(kind).querySelector('[role="switch"]')).toBeNull();
    }
    expect(box("passwords").textContent).toContain("Each login unpacks the first time you visit its site");
    expect(box("cookies").textContent).toContain("Only the sites you pick bring their own cookies.");
    expect(root.textContent).not.toMatch(/\d+ (bookmarks|visits|logins)/);
    expect(button("Move in")!.disabled).toBe(true);
    expect(root.textContent).toContain("Mini can't read this browser yet.");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("without a Browser that can import, the file box says what is needed", async () => {
    apps.value = [browser([])] as never;
    act(() => { labMoving.value = true; });
    act(() => render(h(MovingPage, props), root));
    await settle();
    expect(box("bookmarks").textContent).toContain("Needs a newer Browser app. Update it from the Library.");
    apps.value = [];
    await act(async () => { button("Chrome")!.click(); });
    await act(async () => { button("Bookmarks file")!.click(); });
    expect(box("bookmarks").textContent).toContain("Needs the Browser app. Add it from the Library.");
  });

  it("a file with no bookmarks is not counted, so nothing can move", async () => {
    invoke.mockResolvedValueOnce({ status: "ok", invocation: "x", output: { recognized: false, found: 0, added: 0 } } as never);
    act(() => { labMoving.value = true; });
    act(() => render(h(MovingPage, props), root));
    await settle();
    await pick("<p>notes</p>");
    expect(box("bookmarks").textContent).toContain("No bookmarks found in that file.");
    expect(button("Move in")!.disabled).toBe(true);
  });
});

describe("helpers", () => {
  it("drops embedded icons and keeps the links", () => {
    expect(stripIcons(`<A HREF="https://a/" ICON_URI="https://a/i.ico" ICON="data:x" LAST_CHARSET="UTF-8">A</A>`)).toBe(`<A HREF="https://a/">A</A>`);
  });
  it("says when every bookmark is already here, and what is over the limit", () => {
    expect(previewNote({ recognized: true, added: 0, duplicates: 4 })).toBe("Every bookmark in that file is already here.");
    expect(previewNote({ recognized: true, added: 1, overCap: 20 })).toBe("1 new bookmark. 20 more are over the limit and stay behind. Nothing has moved yet.");
  });
});
