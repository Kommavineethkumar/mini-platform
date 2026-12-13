// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { hostPath } from "../src/policy";

const fx = vi.hoisted(() => ({
  context: { account: "fixture-account", workspace: "fixture/a" },
  listeners: new Set<() => void>(),
  library: vi.fn(),
  stat: vi.fn(async () => { throw new Error("This fixture never reads a PDF"); }),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: fx.context, theme: "light", view: { params: {}, slot: "full-page" },
    on: (name: string, cb: () => void) => {
      if (name === "context") fx.listeners.add(cb);
      return () => { fx.listeners.delete(cb); };
    },
    handle: () => () => {}, ui: { setTitle: () => {} }, intents: { initial: () => null },
    fs: { stat: fx.stat },
    typed: () => ({ call: (name: string, _input: unknown, options?: { context?: { workspace?: string } }) =>
      name === "reader.library.list.v1" ? fx.library(options?.context?.workspace ?? fx.context.workspace) : Promise.resolve({}) }),
  },
}));

const root = document.createElement("div");
const record = (title: string) => ({ documents: [{ title, path: "same.pdf", page: 1, pages: 2, progress: 0.5, updatedAt: 1 }] });
const nextWorkspace = () => {
  fx.context.workspace = "fixture/b";
  for (const cb of fx.listeners) cb();
};
beforeEach(() => {
  document.body.append(root);
  fx.context.workspace = "fixture/a";
  fx.library.mockReset();
  fx.stat.mockClear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

it("loads the new workspace Library and ignores a late list from the old workspace", async () => {
  let complete: (r: ReturnType<typeof record>) => void = () => { throw new Error("missing initial Library list"); };
  const held = new Promise<ReturnType<typeof record>>(resolve => { complete = resolve; });
  fx.library.mockImplementation((workspace: string) => workspace === "fixture/a" ? held : Promise.resolve(record("Workspace B PDF")));
  await act(() => render(<App />, root));
  expect(fx.library).toHaveBeenCalledExactlyOnceWith("fixture/a");
  await act(nextWorkspace);
  await act(async () => { complete(record("Workspace A PDF")); await held; });
  expect(root.textContent).not.toContain("Workspace A PDF");
  expect(root.textContent).toContain("Workspace B PDF");
  expect(fx.library.mock.calls).toEqual([["fixture/a"], ["fixture/b"]]);
});

it("blocks opening an old Recent row before the new workspace repaint", async () => {
  fx.library.mockImplementation(async (workspace: string) => record(workspace === "fixture/a" ? "Workspace A PDF" : "Workspace B PDF"));
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.textContent).toContain("Workspace A PDF"));
  const old = [...root.querySelectorAll("button")].find(b => b.textContent?.includes("Workspace A PDF"));
  if (!old) throw new Error("missing original Recent row");
  await act(() => { nextWorkspace(); old.click(); });
  expect(fx.stat).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(root.textContent).toContain("Workspace B PDF"));
});

it("offers one retry when the Reader recent list fails, without treating failure as empty", async () => {
  fx.library.mockRejectedValueOnce(new Error("Library briefly unavailable"))
    .mockResolvedValueOnce(record("Recovered PDF"));
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Could not load recent PDFs."));
  const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry recent PDFs");
  if (!retry) throw new Error("Missing recent list retry");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Recovered PDF"));
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(fx.library.mock.calls).toEqual([["fixture/a"], ["fixture/a"]]);
  expect(fx.stat).not.toHaveBeenCalled();
});

it.each([{}, {documents:[{...record("Unreadable PDF").documents[0], page:"missing"}]}])(
  "offers read-only recovery for an incomplete recent PDF reply: %j", async malformed => {
    fx.library.mockResolvedValueOnce(malformed).mockResolvedValueOnce({documents:[]});
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Could not load recent PDFs."));
    expect(root.querySelector(".recent")).toBeNull();
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry recent PDFs");
    expect(retry).toBeDefined();
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).toBeNull());
    expect(fx.library.mock.calls).toEqual([["fixture/a"],["fixture/a"]]);
    expect(fx.stat).not.toHaveBeenCalled();
  },
);

it("can open a typed workspace PDF while recent PDFs are still loading", async () => {
  fx.library.mockReturnValue(new Promise(() => {}));
  await act(() => render(<App />, root));
  const input = root.querySelector<HTMLInputElement>('[aria-label="Workspace PDF path"]');
  if (!input?.form) throw new Error("Missing workspace PDF form");
  const form = input.form;
  await act(() => {
    input.value = "typed.pdf";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(fx.stat).toHaveBeenCalledExactlyOnceWith(hostPath("typed.pdf"));
  expect(fx.library).toHaveBeenCalledExactlyOnceWith("fixture/a");
});
