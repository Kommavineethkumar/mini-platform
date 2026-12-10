import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { ExtensionContribution } from "@mini/types";
import type { Block } from "../core/reader";

let publish: (items: ExtensionContribution[]) => void;
const stop = vi.fn();
const copy = vi.fn(async (_text: string) => true);
const call = vi.fn();
const watch = vi.fn((_point: string, listener: typeof publish) => { publish = listener; return stop; });
const client = { isReady: true, extensions: { call, watch } as { call: typeof call; watch: typeof watch } | undefined };
vi.mock("../mini", () => ({ mini: client }));
vi.mock("../state", () => ({ settings: { value: {} } }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../clipboard", () => ({ copyText: copy }));

const { ReaderActions } = await import("./ReaderActions");
const blocks: Block[] = [{ t: "p", text: "River and sky" }, { t: "p", text: "Field and hill" }];
const item: ExtensionContribution = {
  id: "com.example.reader-quote/quote", pluginId: "com.example.reader-quote",
  point: "browser.reader.actions", title: "Format as Markdown quote", slot: "context-menu", calls: ["call"],
};
let root: HTMLElement;
const action = () => root.querySelector<HTMLButtonElement>(".reader-command button");
const result = () => root.querySelector<HTMLTextAreaElement>("[aria-label='Add-on result']");
const mount = () => act(() => render(<>
  <div class="reader"><h1>Private heading</h1><p data-b="0">River and sky</p>
    <aside>Personal margin note</aside><p data-b="1">Field and hill</p></div>
  <ReaderActions blocks={blocks} />
</>, root));

function select(start = "[data-b='0']", end = "[data-b='1']") {
  const r = document.createRange();
  const from = root.querySelector(start)?.firstChild;
  const to = root.querySelector(end)?.firstChild;
  const selection = document.getSelection();
  if (!from || !to || !selection) throw new Error("Missing Reader selection fixture");
  r.setStart(from, 6);
  r.setEnd(to, 5);
  selection.removeAllRanges();
  selection.addRange(r);
  document.dispatchEvent(new Event("selectionchange"));
}

beforeEach(() => {
  vi.clearAllMocks();
  client.extensions = { watch, call };
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { render(null, root); root.remove(); document.getSelection()?.removeAllRanges(); });

it("handles installation while Reader is open and sends just the chosen blocks after a click", async () => {
  await mount();
  expect(watch).toHaveBeenCalledWith(item.point, expect.any(Function));
  await act(() => select());
  expect(action()).toBeNull();
  await act(() => publish([item]));
  expect(action()?.textContent).toBe(item.title);
  expect(call).not.toHaveBeenCalled();
  call.mockResolvedValueOnce({ text: "> and sky\n>\n> Field" });
  await act(async () => { action()?.click(); });
  expect(call).toHaveBeenCalledExactlyOnceWith(item.point, item.id, "call", { text: "and sky\n\nField" });
  expect(result()?.value).toBe("> and sky\n>\n> Field");
  expect(copy).not.toHaveBeenCalled();
  await act(() => { result()?.dispatchEvent(new Event("selectionchange", { bubbles: true })); });
  await act(async () => { [...root.querySelectorAll("button")].find(b => b.textContent === "Copy")?.click(); });
  expect(copy).toHaveBeenCalledExactlyOnceWith("> and sky\n>\n> Field");
  await act(() => publish([]));
  expect(result()).toBeNull();
  expect(action()).toBeNull();
  await act(() => render(null, root));
  expect(stop).toHaveBeenCalledOnce();
});

it("drops results that arrive after an add-on is disabled", async () => {
  await mount();
  await act(() => publish([item]));
  await act(() => select());
  let finish!: (out: { text: string }) => void;
  call.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await act(() => action()?.click());
  expect(root.textContent).toContain("Waiting");
  await act(() => publish([]));
  await act(async () => { finish({ text: "obsolete" }); });
  expect(result()).toBeNull();
  expect(root.textContent).not.toContain("obsolete");
});

it("ignores non-article selections, refuses malformed output and dismisses errors by keyboard", async () => {
  await mount();
  await act(() => publish([item]));
  await act(() => select("h1"));
  expect(action()).toBeNull();
  await act(() => select());
  call.mockResolvedValueOnce({ text: { html: "unexpected" } });
  await act(async () => { action()?.click(); });
  expect(root.querySelector("[role=alert]")?.textContent).toContain("no usable text");
  await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect(root.querySelector("[role=alert]")).toBeNull();
});

it("replaces a failed call with a local error and allows a fresh selection", async () => {
  await mount();
  await act(() => publish([item]));
  await act(() => select());
  call.mockRejectedValueOnce(new Error("Missing worker"));
  await act(async () => { action()?.click(); });
  expect(root.querySelector("[role=alert]")?.textContent).toContain("could not finish");
  expect(copy).not.toHaveBeenCalled();
  await act(() => select());
  expect(root.querySelector("[role=alert]")).toBeNull();
  expect(action()?.textContent).toBe(item.title);
});

it("leaves Reader alone when a previous SDK has no extension service", async () => {
  client.extensions = undefined;
  await mount();
  await act(() => select());
  expect(action()).toBeNull();
  expect(watch).not.toHaveBeenCalled();
});
