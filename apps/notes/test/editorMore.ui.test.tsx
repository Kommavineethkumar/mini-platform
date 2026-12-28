// @vitest-environment happy-dom
// The note toolbar's one More menu: a plain note's bar is the mode switch, Pin, History and More, and what used to sit
// beside them (change kind, copy, delete) is a row in More, reached with the keyboard as well as the mouse.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const NOTE = { id: "n_1", text: "# Plan\nnow text", title: "Plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ toast: vi.fn(async () => {}), toastError: vi.fn(), openView: vi.fn(), request: vi.fn(async () => [] as unknown[]) }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async () => ({
  ...(await import("../../../sdk/js/src/source")), ...(await import("../../../sdk/js/src/boardHandoff")), ...(await import("../../../sdk/js/src/boardMarkdown")),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: sdk.toastError, openView: sdk.openView }, request: sdk.request,
  },
}));
import { formatShortcut } from "@mini/kit";
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); vi.clearAllMocks(); });
const tick = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
async function mount() { apiMocks.list.mockResolvedValue([NOTE]); await act(async () => { render(<App />, host); }); await tick(); }
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const more = () => must(host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]'));
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
const row = (name: string) => rows().find((b) => b.querySelector(".t")?.firstChild?.textContent === name);
const open = async () => { await act(async () => { more().click(); }); await tick(); };
/** The menu with the rows "More…" keeps, when it is long enough to have one. */
const openAll = async () => { await open(); const rest = row("More…"); if (rest) await act(async () => { rest.click(); }); await tick(); };

