// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { App } from "../src/App";
import { loadedEditorCore } from "../src/editorCoreLazy";
import { WORKSPACE } from "../src/paths";

/** The editor chunk as the app's dynamic import gets it: counted, and held back while a test says so. It loads once per file, as it does per launch. */
const chunk = vi.hoisted(() => ({ requests: 0, hold: undefined as Promise<void> | undefined }));
vi.mock("../src/editorCore", async (original) => { chunk.requests++; await chunk.hold; return original(); });
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  view: { params: {} }, context: { workspace: "ws-handoff" }, ui: { setTitle: vi.fn(), toast: vi.fn() },
  fs: { list: vi.fn(async () => []), stat: vi.fn(), write: vi.fn() },
  cap: vi.fn(async () => ({})), handle: () => () => {}, on: vi.fn(), intents: { send: vi.fn() }, call: vi.fn(),
} }));
const root = document.createElement("div");
document.body.append(root);
const listeners = new Map<string, (data: unknown) => void>();
afterEach(async () => { await act(() => render(null, root)); listeners.clear(); vi.clearAllMocks(); });

async function open(params: Record<string, unknown>) {
  mini.view.params = params;
  vi.mocked(mini.on).mockImplementation(((event: string, cb: (data: unknown) => void) => {
    listeners.set(event, cb);
    // SDK replays the launch intent to its first intent subscriber.
    if (event === "intent" && params.intent) queueMicrotask(() => cb(params));
    return () => { listeners.delete(event); };
  }) as typeof mini.on);
  await act(() => render(<App />, root));
}
const emit = (event: string, data: unknown) => act(() => listeners.get(event)?.(data));
const tabs = () => root.querySelectorAll('.tabs li');
/** A hand-off shows once the editor it needs has loaded: wait for its tab, by count. */
const shown = (count: number) => vi.waitFor(() => { expect(tabs()).toHaveLength(count); expect(root.querySelector(".cm-editor")).toBeTruthy(); });
const editor = () => EditorView.findFromDOM(root.querySelector(".cm-editor")!)!;
const click = async (label: string) => act(() => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
const assertDraft = (text: string, title: string) => {
  expect(editor().state.doc.toString()).toBe(text);
  expect(root.querySelector('.tabs li[data-on="true"]')?.textContent).toContain(title);
  expect(root.textContent).toContain("Unsaved");
  expect(mini.cap).not.toHaveBeenCalled();
  expect(mini.fs.write).not.toHaveBeenCalled();
};

// First in the file on purpose: the editor chunk has not been loaded yet, as on a launch.
it("drops a hand-off whose editor was still loading when the workspace changed, and shows the one sent after", async () => {
  let release!: () => void;
  chunk.hold = new Promise<void>((resolve) => { release = resolve; });
  expect(loadedEditorCore()).toBeUndefined();
  await open({ draft: { text: "left behind", title: "Old" } });
  await vi.waitFor(() => expect(chunk.requests).toBe(1));
  expect(tabs()).toHaveLength(0); // no tab before its text can show
  await emit("context", { workspace: "ws-next" });
  await emit("intent", { intent: "share.text", data: { text: "current", title: "New" } });
  expect(tabs()).toHaveLength(0);
  chunk.hold = undefined; release();
  await shown(1);
  assertDraft("current", "New");
  expect(root.textContent).not.toContain("Old");
  expect(chunk.requests).toBe(1); // both hand-offs waited on one load
});

it.each(["cold", "warm"])("receives share.text on %s delivery without writing a file", async (delivery) => {
  const intent = { intent: "share.text", data: { text: "selected text", title: "Selection" } };
  await open(delivery === "cold" ? intent : {});
  if (delivery === "warm") await emit("intent", intent);
  await shown(1);
  assertDraft("selected text", "Selection");
});

it.each(["cold", "warm", "warm-direct"])("receives a %s draft with title, source and language", async (delivery) => {
  const params = { draft: { text: "const x = 1;", title: "Example", sourceUrl: "https://example.org/source", language: "javascript" } };
  await open(delivery === "cold" ? params : {});
  if (delivery !== "cold") await emit("command", { name: "view.params", args: delivery === "warm" ? { params } : params });
  await shown(1);
  assertDraft("const x = 1;", "Example");
  expect(root.textContent).toContain("Source: https://example.org/source");
  expect(root.textContent).toContain("JavaScript");
});

it("keeps existing drafts when another selection arrives and saves edited text only on confirmation", async () => {
  await open({ draft: { text: "first", title: "First" } });
  await emit("intent", { intent: "share.text", data: { text: "second", title: "Second" } });
  await shown(2);
  await act(() => editor().dispatch({ changes: { from: 0, to: 6, insert: "edited selection" } }));
  await click("Save");
  expect(mini.cap).not.toHaveBeenCalled();
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  await act(() => { input.value = "snippets/example.txt"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Save draft");
  expect(mini.cap).toHaveBeenCalledWith("host.fs", "create", { path: `${WORKSPACE}/snippets/example.txt`, content: "edited selection", createDirs: true });
  expect(root.querySelector('.tabs li[data-on="true"]')?.textContent).toContain("example.txt");
  expect(editor().state.doc.toString()).toBe("edited selection");
  expect(root.querySelector('.status')?.textContent).toContain("Saved");
});

it("ignores malformed drafts", async () => {
  await open({ draft: { text: 123 } });
  await emit("intent", { intent: "share.text", data: {} });
  expect(tabs()).toHaveLength(0);
  expect(mini.cap).not.toHaveBeenCalled();
});


it("keeps the draft editable with no workspace folder and cancels Save without writing", async () => {
  vi.mocked(mini.fs.list).mockRejectedValueOnce({ code: "forbidden", message: "no folder is available for this app" });
  await open({ draft: { text: "keep me", title: "Selection" } });
  await shown(1);
  expect(root.querySelector(".ed-blocker")).toBeNull();
  await click("Save");
  await click("Cancel");
  assertDraft("keep me", "Selection");
});

it("takes the keyboard to the button that sets up a folder, and lets nothing under it take Tab", async () => {
  vi.mocked(mini.fs.list).mockRejectedValueOnce({ code: "forbidden", message: "no folder is available for this app" });
  await open({});
  await vi.waitFor(() => expect(document.activeElement?.closest(".ed-blocker")).toBeTruthy());
  expect(document.activeElement?.textContent).toBe("Set up a folder");
  const under = [...root.querySelectorAll("button")].filter((b) => !b.closest(".ed-blocker") && b.tabIndex >= 0);
  expect(under.length).toBeGreaterThan(0);
  expect(under.filter((b) => !b.closest("[inert]"))).toEqual([]);
});

it("retains the draft and reports a create conflict without overwriting the file", async () => {
  vi.mocked(mini.cap).mockRejectedValueOnce(new Error("File already exists"));
  await open({ draft: { text: "keep me", title: "Selection" } });
  await shown(1);
  await click("Save");
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  await act(() => { input.value = "existing.txt"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Save draft");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("File already exists");
  expect(editor().state.doc.toString()).toBe("keep me");
  expect(mini.fs.write).not.toHaveBeenCalled();
  expect(root.querySelector('.status')?.textContent).toContain("Unsaved");
});

it("does not ask Agent directly about an old workspace when its hand-off fails late", async () => {
  const refused = { ok: false, handler: null, status: "error" } as const;
  let finish = () => {};
  const held = new Promise<typeof refused>(resolve => { finish = () => resolve(refused); });
  vi.mocked(mini.intents.send).mockReset().mockReturnValueOnce(held).mockResolvedValueOnce(refused);
  let answer = () => {};
  vi.mocked(mini.call).mockReset().mockImplementation(() => new Promise(resolve => { answer = () => resolve({ text: "Fixture response for the current selection" }); }));
  const ask = async () => {
    await act(() => editor().dispatch({ selection: { anchor: 0, head: editor().state.doc.length } }));
    const openMenu = root.querySelector<HTMLButtonElement>('[aria-label="Ask the Agent about the selection"]');
    if (!openMenu) throw new Error("Missing Ask Agent control");
    await act(() => openMenu.click());
    const explain = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.startsWith("Explain"));
    if (!explain) throw new Error("Missing Explain action");
    await act(() => explain.click());
  };
  try {
    await open({ draft: { text: "const earlier = 1;", title: "Earlier" } });
    await shown(1);
    await ask();
    expect(mini.intents.send).toHaveBeenCalledOnce();
    await emit("context", { workspace: "ws-fresh" });
    await act(async () => { finish(); await held; });
    expect(mini.call).not.toHaveBeenCalled();
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    await emit("intent", { intent: "share.text", data: { text: "const current = 2;", title: "Current" } });
    await shown(1);
    await ask();
    await vi.waitFor(() => expect(mini.call).toHaveBeenCalledExactlyOnceWith("agent.ask.v1", {
      prompt: expect.stringContaining("const current = 2;"),
    }));
    // The wait and the end of it are said by one line.
    const line = document.querySelector('[role="dialog"] [role="status"]');
    expect(line?.textContent).toBe("Asking the Agent…");
    await act(async () => { answer(); await new Promise(done => setTimeout(done, 0)); });
    expect(line?.isConnected).toBe(true);
    expect(line?.textContent).toBe("The Agent has answered.");
  } finally { finish(); }
});
