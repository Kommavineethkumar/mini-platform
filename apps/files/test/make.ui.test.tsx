// @vitest-environment happy-dom
// Make something from a file (Labs): what each app is handed, where it can be found, what came of the file, and the way back in.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { UNKNOWN_FILE } from "../src/handle/openHandle";
import { dayFor, NAME_MAX, sendOf, titleOf } from "../src/make/plan";
import { readTaskLink } from "../../teamboard/src/taskLinks";
import { menuItem, moreButton, openMore, press } from "./menus";

const REF = "f_0123456789abcdef", ROW = "Make from this…";
const entry = (path: string, kind: "file" | "dir") => ({ path, name: path.split("/").at(-1) ?? path, kind, size: 9, mtime: 1, hidden: false, blocked: path.endsWith(".pem") });
const api = vi.hoisted(() => ({
  list: vi.fn(), recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  read: vi.fn(async (_path: string) => ({ preview: { kind: "markdown", content: "# Prices\nsecret words", outline: [], size: 9 } })),
  checkpoints: vi.fn(async () => ({ checkpoints: [] })), search: vi.fn(async () => ({ results: [] })),
  handle: vi.fn(), handleOf: vi.fn(), fileOfHandle: vi.fn(),
}));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error).message) }));
const sdk = vi.hoisted(() => ({
  send: vi.fn(), toastError: vi.fn(), linksOf: vi.fn(), settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>, workspace: "fixture",
  heard: new Map<string, Set<(e: never) => void>>(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get context() { return { workspace: sdk.workspace }; }, get settings() { return sdk.settings; }, view: { get params() { return sdk.params; }, slot: "full-page" },
  on: (name: string, fn: (e: never) => void) => { const all = sdk.heard.get(name) ?? new Set(); all.add(fn); sdk.heard.set(name, all); return () => all.delete(fn); },
  handle: () => () => {}, links: { of: sdk.linksOf }, intents: { send: sdk.send }, ui: { setTitle: () => {}, toast: () => {}, toastError: sdk.toastError },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const tell = async (name: string, e: unknown) => { await act(async () => { for (const fn of [...sdk.heard.get(name) ?? []]) fn(e as never); await Promise.resolve(); }); };
const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => {
  sdk.settings = { labsMakeFrom: true }; sdk.params = {}; sdk.workspace = "fixture"; sdk.heard.clear();
  api.list.mockImplementation(async (path: string) => ({ path, entries: path ? [entry(`${path}/Price list.pdf`, "file")] : [entry("clients", "dir"), entry("2026-12-31 invoice.csv", "file")] }));
  api.handle.mockResolvedValue({ ref: REF });
  api.handleOf.mockResolvedValue({});
  sdk.send.mockResolvedValue({ ok: true, handler: "x", status: "opened" });
  sdk.linksOf.mockResolvedValue([]);
});
afterEach(async () => { await act(() => render(null, root)); vi.clearAllMocks(); });
const mount = async () => { await act(() => render(<App />, root)); await vi.waitFor(() => expect(moreButton(root, "file")).not.toBeNull()); await act(async () => { await Promise.resolve(); }); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const outs = () => [...(dialog()?.querySelectorAll<HTMLButtonElement>(".make-out") ?? [])];
const openSheet = async () => { await openMore(root, "file"); if (!menuItem(ROW)) await press(menuItem("More…")); await press(menuItem(ROW)); };
const rowCount = () => document.body.querySelectorAll('[role="menu"] [role="menuitem"]').length;

describe("Make from this…", () => {
  it("adds no row to a file's menu that is full, and stays within ten in any other", async () => {
    const rows = async (name: string, on: boolean) => {
      sdk.settings = { labsMakeFrom: on };
      api.list.mockResolvedValue({ path: "", entries: [entry(name, "file")] });
      await mount();
      await openMore(root, "file");
      const n = rowCount();
      await act(() => render(null, root));
      return n;
    };
    expect(await rows("a.csv", true)).toBe(await rows("a.csv", false));
    expect(await rows("a.md", true)).toBeLessThanOrEqual(10);
    expect(await rows("scan.zip", true)).toBeLessThanOrEqual(10);
  });
  it("opens three ways on, and nothing goes anywhere before one is pressed", async () => {
    await mount();
    await openSheet();
    expect(outs().map((b) => b.querySelector(":scope > b")?.textContent)).toEqual(["Note", "Task", "Event"]);
    // The day in the name is on the event's sheet before it is chosen.
    expect(outs()[2]?.textContent).toMatch(/31.*2026/);
    expect(dialog()?.querySelector(".make-page")?.getAttribute("aria-hidden")).toBe("true");
    expect(api.handle).not.toHaveBeenCalled();
    expect(sdk.send).not.toHaveBeenCalled();
  });
  it("hands each app the name and the handle, and never the folder or the words", async () => {
    await mount();
    const back = { view: "main", params: { ref: REF } }, title = "2026-12-31 invoice.csv";
    for (const [i, sent] of [{ intent: "create.note", data: { text: title, back } }, { intent: "task.link", data: { title, back } }, { intent: "create.event", data: { title, start: "2026-12-31", back } }].entries()) {
      await openSheet();
      await press(outs()[i] as HTMLElement);
      await vi.waitFor(() => expect(dialog()).toBeNull());
      expect(sdk.send).toHaveBeenLastCalledWith(sent);
    }
    expect(api.handle).toHaveBeenCalledWith("2026-12-31 invoice.csv");
    expect(JSON.stringify(sdk.send.mock.calls)).not.toMatch(/secret|workspace|clients/);
  });
  it("is in a folder's row and in its own More, and gone for what Files keeps closed", async () => {
    api.list.mockImplementation(async (path: string) => ({ path, entries: path ? [entry(`${path}/a.md`, "file")] : [entry("clients", "dir"), entry("a.md", "file"), entry("server.pem", "file")] }));
    await mount();
    const option = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(name));
    await act(async () => { option("clients")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); });
    await press(menuItem(ROW));
    await press(outs()[1] as HTMLElement);
    expect(api.handle).toHaveBeenCalledWith("clients");
    expect(sdk.send).toHaveBeenLastCalledWith({ intent: "task.link", data: { title: "clients", back: { view: "main", params: { ref: REF } } } });
    await act(async () => { option("server.pem")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); });
    expect(menuItem("Copy path")).not.toBeNull();
    expect(menuItem(ROW)).toBeNull();
  });
  it("takes the place of Add to a task…, which is one of its three ways on, and Board can read what it sends", async () => {
    await mount();
    await openMore(root, "file");
    if (menuItem("More…")) await press(menuItem("More…"));
    expect(menuItem("Add to a task…")).toBeNull();
    expect(menuItem(ROW)).not.toBeNull();
    const sent = sendOf("task", "clients/Price list.pdf", "file", REF);
    expect(readTaskLink({ ...sent, from: "dev.mini.files" })).toEqual({ ok: true, work: { app: "dev.mini.files", title: "Price list.pdf", back: { view: "main", params: { ref: REF } } } });
  });
  it("sends the open file's words with its handle too, not its place", async () => {
    api.list.mockResolvedValue({ path: "", entries: [entry("a.md", "file")] });
    await mount();
    const send = async () => { await openMore(root, "file"); if (!menuItem("Send to…")) await press(menuItem("More…")); await press(menuItem("Send to…")); await vi.waitFor(() => expect(sdk.send).toHaveBeenCalled()); };
    await send();
    expect(sdk.send.mock.lastCall?.[0]).toMatchObject({ intent: "share.text", data: { back: { view: "main", params: { ref: REF } } } });
    sdk.send.mockClear();
    api.handle.mockRejectedValue(new Error("no"));
    await send();
    expect(sdk.send.mock.lastCall?.[0].data).not.toHaveProperty("back");
  });
  it("stays open with the reason when it did not go, and hands nothing over after a workspace switch", async () => {
    await mount();
    await openSheet();
    api.handle.mockRejectedValueOnce(new Error("That file no longer exists."));
    await press(outs()[0] as HTMLElement);
    await vi.waitFor(() => expect(dialog()?.textContent).toContain("That file no longer exists."));
    api.handle.mockImplementationOnce(async () => { sdk.workspace = "other"; return { ref: REF }; });
    await press(outs()[0] as HTMLElement);
    expect(sdk.send).not.toHaveBeenCalled();
  });
  it("is not there with the switch off, and asks no app anything", async () => {
    sdk.settings = {};
    api.handleOf.mockResolvedValue({ ref: REF });
    await mount();
    await openMore(root, "file");
    if (menuItem("More…")) await press(menuItem("More…"));
    expect(menuItem(ROW)).toBeNull();
    expect(menuItem("Add to a task…")).not.toBeNull();
    for (const f of [api.handle, api.handleOf, sdk.linksOf, sdk.send]) expect(f).not.toHaveBeenCalled();
  });
});

describe("Went to", () => {
  const went = (app: string, kind?: string) => ({ app, at: 1, open: vi.fn(), ...(kind ? { kind } : {}) });
  it("says where the open file went, each opened by a press", async () => {
    const note = went("Notes", "note"), board = went("Board");
    api.handleOf.mockResolvedValue({ ref: REF });
    sdk.linksOf.mockResolvedValue([note, board]);
    await mount();
    await vi.waitFor(() => expect(root.querySelector(".made-from")).not.toBeNull());
    expect(sdk.linksOf).toHaveBeenCalledWith({ view: "main", params: { ref: REF } });
    expect(root.querySelector(".made-from")?.textContent?.replace(/\s+/g, " ")).toMatch(/^Went to ?Notes \(note\), ?Board ?$/);
    const [first, second] = [...root.querySelectorAll<HTMLElement>(".made-from button")];
    await press(first as HTMLElement);
    expect(note.open).toHaveBeenCalledTimes(1);
    await press(second as HTMLElement);
    expect(board.open).toHaveBeenCalledTimes(1);
  });
  it("asks again when the person comes back, and nothing for a file that was never given a handle", async () => {
    await mount();
    expect(root.querySelector(".made-from")).toBeNull();
    expect(sdk.linksOf).not.toHaveBeenCalled();
    api.handleOf.mockResolvedValue({ ref: REF });
    sdk.linksOf.mockResolvedValue([went("Schedule")]);
    await tell("visibility", true);
    await vi.waitFor(() => expect(root.querySelector(".made-from")?.textContent).toContain("Schedule"));
  });
});

describe("opened by a handle", () => {
  it("shows the file where it is now, when Files opens with it and later", async () => {
    sdk.params = { ref: REF };
    api.fileOfHandle.mockResolvedValue({ found: { state: "here", path: "clients/Price list.pdf", kind: "file" } });
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(api.read).toHaveBeenCalledWith("clients/Price list.pdf"));
    api.fileOfHandle.mockResolvedValue({ found: { state: "here", path: "clients", kind: "dir" } });
    await tell("command", { name: "view.params", args: { ref: REF } });
    await vi.waitFor(() => expect(api.list.mock.calls.at(-1)?.[0]).toBe("clients"));
  });
  it("says plainly that one it does not know is not here, without looking further", async () => {
    await mount();
    api.fileOfHandle.mockResolvedValue({ found: { state: "unknown" } });
    await tell("command", { name: "view.params", args: { ref: REF } });
    await vi.waitFor(() => expect(root.textContent).toContain(UNKNOWN_FILE));
    api.fileOfHandle.mockClear();
    await tell("command", { name: "view.params", args: { ref: "../../secret" } });
    expect(api.fileOfHandle).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain("secret/");
  });
});

