// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { hostPath } from "../src/policy";

const fx = vi.hoisted(() => ({
  context: { account: "fixture-account", workspace: "local:one" },
  listeners: new Set<() => void>(),
  params: { path: "retry.pdf", page: 2 },
  stat: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: fx.context, theme: "light", view: { params: fx.params, slot: "full-page" },
    on: (name: string, callback: () => void) => {
      if (name === "context") fx.listeners.add(callback);
      return () => { fx.listeners.delete(callback); };
    },
    handle: () => () => {}, ui: { setTitle: () => {} }, intents: { initial: () => null },
    fs: { stat: fx.stat, read: fx.read },
    typed: () => ({ call: async () => ({ documents: [] }) }),
  },
}));
vi.mock("../src/pdf", async importOriginal => ({
  ...await importOriginal<typeof import("../src/pdf")>(),
  openPdf: async () => ({
    numPages: 3, getPageLabels: async () => null, getOutline: async () => null,
    getMetadata: async () => ({ info: {} }), destroy: async () => {},
    getPage: async () => ({ getTextContent: async () => ({ items: [] }), getViewport: () => ({ width: 100, height: 150 }), cleanup: () => {} }),
  }),
}));
vi.mock("../src/view/PageScroller", () => ({ PageScroller: ({ view }: { view: { page: number } }) => <p>Showing page {view.page}</p> }));

const root = document.createElement("div");
const openError = new Error("Workspace storage temporarily unavailable");
const retry = () => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry opening PDF");
beforeEach(() => {
  document.body.append(root);
  fx.context.workspace = "local:one";
  fx.params.path = "retry.pdf";
  fx.stat.mockReset().mockResolvedValue({ size: 1, mtime: 1 }).mockRejectedValueOnce(openError);
  fx.read.mockReset().mockResolvedValue("AQ==");
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

it("retries a failed workspace PDF open at its original requested page", async () => {
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.textContent).toContain(openError.message));
  const button = retry();
  if (!button) throw new Error("missing Retry opening PDF");
  await act(() => { button.click(); button.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Showing page 2"));
  expect(fx.stat.mock.calls).toEqual([[hostPath("retry.pdf")], [hostPath("retry.pdf")]]);
  expect(fx.read).toHaveBeenCalledExactlyOnceWith(hostPath("retry.pdf"), { encoding: "base64" });
  expect(root.textContent).not.toContain(openError.message);
});

it("does not retry opening the old path after switching workspaces", async () => {
  fx.params.path = "previous.pdf";
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.textContent).toContain(openError.message));
  const old = retry();
  if (!old) throw new Error("missing Retry opening PDF");
  await act(() => {
    fx.context.workspace = "local:two";
    for (const listener of fx.listeners) listener();
    old.click();
  });
  expect(fx.stat).toHaveBeenCalledOnce();
  expect(fx.read).not.toHaveBeenCalled();
  expect(retry()).toBeUndefined();
});
