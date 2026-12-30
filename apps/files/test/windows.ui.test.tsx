// @vitest-environment happy-dom
// An edit keeps the file's CRLF line endings, on any computer. On Windows a name it refuses is answered in words before the
// disk is asked. The real App against a mocked api, as premended.save.ui.test.tsx.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { contentHash } from "../src/core";

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => ({ path: "", entries: [{ path: "README.md", name: "README.md", kind: "file", size: 9, mtime: 1, hidden: false, blocked: false }] })),
  recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  read: vi.fn(async (): Promise<{ path?: string; preview: Record<string, unknown>; revision?: string }> => ({ path: "README.md", preview: { kind: "markdown", content: "# Welcome", outline: ["Welcome"], size: 9 }, revision: contentHash("# Welcome") })),
  checkpoints: vi.fn(async (_path?: string) => ({ checkpoints: [] as unknown[] })), search: vi.fn(async () => ({ results: [] })),
  diff: vi.fn(), restore: vi.fn(), createCheckpoint: vi.fn(async () => ({})),
  write: vi.fn(),
  create: vi.fn(async (path: string) => ({ path, bytes: 0 })),
  rename: vi.fn(async (path: string, name: string) => ({ path: name, from: path })),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error).message) }));
const sdk = vi.hoisted(() => ({ toast: vi.fn(), context: { workspace: "ws-pm" } }));
vi.mock("@mini/sdk", () => ({ mini: { context: sdk.context, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {}, ui: { setTitle: () => {}, toast: sdk.toast }, intents: { send: vi.fn() } } }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;

let App: typeof import("../src/App").App;
vi.setConfig({ testTimeout: 30_000 }); // the first import of the whole app is slow on a busy computer
let root: HTMLDivElement;
const on = (platform: string) => Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
const CRLF = "one\r\ntwo\r\n";
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name) ?? null;
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name} button`); await act(async () => { b.click(); }); await flush(); };

async function editAndSave(text = "# Mine") {
  await press("Edit");
  const area = root.querySelector<HTMLTextAreaElement>("textarea"); if (!area) throw new Error("no textarea");
  await act(async () => { area.value = text; area.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Save file");
}

beforeEach(async () => {
  vi.resetModules();
  sdk.context.workspace = "ws-pm";
  ({ App } = await import("../src/App"));
  apiMocks.read.mockResolvedValue({ path: "README.md", preview: { kind: "text", content: CRLF, size: 10 }, revision: contentHash(CRLF) });
  apiMocks.create.mockClear(); apiMocks.write.mockReset(); apiMocks.checkpoints.mockReset().mockResolvedValue({ checkpoints: [] }); sdk.toast.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); on(""); });

it.each(["Win32", "MacIntel", "Linux x86_64"])("saves an edited CRLF file on %s with only the edited line changed", async (platform) => {
  on(platform);
  await editAndSave("ONE\ntwo\n");
  expect(apiMocks.write).toHaveBeenCalledWith("README.md", "ONE\r\ntwo\r\n", contentHash(CRLF));
});

it("asks nothing when what was typed in a CRLF file is taken back again, and saves a copy with the same ends", async () => {
  on("MacIntel");
  await press("Edit");
  const area = root.querySelector<HTMLTextAreaElement>("textarea")!;
  const type = (text: string) => act(async () => { area.value = text; area.dispatchEvent(new Event("input", { bubbles: true })); });
  await type("ONE\ntwo\n");
  apiMocks.write.mockRejectedValue(Object.assign(new Error("file: permission denied by the operating system"), { code: "forbidden" }));
  await press("Save file");
  await press("Save a copy");
  const input = root.ownerDocument.querySelector<HTMLInputElement>(".name-input")!;
  await act(async () => { input.value = "Copy.md"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /^(Create|Save)/.test(b.textContent ?? ""))!.click(); });
  expect(apiMocks.create).toHaveBeenCalledWith("Copy.md", "ONE\r\ntwo\r\n");
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Cancel")?.click(); });
  await type("one\ntwo\n");
  await press("Cancel");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(root.querySelector("textarea")).toBeNull();
});

it("answers a name Windows refuses in words, without asking the disk", async () => {
  on("Win32");
  await act(async () => { (root.querySelector<HTMLElement>('[aria-label="New file"]') ?? button("New file"))!.click(); });
  const input = root.ownerDocument.querySelector<HTMLInputElement>(".name-input")!;
  await act(async () => { input.value = "aux.txt"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent === "Create file")!.click(); });
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Windows keeps the name AUX for itself. Pick another name.");
  expect(apiMocks.create).not.toHaveBeenCalled();
});