describe("the note editor's More menu", () => {
  it("leaves a plain note's bar with the mode switch, Pin, History and More", async () => {
    await mount();
    const bar = must(host.querySelector(".editor .bar"));
    expect(bar.querySelector('[aria-label="Editor mode"]')).toBeTruthy();
    const actions = [...bar.querySelectorAll<HTMLButtonElement>(".editor-actions button")].map((b) => b.getAttribute("aria-label"));
    expect(actions).toEqual(["Pin note", "History", "More"]);
    expect(more().getAttribute("aria-haspopup")).toBe("menu");
    expect(host.querySelector(".collaboration")).toBeNull();
  });

  it("lists what most people do with a note, keeps the rest behind More…, and ends with Delete note", async () => {
    await mount();
    await open();
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(rows().map((b) => b.querySelector(".t")?.firstChild?.textContent)).toEqual(["Add a drawing…", "Add from your sources…", "Writing mode", "Copy with formatting", "Make a copy", "Make a page for someone…", "Send to…", "Add to a task…", "More…", "Delete note"]);
    const menu = must(document.querySelector('[role="menu"][aria-label="More"]'));
    const kids = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((e) => e.getAttribute("role"));
    expect(kids.map((r) => (r === "separator" ? "-" : "o")).join("")).toBe("ooooooooo-o");
    // Simple first: a menu stays within about ten rows.
    expect(rows().length).toBeLessThanOrEqual(10);
    // Nothing went away: the rest opens in place.
    await act(async () => { must(row("More…")).click(); });
    for (const name of ["Present as slides", "Change kind…", "Copy as Markdown", "Agents can only read", "Export as Markdown", "Import notes…"]) expect(row(name)).toBeDefined();
  });

  it("What Notes can do opens Mini's page of Notes' features", async () => {
    await mount();
    await openAll();
    await act(async () => { must(row("What Notes can do")).click(); });
    expect(sdk.openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "labs", row: "labs-in-notes", rowAt: expect.any(Number) } });
  });

  it("Keyboard shortcuts lists the keys that move a line, finds them by other words, and gives the keyboard back", async () => {
    await mount();
    await openAll();
    await act(async () => { must(row("Keyboard shortcuts")).click(); });
    await tick();
    const dialog = must(document.querySelector<HTMLElement>('[role="dialog"]'));
    const keysOf = (does: string) => [...must([...dialog.querySelectorAll("dt")].find((d) => d.firstChild?.textContent?.startsWith(does))).nextElementSibling?.querySelectorAll(".kbd") ?? []].map((k) => k.textContent);
    expect(keysOf("Move a line")).toEqual([formatShortcut("Alt+Shift+ArrowUp")]);
    expect(keysOf("Move it down")).toEqual([formatShortcut("Alt+Shift+ArrowDown")]);
    expect(dialog.textContent).not.toContain("Strikethrough");
    const box = must(dialog.querySelector("input"));
    await act(async () => { box.value = "indent"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    expect([...dialog.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Set a list item in, or back out"]);
    await act(async () => { must(dialog.querySelector<HTMLButtonElement>('[aria-label="Close"]')).click(); });
    await tick();
    expect(document.activeElement).toBe(more());
  });

  it("closes on Escape and gives the keyboard back to More", async () => {
    await mount();
    more().focus();
    await open();
    expect(rows().length).toBeGreaterThan(0);
    await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await tick();
    expect(rows()).toEqual([]);
    expect(document.activeElement).toBe(more());
  });

  it("Put on a board opens Canvas with the note's words and the way back to it, says when Canvas is not here, and is not offered for a bare title", async () => {
    await mount();
    await openAll();
    await act(async () => { must(row("Put on a board")).click(); });
    await tick();
    expect(sdk.openView).not.toHaveBeenCalled();
    expect(sdk.toastError).toHaveBeenCalledWith("Canvas is not installed here. Install it from the Library, then try again.");
    sdk.request.mockResolvedValue([{ id: "dev.mini.canvas", enabled: true }]);
    await openAll();
    await act(async () => { must(row("Put on a board")).click(); });
    await tick();
    expect(sdk.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ app: "dev.mini.canvas", view: "main", params: { handoff: expect.objectContaining({
      v: 1, from: "notes", title: "Plan", groups: [{ title: "Plan", items: [{ text: "now text", from: { kind: "note", id: "n_1", title: "Plan" } }] }] }) } }));
    render(null, host);
    apiMocks.list.mockResolvedValue([{ ...NOTE, text: "# Plan\n" }]);
    await act(async () => { render(<App />, host); });
    await tick(); await openAll();
    expect(row("Copy as Markdown")).toBeDefined();
    expect(row("Put on a board")).toBeUndefined();
  });

  it("Change kind… opens the kind picker in its place, and focus comes back to More when it closes", async () => {
    await mount();
    await openAll();
    await act(async () => { must(row("Change kind…")).click(); });
    await tick();
    expect(rows()).toEqual([]);
    const picker = must(document.querySelector('[role="menu"][aria-label="Change kind"]'));
    const note = must([...picker.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Note"));
    await act(async () => { note.click(); });
    await tick();
    expect(document.querySelector('[role="menu"][aria-label="Change kind"]')).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it("Copy with formatting hands over real headings for a mail and plain words for the rest, and says when it cannot", async () => {
    const wrote: Record<string, Blob>[] = [];
    vi.stubGlobal("ClipboardItem", class { constructor(items: Record<string, Blob>) { wrote.push(items); } });
    const write = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
    await mount();
    await open();
    await act(async () => { must(row("Copy with formatting")).click(); });
    await tick();
    expect(await must(wrote[0]?.["text/html"]).text()).toBe("<h1>Plan</h1>\n<p>now text</p>");
    expect(await must(wrote[0]?.["text/plain"]).text()).toBe("Plan\n\nnow text");
    expect(sdk.toast).toHaveBeenCalledWith("Copied with its formatting");
    write.mockRejectedValueOnce(new Error("not allowed"));
    await open();
    await act(async () => { must(row("Copy with formatting")).click(); });
    await tick();
    expect(sdk.toast).toHaveBeenCalledTimes(1);
    expect(sdk.toastError).toHaveBeenCalledWith("Could not copy");
    vi.unstubAllGlobals();
  });

  it("Copy as Markdown writes the note's text and says so", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await mount();
    await openAll();
    await act(async () => { must(row("Copy as Markdown")).click(); });
    await tick();
    expect(writeText).toHaveBeenCalledWith(NOTE.text);
    expect(sdk.toast).toHaveBeenCalledWith("Copied");
  });

  it("Make a copy opens a new note with the same words, its title chosen to be typed over", async () => {
    vi.useFakeTimers();
    try {
      apiMocks.create.mockImplementation(async (text: string) => ({ id: "n_2", note: { ...NOTE, id: "n_2", text, title: "Copy of Plan" } }));
      await mount();
      await open();
      await act(async () => { must(row("Make a copy")).click(); await vi.advanceTimersByTimeAsync(1000); });
      expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("# Copy of Plan\nnow text", false, "local:ws_1");
      const ta = must(host.querySelector<HTMLTextAreaElement>("textarea.body"));
      expect(ta.value.slice(ta.selectionStart, ta.selectionEnd)).toBe("Copy of Plan");
      expect(document.activeElement).toBe(ta);
      expect(apiMocks.update).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("Copy a link to this note writes what another note needs, and is not offered for a title that cannot be linked", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await mount();
    await openAll();
    await act(async () => { must(row("Copy a link to this note")).click(); });
    await tick();
    expect(writeText).toHaveBeenCalledWith("[[Plan]]");
    render(null, host);
    apiMocks.list.mockResolvedValue([{ ...NOTE, text: "# Plan [old]\nx", title: "Plan [old]" }]);
    await act(async () => { render(<App />, host); });
    await tick(); await openAll();
    expect(row("Make a copy")).toBeDefined();
    expect(row("Copy a link to this note")).toBeUndefined();
  });

  it("Make a checklist turns the lines under the title into to-dos, with an Undo", async () => {
    apiMocks.update.mockImplementation(async (_id: string, patch: { text?: string }) => ({ ...NOTE, ...patch }));
    await mount();
    await openAll();
    expect(row("Make a checklist")).toBeUndefined();
    render(null, host);
    apiMocks.list.mockResolvedValue([{ ...NOTE, text: "# Plan\nmilk\n- tea" }]);
    await act(async () => { render(<App />, host); });
    await tick(); await openAll();
    await act(async () => { must(row("Make a checklist")).click(); });
    await tick();
    expect(must(host.querySelector<HTMLTextAreaElement>("textarea.body")).value).toBe("# Plan\n- [ ] milk\n- [ ] tea");
    expect(sdk.toast).toHaveBeenCalledWith("Made 2 to-dos", "Undo");
    await openAll();
    expect(row("Make a checklist")).toBeUndefined();
  });

  it("Agents can only read marks the note, says so beside it, and the same row takes the mark off", async () => {
    apiMocks.update.mockImplementation(async (_id: string, patch: { agentAccess?: string }) => ({ ...NOTE, ...(patch.agentAccess === "read" ? { agentAccess: "read" } : {}) }));
    await mount();
    expect(host.querySelector(".agents-read")).toBeNull();
    await openAll();
    expect(must(row("Agents can only read")).getAttribute("aria-current")).toBeNull();
    await act(async () => { must(row("Agents can only read")).click(); });
    await tick();
    expect(apiMocks.update).toHaveBeenLastCalledWith("n_1", { agentAccess: "read" }, "local:ws_1");
    expect(must(host.querySelector(".foot .agents-read")).textContent).toContain("Agents can only read");
    expect(host.querySelector('.item [role="img"][aria-label="Agents can only read"]')).toBeTruthy();
    // The person still writes in it.
    expect(must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]')).readOnly).toBe(false);
    // While it is on it is in sight, not behind More….
    await open();
    expect(must(row("Agents can only read")).getAttribute("aria-current")).toBe("true");
    await act(async () => { must(row("Agents can only read")).click(); });
    await tick();
    expect(apiMocks.update).toHaveBeenLastCalledWith("n_1", { agentAccess: "change" }, "local:ws_1");
    expect(host.querySelector(".agents-read")).toBeNull();
  });
});
