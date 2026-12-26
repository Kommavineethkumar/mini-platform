// @vitest-environment happy-dom
// Round two hundred and ninety-three: the Diff view's bar names the last checkpoint by the name its maker passed to Files
// (`files.checkpoint.create.v1`, which the Agent and other apps can call; Files records no maker), so a card or routing number
// in that name is shown masked, in the bar and in "on disk matches …". A name with none is as Files gave it, Files is asked
// the same two reads, and nothing is written.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ call: vi.fn(), write: vi.fn(), cap: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, cap: mocks.cap, call: mocks.call, context: { workspace: "ws-a" }, view: {}, ui: { setTitle: () => {}, toast: () => {} }, handle: () => () => {},
  on: () => () => {},
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const DISK = "# Ferry payment\nnew line\n";
const CHANGED = ["--- a/pay.md", "+++ b/pay.md", "@@ -1 +1,2 @@", " # Ferry payment", "+new line", ""].join("\n");
const SAME = ["--- a/pay.md", "+++ b/pay.md", ""].join("\n");

let root: HTMLDivElement;
let label = "Before write";
let diff = CHANGED;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const press = async (name: string) => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === name);
  expect(b, name).toBeTruthy();
  await act(async () => { b?.click(); });
  await flush();
};
const what = () => root.querySelector(".pane-bar .what")?.textContent ?? "";

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks();
  mocks.list.mockImplementation(async () => [{ name: "pay.md", kind: "file" }]);
  mocks.stat.mockImplementation(async () => ({ kind: "file", size: DISK.length, mtime: 1 }));
  mocks.read.mockImplementation(async () => DISK);
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "files.checkpoint.list.v1") return { checkpoints: [{ id: "cp_a", path: "pay.md", label, createdAt: 1 }] };
    if (action === "files.checkpoint.diff.v1") return { diff };
    return {};
  });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="pay.md"]')).toBeTruthy(), { timeout: 3000 });
  await act(async () => { root.querySelector<HTMLElement>('.trow[title="pay.md"]')?.click(); });
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy(), { timeout: 3000 });
});
afterEach(() => { act(() => render(null, root)); root.remove(); label = "Before write"; diff = CHANGED; });

it("masks a card number in the checkpoint's name in the bar, and asks Files the same", async () => {
  label = "From the page: card 4242 4242 4242 4242";
  await press("Changes"); await press("Last checkpoint");
  await vi.waitFor(() => expect(what()).toContain("→ file on disk"), { timeout: 3000 });
  expect(what().startsWith("From the page: card •••• 4242, ")).toBe(true);
  expect(what()).not.toContain("4242 4242");
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.call.mock.calls).toEqual([
    ["files.checkpoint.list.v1", { path: "pay.md", limit: 1 }],
    ["files.checkpoint.diff.v1", { id: "cp_a" }],
  ]);
});

it("masks a whole routing number as a name, and in \"on disk matches …\" when nothing changed", async () => {
  label = "021000021";
  diff = SAME;
  await press("Changes"); await press("Last checkpoint");
  const empty = () => root.querySelector(".pane-body")?.textContent ?? "";
  await vi.waitFor(() => expect(empty()).toContain("No changes since the checkpoint"), { timeout: 3000 });
  expect(empty()).toContain("on disk matches •••••• 021, ");
  expect(empty()).not.toContain("021000021");
  expect(mocks.write).not.toHaveBeenCalled();
});

it("shows a name with no card or routing number as Files gave it", async () => {
  label = "Before write, order 12345678, 2026-12-10";
  await press("Changes"); await press("Last checkpoint");
  await vi.waitFor(() => expect(what()).toContain("→ file on disk"), { timeout: 3000 });
  expect(what().startsWith("Before write, order 12345678, 2026-12-10, ")).toBe(true);
});
