// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { App } from "../src/App";

vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  view: { params: {} }, context: { workspace: "ws-handoff" }, ui: { setTitle: vi.fn(), toast: vi.fn() },
  fs: { list: vi.fn(async () => []), stat: vi.fn(), write: vi.fn() },
  cap: vi.fn(async () => ({})), handle: () => () => {}, on: vi.fn(),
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
const editor = () => EditorView.findFromDOM(root.querySelector(".cm-editor")!)!;
const click = async (label: string) => act(() => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
const assertDraft = (text: string, title: string) => {
  expect(editor().state.doc.toString()).toBe(text);
  expect(root.querySelector('.tabs [role="tab"][aria-selected="true"]')?.textContent).toContain(title);
  expect(root.textContent).toContain("Unsaved");
  expect(mini.cap).not.toHaveBeenCalled();
  expect(mini.fs.write).not.toHaveBeenCalled();
};

it.each(["cold", "warm"])("receives share.text on %s delivery without writing a file", async (delivery) => {
  const intent = { intent: "share.text", data: { text: "selected text", title: "Selection" } };
  await open(delivery === "cold" ? intent : {});
  if (delivery === "warm") await emit("intent", intent);
  assertDraft("selected text", "Selection");
  expect(root.querySelectorAll('.tabs [role="tab"]')).toHaveLength(1);
});

it.each(["cold", "warm", "warm-direct"])("receives a %s draft with title, source and language", async (delivery) => {
  const params = { draft: { text: "const x = 1;", title: "Example", sourceUrl: "https://example.org/source", language: "javascript" } };
  await open(delivery === "cold" ? params : {});
  if (delivery !== "cold") await emit("command", { name: "view.params", args: delivery === "warm" ? { params } : params });
  assertDraft("const x = 1;", "Example");
  expect(root.textContent).toContain("Source: https://example.org/source");
  expect(root.textContent).toContain("JavaScript");
});

it("keeps existing drafts when another selection arrives and saves edited text only on confirmation", async () => {
  await open({ draft: { text: "first", title: "First" } });
  await emit("intent", { intent: "share.text", data: { text: "second", title: "Second" } });
  expect(root.querySelectorAll('.tabs [role="tab"]')).toHaveLength(2);
  await act(() => editor().dispatch({ changes: { from: 0, to: 6, insert: "edited selection" } }));
  await click("Save");
  expect(mini.cap).not.toHaveBeenCalled();
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  await act(() => { input.value = "snippets/example.txt"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Save draft");
  expect(mini.cap).toHaveBeenCalledWith("host.fs", "create", { path: "${workspace}/snippets/example.txt", content: "edited selection", createDirs: true });
  expect(root.querySelector('.tabs [role="tab"][aria-selected="true"]')?.textContent).toContain("example.txt");
  expect(editor().state.doc.toString()).toBe("edited selection");
  expect(root.querySelector('[role="status"]')?.textContent).toContain("Saved");
});

it("ignores malformed drafts", async () => {
  await open({ draft: { text: 123 } });
  await emit("intent", { intent: "share.text", data: {} });
  expect(root.querySelectorAll('.tabs [role="tab"]')).toHaveLength(0);
  expect(mini.cap).not.toHaveBeenCalled();
});


it("keeps the draft editable with no workspace folder and cancels Save without writing", async () => {
  vi.mocked(mini.fs.list).mockRejectedValueOnce({ code: "forbidden", message: "no folder is available for this app" });
  await open({ draft: { text: "keep me", title: "Selection" } });
  expect(root.querySelector(".ed-blocker")).toBeNull();
  await click("Save");
  await click("Cancel");
  assertDraft("keep me", "Selection");
});

it("retains the draft and reports a create conflict without overwriting the file", async () => {
  vi.mocked(mini.cap).mockRejectedValueOnce(new Error("File already exists"));
  await open({ draft: { text: "keep me", title: "Selection" } });
  await click("Save");
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  await act(() => { input.value = "existing.txt"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Save draft");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("File already exists");
  expect(editor().state.doc.toString()).toBe("keep me");
  expect(mini.fs.write).not.toHaveBeenCalled();
  expect(root.querySelector('[role="status"]')?.textContent).toContain("Unsaved");
});
