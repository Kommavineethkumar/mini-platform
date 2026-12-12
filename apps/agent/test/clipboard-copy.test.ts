// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { copyText } from "../src/ui/copy";

const must = <T>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

it.each(["success", "refused", "throw", "focus moved"] as const)("cleans up the clipboard fallback after %s", async outcome => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const exec = Object.getOwnPropertyDescriptor(document, "execCommand");
  const composer = document.createElement("input");
  const other = document.createElement("button");
  document.body.append(composer, other);
  composer.focus();
  const write = vi.fn(async () => { throw new Error("fixture Clipboard API denied"); });
  const fallback = vi.fn(() => {
    const field = document.querySelector("textarea");
    expect(field?.value).toBe("fixture output");
    field?.focus();
    if (outcome === "throw") throw new Error("fixture copy refused");
    if (outcome === "focus moved") other.focus();
    return outcome !== "refused";
  });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  try {
    expect(await copyText("fixture output")).toBe(outcome === "success" || outcome === "focus moved");
    expect(write).toHaveBeenCalledExactlyOnceWith("fixture output");
    expect(fallback).toHaveBeenCalledExactlyOnceWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(outcome === "focus moved" ? other : composer);
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    if (exec) Object.defineProperty(document, "execCommand", exec);
    else Reflect.deleteProperty(document, "execCommand");
    document.querySelector("textarea")?.remove();
    composer.remove();
    other.remove();
  }
});

it("does not copy from Agent full output after its sheet is closed", async () => {
  const { h, render } = await import("preact");
  const { act } = await import("preact/test-utils");
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const pane = document.createElement("div");
  document.body.append(pane);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const exec = Object.getOwnPropertyDescriptor(document, "execCommand");
  let deny!: (error: Error) => void;
  const held = new Promise<void>((_, reject) => { deny = reject; });
  const write = vi.fn(async (_text: string) => {}).mockReturnValueOnce(held);
  const fallback = vi.fn(() => true);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
  Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
  const onClose = vi.fn();
  const store = { get: async <T,>() => "fixture output" as T, set: vi.fn(async () => {}) };
  const show = (ref: string) => act(() => render(h(OutputViewer, { store, outputRef: ref, title: "Fixture", onClose }), pane));
  const copy = () => pane.querySelector<HTMLButtonElement>('button[aria-label="Copy output"]');
  const copyButton = () => must(copy(), "the Copy output button");
  try {
    await show("out:fixture:old");
    await vi.waitFor(() => expect(copy()?.disabled).toBe(false), { timeout: 5_000 });
    await act(() => { copyButton().click(); });
    expect(write).toHaveBeenCalledExactlyOnceWith("fixture output");
    await act(async () => {
      must(Array.from(pane.querySelectorAll("button")).find(b => b.textContent === "Close"), "the Close button").click();
      copyButton().click();
      deny(new Error("fixture clipboard denied"));
      await held.catch(() => {});
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledTimes(1);
    await show("out:fixture:new");
    await vi.waitFor(() => expect(copy()?.disabled).toBe(false), { timeout: 5_000 });
    await act(() => { copyButton().click(); });
    expect(write).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(pane.querySelector('button[aria-label="Copied"]')).not.toBeNull(), { timeout: 5_000 });
  } finally {
    await act(() => render(null, pane));
    pane.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
    if (exec) Object.defineProperty(document, "execCommand", exec); else Reflect.deleteProperty(document, "execCommand");
  }
}, 30_000);

it("does not reuse another Agent output store with the same step reference", async () => {
  const { h, render } = await import("preact");
  const { act } = await import("preact/test-utils");
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const pane = document.body.appendChild(document.createElement("div"));
  const ref = "out:fixture:shared-ref";
  const old = { get: async <T,>() => "Output from the previous store." as T, set: vi.fn(async () => {}) };
  let finish!: (text: string) => void;
  const held = new Promise<string>(resolve => { finish = resolve; });
  const fresh = { get: <T,>() => held as Promise<T>, set: vi.fn(async () => {}) };
  const show = (store: typeof old) => act(() => render(h(OutputViewer, { store, outputRef: ref, title: "Fixed reference", onClose() {} }), pane));
  const visible = () => pane.querySelector(".out-text")?.textContent;
  try {
    await show(old);
    await vi.waitFor(() => expect(visible()).toBe("Output from the previous store."));
    await show(fresh);
    expect(pane.textContent).not.toContain("Output from the previous store.");
    expect(pane.querySelector<HTMLButtonElement>('button[aria-label="Copy output"]')?.disabled).toBe(true);
    await act(async () => { finish("Output from the current store."); await held; });
    await vi.waitFor(() => expect(visible()).toBe("Output from the current store."));
    expect(old.set).not.toHaveBeenCalled();
    expect(fresh.set).not.toHaveBeenCalled();
  } finally {
    finish("Output from the current store.");
    await act(() => render(null, pane));
    pane.remove();
  }
});

it("highlights the exact words in output search after a character expands in lowercase", async () => {
  const { h, render } = await import("preact");
  const { act } = await import("preact/test-utils");
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const pane = document.body.appendChild(document.createElement("div"));
  const output = "İ: Ready and READY";
  const store = { get: async <T,>() => output as T, set: vi.fn(async () => {}) };
  try {
    await act(() => render(h(OutputViewer, { store, outputRef: "out:unicode:step", title: "Unicode output", onClose() {} }), pane));
    await vi.waitFor(() => expect(pane.querySelector(".out-text")?.textContent).toBe(output));
    const field = must(pane.querySelector<HTMLInputElement>('input[type="search"]'));
    await act(() => {
      field.value = "ready";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(pane.querySelector(".out-match .t")?.textContent).toBe(output));
    expect([...pane.querySelectorAll(".out-match mark")].map(mark => mark.textContent)).toEqual(["Ready", "READY"]);
  } finally {
    await act(() => render(null, pane));
    pane.remove();
  }
});

it("searches for the exact typed text rather than regex or individual words", async () => {
  const { h, render } = await import("preact");
  const { act } = await import("preact/test-utils");
  const { OutputViewer } = await import("../src/ui/run/OutputViewer");
  const pane = document.body.appendChild(document.createElement("div"));
  const output = "Code aXb entered\nCode A.B entered\nThe quick fox moved";
  const store = { get: async <T,>() => output as T, set: vi.fn(async () => {}) };
  try {
    await act(() => render(h(OutputViewer, { store, outputRef: "out:literal:step", title: "Literal output", onClose() {} }), pane));
    await vi.waitFor(() => expect(pane.querySelector(".out-text")?.textContent).toBe(output));
    const field = must(pane.querySelector<HTMLInputElement>('input[type="search"]'));
    const search = (query: string) => act(() => {
      field.value = query;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await search("a.b");
    await vi.waitFor(() => expect(pane.querySelector(".out-match")).not.toBeNull());
    expect(Array.from(pane.querySelectorAll(".out-match .t"), line => line.textContent)).toEqual(["Code A.B entered"]);
    expect(pane.querySelector(".out-match mark")?.textContent).toBe("A.B");
    await search("quick runner");
    await vi.waitFor(() => expect(pane.textContent).toContain("No matches"));
  } finally {
    await act(() => render(null, pane));
    pane.remove();
  }
});
