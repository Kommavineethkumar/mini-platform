// @vitest-environment happy-dom
// "Save to Notes": the capture sheet. What it offers for a payload, that nothing is saved before Save, the note picker and
// its guarded append, the confirmation with Open note and Undo, and the team room as a second place to keep a capture.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const sdk = vi.hoisted(() => ({
  params: {} as unknown, instance: "", kv: new Map<string, unknown>(), listeners: new Map<string, (a: unknown) => void>(), collab: undefined as unknown,
  call: vi.fn(async (_action: string, _input: Record<string, unknown>): Promise<unknown> => ({})), openView: vi.fn(), setTitle: vi.fn(), close: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()), mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { id: "capture", get params() { return sdk.params; }, get instance() { return sdk.instance; }, slot: "pane" },
    kv: { get: async (k: string) => structuredClone(sdk.kv.get(k)), set: async (k: string, v: unknown) => { sdk.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { sdk.kv.delete(k); } },
    get collab() { return sdk.collab; },
    call: sdk.call, typed: () => ({ call: sdk.call }), on: (name: string, cb: (a: unknown) => void) => { sdk.listeners.set(name, cb); return () => {}; },
    ui: { setTitle: sdk.setTitle, openView: sdk.openView, close: sdk.close },
  },
}));
import { CaptureView } from "../src/capture/CaptureView";
import { teamStore } from "../src/capture/store";
import { parseCapture } from "../src/capture/capture";
import type { NotesRoom } from "../src/collab";
import type { Note } from "../src/core";

/** The value, or the test fails here saying it was missing. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}

const URL_A = "https://github.com/acme/ring";
const PAGE = { capture: { url: URL_A, title: "Ring buffers", selection: "A ring buffer is a queue.", text: "All of the page.", app: "Browser" }, kinFrom: { id: "t7", appId: "dev.mini.browser" } };
const NOTES = [
  { id: "n_1", text: "Reading list\n\n- one", title: "Reading list", pinned: false, kind: "note", createdAt: 1, updatedAt: 5_000 },
  { id: "n_2", text: "Cache work", title: "Cache work", pinned: true, kind: "note", createdAt: 1, updatedAt: 9_000 },
];

const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear(); sdk.params = PAGE; sdk.collab = undefined; sdk.instance = ""; sdk.kv.clear();
  sdk.call.mockImplementation(async (action, input) => {
    if (action === "notes.list.v1") return { notes: NOTES };
    if (action === "notes.search.v1") return { notes: NOTES.filter((n) => n.text.toLowerCase().includes(String(input.query).toLowerCase())) };
    if (action === "notes.create.v1") return { id: "n_new", note: { id: "n_new", title: "Ring buffers", text: input.text }, undo: { action: "notes.delete.v1", input: { id: "n_new", expectedUpdatedAt: 7 }, title: "Move to Trash" } };
    if (action === "notes.update.v1") return { note: { id: input.id, title: "Reading list" }, undo: { action: "notes.revisions.restore.v1", input: { id: input.id, revisionId: "r_1", expectedUpdatedAt: 8 }, title: "Put back" } };
    return {};
  });
});
afterEach(() => render(null, host));

const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const mount = async () => { await act(async () => { render(<CaptureView />, host); }); await tick(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.textContent ?? "").trim() === name);
const group = (legend: string) => [...host.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent === legend);
const radios = (legend: string) => [...(group(legend)?.querySelectorAll("label.mini-radio") ?? [])].map((l) => (l.querySelector("span:last-child")?.firstChild?.textContent ?? "").trim());
const radio = (legend: string, name: string) => [...(group(legend)?.querySelectorAll<HTMLLabelElement>("label.mini-radio") ?? [])].find((l) => (l.textContent ?? "").startsWith(name))?.querySelector("input");
const type = async (input: HTMLInputElement, value: string) => { await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); };
/** With one way to save, there is no "Save as" choice, only the words for that way. */
const onlyWay = () => { expect(group("Save as")).toBeUndefined(); return host.querySelector(".capture-one")?.firstElementChild?.textContent; };
const lineField = () => must(host.querySelector<HTMLInputElement>('input[placeholder="Optional"]'));
const READS = ["notes.list.v1", "notes.search.v1", "notes.get.v1", "notes.collecting.v1"];
const writes = () => sdk.call.mock.calls.filter(([a]) => !READS.includes(a));

