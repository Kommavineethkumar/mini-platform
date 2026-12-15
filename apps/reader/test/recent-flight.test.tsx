// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { hostPath } from "../src/policy";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };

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
const recentSection = () => root.querySelector('section[aria-label="Continue reading"]');
const recentStatus = () => recentSection()?.querySelector('[role="status"]')?.textContent;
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

it("keeps the current workspace’s recent-PDF check visible until its own result arrives", async () => {
  let completeA!: (r: ReturnType<typeof record>) => void;
  let completeB!: (r: ReturnType<typeof record>) => void;
  const heldA = new Promise<ReturnType<typeof record>>(resolve => { completeA = resolve; });
  const heldB = new Promise<ReturnType<typeof record>>(resolve => { completeB = resolve; });
  const a = record("Workspace A PDF"), b = record("Workspace B PDF");
  fx.library.mockImplementation((workspace: string) => workspace === "fixture/a" ? heldA : heldB);
  try {
    await act(() => render(<App />, root));
    expect(fx.library).toHaveBeenCalledExactlyOnceWith("fixture/a");
    expect(recentStatus()).toBe("Checking recent PDFs…");

    await act(nextWorkspace);
    await act(async () => { completeA(a); await heldA; });
    expect(recentStatus()).toBe("Checking recent PDFs…");
    expect(root.textContent).not.toContain("Workspace A PDF");
    expect(root.querySelector(".recent")).toBeNull();
    await act(async () => { completeB(b); await heldB; });
    expect(recentStatus()).toBeUndefined();
    expect(root.textContent).toContain("Workspace B PDF");
    expect(fx.library.mock.calls).toEqual([["fixture/a"], ["fixture/b"]]);
    expect(fx.stat).not.toHaveBeenCalled();
  } finally {
    await act(async () => { completeA(a); completeB(b); await Promise.all([heldA, heldB]); });
  }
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

it.each(["ready", "unavailable"] as const)("shows one pending Reader recent retry until it is %s", async outcome => {
  let finish!: (r: ReturnType<typeof record>) => void;
  let fail!: (reason: Error) => void;
  const held = new Promise<ReturnType<typeof record>>((resolve, reject) => { finish = resolve; fail = reject; });
  const result = record("Recovered PDF");
  fx.library.mockRejectedValueOnce(new Error("Library briefly unavailable")).mockReturnValueOnce(held);
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Could not load recent PDFs."));
    const retry = recentSection()?.querySelector("button");
    if (!retry) throw new Error("Missing recent list retry");
    await act(() => { retry.click(); retry.click(); });
    expect(fx.library.mock.calls).toEqual([["fixture/a"], ["fixture/a"]]);
    expect(recentStatus()).toBe("Checking recent PDFs…");
    expect(recentSection()?.querySelector("button")).toBeNull();
    expect(root.querySelector('[role="alert"]')).toBeNull();

    await act(async () => {
      if (outcome === "ready") finish(result);
      else fail(new Error("Retry unavailable"));
      await held.catch(() => {});
    });
    expect(recentStatus()).toBeUndefined();
    if (outcome === "ready") {
      expect(recentSection()?.textContent).toContain("Recovered PDF");
      expect(root.querySelector('[role="alert"]')).toBeNull();
    } else {
      expect(recentSection()?.querySelector('[role="alert"]')?.textContent).toBe("Could not load recent PDFs.");
      expect(recentSection()?.querySelector("button")?.textContent).toBe("Retry recent PDFs");
    }
    expect(fx.library.mock.calls).toEqual([["fixture/a"], ["fixture/a"]]);
    expect(fx.stat).not.toHaveBeenCalled();
  } finally {
    await act(async () => { finish(result); await held.catch(() => {}); });
  }
});

it.each(["retry", "elsewhere"] as const)("keeps keyboard focus usable while retrying Reader recent PDFs (%s)", async initialFocus => {
  let complete!: (value: ReturnType<typeof record>) => void;
  const held = new Promise<ReturnType<typeof record>>(resolve => { complete = resolve; });
  const recovered = record("Recovered PDF");
  fx.library.mockRejectedValueOnce(new Error("Library briefly unavailable")).mockReturnValueOnce(held);
  try {
    await act(() => render(<App />, root));
    const retry = await vi.waitFor(() => {
      const button = recentSection()?.querySelector<HTMLButtonElement>("button");
      if (!button) throw new Error("Missing recent list retry");
      return button;
    });
    const path = must(root.querySelector<HTMLInputElement>('[aria-label="Workspace PDF path"]'));
    const open = must(root.querySelector<HTMLButtonElement>(".open-primary"));
    await act(() => {
      path.value = "typed-before-retry.pdf";
      path.dispatchEvent(new Event("input", { bubbles: true }));
      (initialFocus === "retry" ? retry : open).focus();
      retry.click();
    });
    expect(recentStatus()).toBe("Checking recent PDFs…");
    expect(root.contains(retry)).toBe(false);
    // From the retry button focus goes to Open a PDF…, which is always on screen (the path field may be folded away).
    expect(document.activeElement).toBe(open);
    expect(path.value).toBe("typed-before-retry.pdf");
    await act(() => open.focus());
    await act(async () => { complete(recovered); await held; });
    expect(document.activeElement).toBe(open);
    expect(recentSection()?.textContent ?? "").toContain("Recovered PDF");
    expect(fx.library.mock.calls).toEqual([["fixture/a"], ["fixture/a"]]);
    expect(fx.stat).not.toHaveBeenCalled();
  } finally {
    await act(async () => { complete(recovered); await held; });
  }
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
    expect(recentSection()).toBeNull();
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