describe("what is handed over", () => {
  it("reads a day only from a paper's, a table's or a text's name, and only one plainly written", () => {
    expect(dayFor("in/2026-12-31 invoice.pdf", "file")).toEqual({ y: 2026, m: 12, d: 31 });
    expect(dayFor("Offer 14 March 2026.txt", "file")).toEqual({ y: 2026, m: 3, d: 14 });
    for (const none of ["invoice.pdf", "20261231.pdf", "03-04-2026.pdf", "2026-13-01.csv", "2026-12-31 party.jpg", "2026-12-31/invoice.pdf"]) expect(dayFor(none, "file"), none).toBeUndefined();
    expect(dayFor("2026-12-31 trip", "dir")).toBeUndefined();
    expect(sendOf("task", "2026-12-31 invoice.pdf", "file", REF).data).not.toHaveProperty("start");
    expect(sendOf("event", "invoice.pdf", "file", REF).data).not.toHaveProperty("start");
  });
  it("cuts a long name in its middle and drops what no title can hold", () => {
    const long = titleOf(`a/${"Longname ".repeat(30)}final.pdf`);
    expect(long.length).toBeLessThanOrEqual(NAME_MAX);
    expect(long).toMatch(/^Longname .*….*final\.pdf$/);
    expect(titleOf("a/two\nlines\u0007.md")).toBe("two lines .md");
    expect(titleOf(`a/${"👍".repeat(100)}.md`).length).toBeLessThanOrEqual(NAME_MAX);
  });
});