describe("the sheet", () => {
  it("says where the capture came from and offers what the payload supports", async () => {
    await mount();
    expect(host.querySelector("h1")?.textContent).toBe("Save to Notes");
    expect(host.querySelector(".capture-from")?.textContent).toBe("From the Browser · github.com");
    expect(radios("Save as")).toEqual(["Clip", "Bookmark", "Whole page"]);
    expect(radio("Save as", "Clip")?.checked).toBe(true);
    expect(host.querySelector("blockquote.capture-preview")?.textContent).toBe("A ring buffer is a queue.");
    expect(radios("Add to")).toEqual(["New note", "Existing note"]);
    expect(radio("Add to", "New note")?.checked).toBe(true);
    // The line, the place and "Existing note" wait under "More options", closed at rest, in this order.
    const more = must(host.querySelector<HTMLDetailsElement>("details.capture-more"));
    expect(more.open).toBe(false);
    expect(more.querySelector("summary")?.textContent).toBe("More options");
    expect(more.contains(lineField())).toBe(true);
    expect(more.contains(group("Add to") ?? null)).toBe(true);
    expect(group("Save as")?.compareDocumentPosition(more)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // A personal workspace has one place to keep it, so the choice is not shown.
    expect(group("Keep it in")).toBeUndefined();
    expect(host.textContent).toContain("The page address and title are kept as the source. Private tabs cannot be saved.");
    expect(sdk.setTitle).toHaveBeenCalledWith("Save to Notes", "github.com");
    // A frame may not take the keyboard before the person has acted in it, so nothing is focused on opening.
    expect(document.activeElement).not.toBe(lineField());
    // Nothing is saved, and no note read, by opening the sheet: it only asks which note passages go to.
    expect(sdk.call.mock.calls).toEqual([["notes.collecting.v1", {}]]);
  });

  it("leaves out Clip with no selection and Bookmark with no address", async () => {
    sdk.params = { intent: "share.url", data: { url: URL_A, title: "Ring buffers" }, from: "dev.mini.browser" };
    await mount();
    expect(onlyWay()).toBe("Bookmark");
    expect(host.querySelector(".capture-bookmark")?.textContent).toContain(URL_A);
    render(null, host);
    sdk.params = { intent: "share.text", data: { text: "just words" }, from: "dev.acme.pad" };
    await mount();
    expect(onlyWay()).toBe("All of it");
    expect(host.querySelector(".capture-from")).toBeNull();
  });

  it("says when only the start of a long page was read", async () => {
    sdk.params = { capture: { url: URL_A, title: "Ring buffers", text: "p".repeat(20_000), textCut: true } };
    await mount();
    expect(group("Save as")?.textContent).toContain("The first 20,000 characters of the page");
  });

  it("shows untrusted text as text", async () => {
    sdk.params = { capture: { url: URL_A, title: "<img src=x onerror=alert(1)>", selection: "<script>alert(1)</script>" } };
    await mount();
    expect(host.querySelector("img, script")).toBeNull();
    expect(host.querySelector(".capture-title")?.textContent).toBe("<img src=x onerror=alert(1)>");
  });

  it("says so when it opens with nothing to save", async () => {
    sdk.params = {};
    await mount();
    expect(host.textContent).toContain("Nothing to save yet");
    expect(button("Save")).toBeUndefined();
    await click(button("Open Notes"));
    expect(sdk.openView).toHaveBeenCalledWith({ view: "main" });
  });

  it("saves a new note of the chosen kind with the person's line, then offers Open note and Undo", async () => {
    await mount();
    await click(radio("Save as", "Bookmark"));
    await type(lineField(), "for the cache work");
    await click(button("Save"));
    expect(writes()).toEqual([["notes.create.v1", {
      text: "Ring buffers\n\nfor the cache work", kind: "bookmark", url: URL_A, sourceTitle: "Ring buffers", app: "Browser", expectedWorkspace: "local:ws_1",
      kinSource: { appId: "dev.mini.browser", id: "t7" },
    }]]);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Saved to Notes");
    expect(sdk.close).not.toHaveBeenCalled();
    await click(button("Open note"));
    expect(sdk.openView).toHaveBeenCalledWith({ view: "main", params: { noteId: "n_new" } });
    // NC1: the sheet asks the shell to close it once the note is open in Notes.
    expect(sdk.close).toHaveBeenCalledTimes(1);
    await click(button("Undo"));
    expect(sdk.call).toHaveBeenLastCalledWith("notes.delete.v1", { id: "n_new", expectedUpdatedAt: 7, expectedWorkspace: "local:ws_1" });
    // Back on the sheet with the capture still there.
    expect(host.textContent).toContain("Taken back. The new note is in Trash.");
    expect(button("Save")?.disabled).toBe(false);
    expect(lineField().value).toBe("for the cache work");
    expect(document.activeElement).toBe(lineField());
  });

  it("saves the whole page as a clip with Mod+Enter, once", async () => {
    await mount();
    await click(radio("Save as", "Whole page"));
    const key = () => host.querySelector(".capture")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    await act(async () => { key(); key(); });
    await tick();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.[1]).toMatchObject({ text: "Ring buffers\n\nAll of the page.", kind: "clip" });
    // Enter alone does not save.
    render(null, host); sdk.call.mockClear();
    await mount();
    await act(async () => { host.querySelector(".capture")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(writes()).toHaveLength(0);
  });

  it("Cancel saves nothing, asks the shell to close the sheet, and can be taken back where it stays", async () => {
    await mount();
    await click(button("Cancel"));
    expect(sdk.close).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Nothing was saved");
    expect(writes()).toHaveLength(0);
    await click(button("Back to the capture"));
    expect(button("Save")).toBeTruthy();
    // With nothing typed, "More options" is still closed, so the cursor waits on its summary rather than a hidden field.
    expect(host.querySelector<HTMLDetailsElement>("details.capture-more")?.open).toBe(false);
    expect(document.activeElement).toBe(host.querySelector(".capture-more > summary"));
  });

  it("keeps \"More options\" open while one of its choices is in use", async () => {
    await mount();
    const more = () => must(host.querySelector<HTMLDetailsElement>("details.capture-more"));
    await click(radio("Add to", "Existing note"));
    expect(more().open).toBe(true);
    // It does not snap shut under the person's hand when they go back to "New note".
    await click(radio("Add to", "New note"));
    expect(more().open).toBe(true);
    render(null, host);
    await mount();
    expect(more().open).toBe(false);
    await type(lineField(), "a line");
    expect(more().open).toBe(true);
  });

  it("Done closes the sheet after a save", async () => {
    await mount();
    await click(button("Save"));
    await click(button("Done"));
    expect(sdk.close).toHaveBeenCalledTimes(1);
    expect(writes()).toHaveLength(1);
  });

  it("keeps a page's highlights as the quotes they already are, as a clip that cites the tab", async () => {
    const md = "> 🟡 A ring buffer is a queue.\n\nWorth a look.\n\n> 🔵 It wraps.\n\n#highlights";
    sdk.params = { capture: { url: URL_A, title: "Ring buffers", selection: md, quoted: true, app: "Browser", prefer: "clip" }, kinFrom: { id: "t7", appId: "dev.mini.browser" } };
    await mount();
    expect(radios("Save as")).toEqual(["Clip", "Bookmark"]);
    expect(group("Save as")?.textContent).toContain("The passages, as quotes");
    await click(button("Save"));
    expect(writes()[0]?.[1]).toMatchObject({ text: `Ring buffers\n\n${md}`, kind: "clip", url: URL_A, kinSource: { appId: "dev.mini.browser", id: "t7" } });
  });

  it("keeps a task sent from Board as the text it is, and leads back to it", async () => {
    sdk.params = { intent: "share.text", from: "dev.mini.teamboard", data: { title: "Book the venue", text: "Task in To do\n\n- [ ] Ask for a quote", back: { view: "main", params: { task: "tsk_1" } } } };
    await mount();
    expect(onlyWay()).toBe("All of it");
    await click(button("From Board"));
    expect(sdk.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
    await click(button("Save"));
    expect(writes()[0]?.[1]).toMatchObject({ text: "Book the venue\n\nTask in To do\n\n- [ ] Ask for a quote", kind: "note", app: "Board", sourceTitle: "Book the venue" });
    // The way back stays beside the note on this device, not in its text.
    expect(JSON.stringify(writes())).not.toContain("tsk_1");
    expect(sdk.kv.get("way:n_new")).toEqual({ v: 1, list: [{ app: "dev.mini.teamboard", name: "Board", title: "Book the venue", view: "main", params: { task: "tsk_1" } }] });
    await click(button("Undo"));
    expect(sdk.kv.get("way:n_new")).toEqual({ v: 1, list: [] });
  });

  describe("a pane that starts again with what it was handed before", () => {
    const again = async () => { render(null, host); await mount(); await tick(12); };
    beforeEach(() => { sdk.instance = "p1"; });
    it("does not offer what was saved as if it were new", async () => {
      await mount(); await click(button("Save"));
      expect(JSON.stringify([...sdk.kv])).not.toContain("ring buffer");
      await again();
      expect(host.textContent).toContain("This is in your notes already");
      expect(button("Save")).toBeUndefined();
      await click(button("Open note"));
      expect(sdk.openView).toHaveBeenCalledExactlyOnceWith({ view: "main", params: { noteId: "n_new" } });
      await click(button("Save it again"));
      expect(button("Save")).toBeTruthy();
      // Another pane, and other words in this one, are not touched by it.
      sdk.instance = "p2"; await again();
      expect(button("Save")).toBeTruthy();
      sdk.instance = "p1"; sdk.params = { capture: { url: URL_A, title: "Another" } }; await again();
      expect(button("Save")).toBeTruthy();
    });
    it("says a cancelled one was not saved, and offers one that was taken back or is still open", async () => {
      await mount(); await click(button("Cancel")); await again();
      expect(host.textContent).toContain("Nothing was saved");
      await click(button("Back to the capture")); await again();
      await click(button("Save")); await click(button("Undo")); await again();
      expect(button("Save")).toBeTruthy();
    });
    it("takes the same thing sent anew while it is open", async () => {
      await mount(); await click(button("Save")); await again();
      await act(async () => { sdk.listeners.get("command")?.({ name: "view.params", args: PAGE }); }); await tick();
      expect(button("Save")).toBeTruthy();
    });
  });

  it("saves an Agent answer as a note that cites the chat, the whole of it or the part chosen", async () => {
    sdk.params = { capture: { title: "Ring buffers chat", text: "## Answer\n\nUse a ring buffer.", selection: "Use a ring buffer.", app: "Agent", prefer: "clip" }, kinFrom: { id: "conv_1", appId: "dev.mini.agent" } };
    await mount();
    expect(host.querySelector(".capture-from")?.textContent).toBe("From the Agent");
    expect(radios("Save as")).toEqual(["Clip", "All of it"]);
    expect(group("Save as")?.textContent).toContain("The part you chose, as a quote");
    expect(host.textContent).toContain("A link back to where this came from is kept with a new note.");
    expect(host.textContent).not.toContain("Private tabs");
    await click(radio("Save as", "All of it"));
    await click(button("Save"));
    expect(writes()).toEqual([["notes.create.v1", { text: "Ring buffers chat\n\n## Answer\n\nUse a ring buffer.", kind: "note", sourceTitle: "Ring buffers chat", app: "Agent", expectedWorkspace: "local:ws_1", aboutChat: { id: "conv_1", appId: "dev.mini.agent" } }]]);
  });

  it("keeps what Voice heard as a transcript", async () => {
    sdk.params = { capture: { title: "Said to Voice", text: "remind me about the ring buffer", app: "Voice", kind: "transcript", prefer: "page" } };
    await mount();
    expect(onlyWay()).toBe("Transcript");
    expect(host.querySelector(".capture-text .md")?.textContent).toBe("remind me about the ring buffer");
    await click(button("Save"));
    expect(writes()[0]?.[1]).toMatchObject({ text: "Said to Voice\n\nremind me about the ring buffer", kind: "transcript", app: "Voice" });
  });

  it("reads right for every sender: a lassoed region, the shell's Lasso, a Reader document", async () => {
    // The Browser's lassoed region: the text in it, as a clip that cites the page.
    sdk.params = { capture: { url: URL_A, title: "Ring buffers", selection: "Departs 09:40", app: "Browser", prefer: "clip" }, kinFrom: { id: "t7", appId: "dev.mini.browser" } };
    await mount();
    expect(group("Save as")?.textContent).toContain("The text, as a quote");
    expect(group("Save as")?.textContent).not.toContain("you chose");
    expect(host.textContent).toContain("Private tabs cannot be saved.");
    render(null, host);
    // The shell's Lasso in the Editor: share.text with the file's title and the app, no address.
    sdk.params = { intent: "share.text", data: { text: "fn wrap(i) { i % n }", title: "ring.rs", sourceTitle: "ring.rs", app: "Editor" }, from: "dev.mini.editor" };
    await mount();
    expect(host.querySelector(".capture-from")?.textContent).toBe("From the Editor");
    expect(onlyWay()).toBe("All of it");
    expect(host.querySelector(".capture-text pre")?.textContent).toBe("fn wrap(i) { i % n }");
    expect(host.textContent).toContain("Where it came from is kept as the source.");
    expect(host.textContent).not.toContain("Private tabs");
    expect(host.textContent).not.toContain("page address");
    render(null, host);
    // A link another app shared: no private tabs to speak of.
    sdk.params = { intent: "share.url", data: { url: URL_A, title: "Ring buffers" }, from: "dev.mini.agent" };
    await mount();
    expect(host.textContent).toContain("The page address and title are kept as the source.");
    expect(host.textContent).not.toContain("Private tabs");
    render(null, host);
    // A Reader document: a bookmark is a file and a page, not an address.
    sdk.params = { capture: { title: "Paper", path: "papers/a.pdf", page: 3, app: "Reader", prefer: "bookmark" } };
    await mount();
    expect(onlyWay()).toBe("Bookmark");
    expect(host.querySelector(".capture-one")?.textContent).toContain("The title, file and page only");
    expect(host.querySelector(".capture-one")?.textContent).not.toContain("address");
  });

  it("shows why a save failed and keeps the sheet", async () => {
    await mount();
    sdk.call.mockRejectedValueOnce(new Error("Workspace changed; return to the original workspace to save."));
    await click(button("Save"));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Workspace changed");
    expect(button("Save")?.disabled).toBe(false);
  });


  const later = (title: string, tail: string) => ({ capture: { url: `https://collect.example/${tail}`, title, selection: `Synthetic excerpt: ${title}.`, app: "Browser", prefer: "clip" } });
  const deliver = async (args: unknown) => {
    await act(() => { sdk.listeners.get("command")?.({ name: "view.params", args }); }); await tick();
  };
  const dirtyCapture = async () => {
    const input = lineField();
    await click(host.querySelector("details.capture-more summary"));
    input.focus();
    await type(input, "Remember this exact unsaved fixture line.");
    return input;
  };

  it("keeps the current typed line and keyboard while another capture waits", async () => {
    await mount();
    const input = await dirtyCapture();
    await deliver(later("Next fixture excerpt", "next"));
    expect(host.querySelector(".capture-title")?.textContent).toBe("Ring buffers");
    expect(lineField()).toBe(input);
    expect(input.value).toBe("Remember this exact unsaved fixture line.");
    expect(document.activeElement).toBe(input);
    const notice = must(host.querySelector('section[aria-label="New capture waiting"]'));
    expect(notice.textContent).toContain("Switching will discard your unsaved line.");
    expect([...notice.querySelectorAll("button")].map(b => b.textContent?.trim())).toEqual(["Keep editing", "Switch preview"]);
    const keep = must(button("Keep editing"));
    keep.focus();
    await act(() => { keep.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); }); await tick();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("Remember this exact unsaved fixture line.");
    expect(host.querySelector('section[aria-label="New capture waiting"]')).toBeNull();
    expect(writes()).toEqual([]);
    expect(sdk.openView).not.toHaveBeenCalled();
  });

  it("only switches on the current exact choice, not a newer arrival or an older detached control", async () => {
    await mount();
    const input = await dirtyCapture();
    await deliver(later("Second fixture excerpt", "second"));
    const retired = must(button("Switch preview"));
    retired.focus();
    await deliver(later("Third fixture excerpt", "third"));
    expect(retired.isConnected).toBe(false);
    await act(() => { retired.click(); }); await tick();
    expect(host.querySelector(".capture-title")?.textContent).toBe("Ring buffers");
    expect(input.value).toBe("Remember this exact unsaved fixture line.");
    await click(button("Switch preview"));
    expect(host.querySelector(".capture-title")?.textContent).toBe("Third fixture excerpt");
    expect(host.querySelector("blockquote.capture-preview")?.textContent).toBe("Synthetic excerpt: Third fixture excerpt.");
    expect(lineField().value).toBe("");
    expect(host.querySelector('section[aria-label="New capture waiting"]')).toBeNull();
    expect(writes()).toEqual([]);
    expect(sdk.openView).not.toHaveBeenCalled();
  });

  it.each([
    { name: "keyboard", detail: 0, moveElsewhere: false, focusTitle: true },
    { name: "pointer", detail: 1, moveElsewhere: false, focusTitle: false },
    { name: "newer focus", detail: 0, moveElsewhere: true, focusTitle: false },
  ])("moves focus only when $name owns the accepted Switch preview button", async ({ detail, moveElsewhere, focusTitle }) => {
    await mount();
    await dirtyCapture();
    await deliver(later("Exact next preview", "next"));
    const switcher = must(button("Switch preview"));
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      switcher.focus();
      await act(() => {
        switcher.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
        if (moveElsewhere) outside.focus();
      });
      await tick();

      const title = must(host.querySelector<HTMLElement>(".capture-title"));
      expect(title.textContent).toBe("Exact next preview");
      expect(host.querySelector("blockquote.capture-preview")?.textContent).toBe("Synthetic excerpt: Exact next preview.");
      expect(switcher.isConnected).toBe(false);
      if (focusTitle) {
        expect(title.tagName).toBe("H2");
        expect(title.tabIndex).toBe(-1);
      }
      expect(document.activeElement).toBe(focusTitle ? title : moveElsewhere ? outside : document.body);
      expect(lineField().value).toBe("");
      expect(writes()).toEqual([]);
      expect(sdk.openView).not.toHaveBeenCalled();
    } finally {
      outside.remove();
    }
  });

  it("still opens a later clean capture without asking, even when a previously typed line was cleared", async () => {
    await mount();
    const input = await dirtyCapture();
    await type(input, "");
    await deliver(later("Next fixture excerpt", "next"));
    expect(host.querySelector(".capture-title")?.textContent).toBe("Next fixture excerpt");
    expect(lineField().value).toBe("");
    expect(button("Switch preview")).toBeUndefined();
    expect(writes()).toEqual([]);
  });

  it("does not adopt a waiting preview on Cancel, Back, or teardown", async () => {
    await mount();
    await dirtyCapture();
    await deliver(later("Second fixture excerpt", "second"));
    const retired = must(button("Switch preview"));
    await click(button("Cancel"));
    expect(host.textContent).toContain("Nothing was saved");
    expect(sdk.close).toHaveBeenCalledOnce();
    await click(button("Back to the capture"));
    expect(host.querySelector(".capture-title")?.textContent).toBe("Ring buffers");
    expect(lineField().value).toBe("Remember this exact unsaved fixture line.");
    expect(button("Switch preview")).toBeUndefined();
    const oldListener = must(sdk.listeners.get("command"));
    await act(() => render(null, host));
    await act(() => { retired.click(); oldListener({ name: "view.params", args: later("Old view", "retired") }); }); await tick();
    sdk.params = later("Fresh fixture excerpt", "fresh");
    await mount();
    expect(host.querySelector(".capture-title")?.textContent).toBe("Fresh fixture excerpt");
    expect(lineField().value).toBe("");
    expect(button("Switch preview")).toBeUndefined();
    expect(writes()).toEqual([]);
  });

  it("does not interrupt a line while the first composition has not emitted an input yet", async () => {
    await mount();
    await click(host.querySelector("details.capture-more summary"));
    const input = lineField();
    input.focus();
    await act(() => {
      input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      sdk.listeners.get("command")?.({ name: "view.params", args: later("Second fixture excerpt", "second") });
    }); await tick();
    expect(document.activeElement).toBe(input);
    expect(lineField()).toBe(input);
    expect(button("Keep editing")).toBeDefined();
    await act(() => {
      input.value = "完了";
      input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    }); await tick();
    await click(button("Keep editing"));
    expect(lineField().value).toBe("完了");
    expect(host.querySelector(".capture-title")?.textContent).toBe("Ring buffers");
    expect(writes()).toEqual([]);
  });

  it("finishes only the explicitly saved capture without adopting a waiting preview", async () => {
    await mount();
    await dirtyCapture();
    await deliver(later("Second fixture excerpt", "second"));
    await click(button("Save"));
    expect(host.textContent).toContain("Saved to Notes");
    expect(host.textContent).not.toContain("Second fixture excerpt");
    expect(button("Switch preview")).toBeUndefined();
    expect(writes()).toEqual([["notes.create.v1", expect.objectContaining({
      text: expect.stringContaining("Remember this exact unsaved fixture line."),
    })]]);
    await click(button("Undo"));
    expect(host.querySelector(".capture-title")?.textContent).toBe("Ring buffers");
    expect(lineField().value).toBe("Remember this exact unsaved fixture line.");
    expect(button("Switch preview")).toBeUndefined();
    await deliver(later("Fresh fixture excerpt", "fresh"));
    expect(host.querySelector(".capture-title")?.textContent).toBe("Ring buffers");
    expect(button("Switch preview")).toBeDefined();
    expect(writes().map(([action]) => action)).toEqual(["notes.create.v1", "notes.delete.v1"]);
  });

  it("takes a later hand-off to the open sheet", async () => {
    await mount();
    await act(async () => { sdk.listeners.get("command")?.({ name: "view.params", args: { intent: "share.url", data: { url: "https://example.org/a", title: "Another" }, from: "dev.mini.reader" } }); });
    await tick();
    expect(host.querySelector(".capture-from")?.textContent).toBe("From the Reader · example.org");
    expect(onlyWay()).toBe("Bookmark");
  });
});

describe("adding to an existing note", () => {
  const rows = () => [...host.querySelectorAll<HTMLButtonElement>(".capture-rows button")];
  const pick = async () => { await mount(); await click(radio("Add to", "Existing note")); await wait(5); };

  it("lists the notes edited last, and Save waits for a choice", async () => {
    await pick();
    expect(rows().map((r) => r.querySelector(".mini-lr-title, .title")?.textContent ?? r.textContent)).toEqual([expect.stringContaining("Cache work"), expect.stringContaining("Reading list")]);
    expect(button("Save")?.disabled).toBe(true);
    expect(writes()).toHaveLength(0);
  });

  it("searches, moves through the rows with the arrows, and appends with the guard", async () => {
    await pick();
    const search = must(host.querySelector<HTMLInputElement>('input[aria-label="Search notes"]'));
    await type(search, "reading");
    await wait(140);
    expect(sdk.call).toHaveBeenCalledWith("notes.search.v1", { query: "reading", limit: 20 });
    expect(rows()).toHaveLength(1);
    search.focus();
    await act(async () => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(rows()[0]);
    await click(rows()[0]);
    expect(rows()[0]?.getAttribute("aria-current")).toBe("true");
    await click(button("Save"));
    expect(writes()).toEqual([["notes.update.v1", {
      id: "n_1", expectedUpdatedAt: 5_000, expectedWorkspace: "local:ws_1",
      text: `Reading list\n\n- one\n\n> A ring buffer is a queue.\n\n> — Source: [Ring buffers](${URL_A}) · via Browser`,
    }]]);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Added to “Reading list”");
    await click(button("Undo"));
    expect(sdk.call).toHaveBeenLastCalledWith("notes.revisions.restore.v1", { id: "n_1", revisionId: "r_1", expectedUpdatedAt: 8, expectedWorkspace: "local:ws_1" });
    expect(host.textContent).toContain("Taken back. The note is as it was.");
  });

  it("leaves a note that changed since alone, says so and asks for the choice again", async () => {
    await pick();
    await click(rows()[1]);
    sdk.call.mockImplementationOnce(async () => { throw new Error("That note changed since, so it was left as it is."); });
    await click(button("Save"));
    expect(host.querySelector('.capture > [role="alert"]')?.textContent).toContain("changed since");
    expect(button("Save")?.disabled).toBe(true);
    expect(rows().some((r) => r.getAttribute("aria-current") === "true")).toBe(false);
  });
});

describe("a team workspace", () => {
  /** A room that holds notes the way the SDK's does, as far as the capture store uses it. */
  function fakeRoom(seed: Note[] = []) {
    let seq = 0;
    const map = new Map(seed.map((n) => [n.id, { id: n.id, value: n, seq: ++seq, by: "usr_me", at: 1 }]));
    const room = {
      scope: { kind: "workspace", label: { workspace: "Design" }, role: "editor", capabilities: { canWrite: true } }, readOnly: false, close: vi.fn(),
      get: (id: string) => map.get(id), entries: () => [...map.values()],
      batch: vi.fn(async (ops: { id: string; value: Note; ifSeq?: number }[]) => {
        for (const op of ops) {
          if (op.ifSeq !== undefined && map.get(op.id)?.seq !== op.ifSeq) throw new Error("conflict");
          map.set(op.id, { id: op.id, value: op.value, seq: ++seq, by: "usr_me", at: 1 });
        }
      }),
      remove: vi.fn(async (id: string) => { map.delete(id); }),
    };
    return { room: room as unknown as NotesRoom, raw: room, map };
  }
  const team = (r: ReturnType<typeof fakeRoom>, canWrite = true) => ({ scope: () => ({ ...r.raw.scope, capabilities: { canWrite } }), room: vi.fn(async () => r.room) });

  it("offers the team beside Mine, keeps Mine as the choice, and says where a Mine save went", async () => {
    const r = fakeRoom();
    sdk.collab = team(r);
    await mount();
    expect(radios("Keep it in")).toEqual(["Mine", "Design"]);
    expect(radio("Keep it in", "Mine")?.checked).toBe(true);
    expect(host.querySelector(".capture-more")?.contains(group("Keep it in") ?? null)).toBe(true);
    await click(button("Save"));
    expect(writes()[0]?.[0]).toBe("notes.create.v1");
    expect(r.raw.batch).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Kept in your own notes on this device.");
    expect(button("Open note")).toBeUndefined();
  });

  it("saves into the team's room when the person chooses it, and takes it back", async () => {
    const r = fakeRoom();
    sdk.collab = team(r);
    await mount();
    await click(radio("Keep it in", "Design"));
    await click(button("Save"));
    expect(writes()).toHaveLength(0);
    const [made] = [...r.map.values()];
    expect(made?.value).toMatchObject({ kind: "clip", pinned: false, text: `Ring buffers\n\n> A ring buffer is a queue.\n\n> — Source: [Ring buffers](${URL_A}) · via Browser` });
    await click(button("Open note"));
    expect(sdk.openView).toHaveBeenCalledWith({ view: "main", params: { noteId: made?.id } });
    await click(button("Undo"));
    expect(r.map.size).toBe(0);
  });

  it("offers only Mine to someone who may not write there", async () => {
    const r = fakeRoom();
    const c = team(r, false);
    sdk.collab = c;
    await mount();
    expect(group("Keep it in")).toBeUndefined();
    expect(c.room).not.toHaveBeenCalled();
  });

  it("appends in the room on the version it read, and refuses a note that changed", async () => {
    const note: Note = { id: "n_t1", text: "Team list", pinned: false, createdAt: 1, updatedAt: 10 };
    const r = fakeRoom([note]);
    const store = teamStore(r.room);
    const c = must(parseCapture(PAGE));
    const [target] = await store.recent();
    const saved = await store.append(must(target), c, "bookmark", "worth a look");
    expect(r.raw.batch).toHaveBeenLastCalledWith([{ op: "set", id: "n_t1", value: expect.objectContaining({ text: `Team list\n\nworth a look\n\n> — Source: [Ring buffers](${URL_A}) · via Browser` }), ifSeq: 1 }]);
    await expect(store.append(must(target), c, "bookmark", "")).rejects.toThrow("changed since");
    await saved.undo?.();
    expect(r.map.get("n_t1")?.value.text).toBe("Team list");
    expect((await store.search("team")).map((t) => t.id)).toEqual(["n_t1"]);
  });
});

describe("adding under a heading", () => {
  const where = () => [...host.querySelectorAll("label")].find((l) => l.textContent === "Where in the note")?.parentElement?.querySelector("select");
  const pickNote = async (title: string) => { await click([...host.querySelectorAll<HTMLButtonElement>(".capture-rows button")].find((b) => b.textContent?.includes(title))); };

  it("is asked only for a note with two headings or more, starts at the end, and puts the quote where it was chosen", async () => {
    const trip = { id: "n_3", text: "# Trip\n\n## Food\n\n- soup\n\n## Trains", title: "Trip", pinned: false, kind: "note", createdAt: 1, updatedAt: 9_500 };
    sdk.call.mockImplementation(async (action, input) => (action === "notes.list.v1" ? { notes: [...NOTES, trip] } : { note: { id: input.id, title: "Trip" } }));
    await mount(); await click(radio("Add to", "Existing note")); await wait(5);
    await pickNote("Reading list");
    expect(where()).toBeUndefined();
    await pickNote("Trip");
    const select = must(where());
    expect([select.value, [...select.options].map((o) => o.text.trim())]).toEqual(["end", ["At the end", "Under Trip", "Under Food", "Under Trains"]]);
    select.value = "1";
    await act(async () => { select.dispatchEvent(new Event("change", { bubbles: true })); }); await tick();
    expect(host.textContent).toContain("Added under “Food”");
    await click(button("Save"));
    expect(writes()).toEqual([["notes.update.v1", expect.objectContaining({ id: "n_3", text: `# Trip\n\n## Food\n\n- soup\n\n> A ring buffer is a queue.\n\n> — Source: [Ring buffers](${URL_A}) · via Browser\n\n## Trains` })]]);
  });
});

describe("collecting in one note", () => {
  const inNote = (over: object = {}) => {
    const answer = must(sdk.call.getMockImplementation());
    sdk.call.mockImplementation(async (action, input) => (action === "notes.collecting.v1" ? { note: { id: "n_1", title: "Reading list" } } : action === "notes.get.v1" ? { note: { ...NOTES[0], ...over } } : answer(action, input)));
  };
  const add = () => button("Add to “Reading list”");

  it("offers the last note by its name, adds with one press, and Undo puts back which note it was", async () => {
    inNote(); sdk.kv.set("collecting.v1", { id: "n_1", at: 5 });
    await mount();
    await click(add());
    expect(writes()).toEqual([["notes.update.v1", expect.objectContaining({ id: "n_1", expectedUpdatedAt: 5_000, text: expect.stringContaining("> A ring buffer is a queue.\n\n> — Source: [Ring buffers]") })]]);
    expect(host.textContent).toContain("Added to “Reading list”");
    expect(sdk.kv.get("collecting.v1")).toMatchObject({ id: "n_1", at: expect.any(Number) });
    await click(button("Undo"));
    expect(sdk.kv.get("collecting.v1")).toEqual({ id: "n_1", at: 5 });
  });

  it("says so when the note has the passage, and writes nothing", async () => {
    inNote({ text: `Reading list\n\n> A ring buffer is a queue.\n\n> — Source: [Ring buffers](${URL_A}) · via Browser` });
    await mount();
    await click(add());
    expect(writes()).toEqual([]);
    expect(host.textContent).toContain("Already in “Reading list”");
    expect(button("Undo")).toBeUndefined();
  });

  it("another note is one press to the list, and a saved passage starts a collection while a whole page does not", async () => {
    inNote();
    await mount();
    await click(button("Another note…"));
    expect(radio("Add to", "Existing note")?.checked).toBe(true);
    expect(add()).toBeUndefined();
    await click(radio("Add to", "New note"));
    await click(radio("Save as", "Whole page"));
    await click(button("Save"));
    expect(sdk.kv.get("collecting.v1")).toBeUndefined();
    await click(button("Undo"));
    await click(radio("Save as", "Clip"));
    await click(button("Save"));
    expect(sdk.kv.get("collecting.v1")).toMatchObject({ id: "n_new" });
  });

  it("names no note before the first one, but a note you have is one press away, and the end says what comes next", async () => {
    await mount();
    expect(host.querySelector(".capture-gather")?.textContent).toBe("Add to a note you have…");
    await click(button("Add to a note you have…"));
    expect(radio("Add to", "Existing note")?.checked).toBe(true);
    expect(host.querySelector(".capture-gather")).toBeNull();
    await click(radio("Add to", "New note"));
    await click(button("Save"));
    expect(host.textContent).toContain("The next words you select can go here too, with one press.");
  });
});
