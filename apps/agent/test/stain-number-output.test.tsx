// @vitest-environment happy-dom
// Round two hundred and thirty-three: the full output viewer ("View full output") shows a step's whole output with each card
// or routing number masked when it opens from a step row where masking is on (the Inspector and the run inspector), in its
// body, its matching lines and what Copy copies, also where a page or a search window cuts a number in two. Opened from a
// row drawn on its own it shows the output as stored, as that row does (the thread masks since round two hundred and
// thirty-six: test/stain-number-thread.test.tsx). The stored output is never changed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { NumbersMasked, piecesMasked } from "../src/ui/numbersShown";
import { StepRow } from "../src/ui/parts";
import { OUTPUT_PAGE_CHARS, OutputViewer } from "../src/ui/run/OutputViewer";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** Every digit run a card or routing number below is written with, none of which may be shown. */
const FULL = ["4242 4242", "4242424242424242", "4242-4242", "5555 5555", "021000021", "4111111111111111", "4242 42", "4111 1111", "4111 11"];

function everything(el: ParentNode): string {
  const parts = [(el as HTMLElement).textContent ?? ""];
  for (const n of el.querySelectorAll<HTMLElement>("*")) {
    for (const a of ["title", "aria-label", "placeholder"]) {
      const v = n.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  return parts.join("\n");
}
const noneShown = (el: ParentNode, what: string) => {
  const all = everything(el);
  for (const full of FULL) expect(all, `${what}: ${full}`).not.toContain(full);
};

let root: HTMLElement;
let copied: string[] = [];
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  copied = [];
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const s of document.querySelectorAll("[role=dialog]")) s.remove();
  vi.restoreAllMocks();
});
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(input: HTMLInputElement, value: string) {
  await act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const sheetOf = () => must(document.querySelector<HTMLElement>(".out-viewer")?.closest<HTMLElement>("[role=dialog]") ?? document.querySelector<HTMLElement>(".out-viewer"), "viewer");
const copyButton = () => must(document.querySelector<HTMLButtonElement>('button[aria-label="Copy output"], button[aria-label="Copy what is loaded"]'), "copy");

const OUTPUT = "paid card 4242 4242 4242 4242\nrouting 021000021 for payroll\n4111111111111111\norder 1234, version 1.2.3";
const MASKED = "paid card •••• •••• •••• 4242\nrouting ••••••021 for payroll\n••••••••••••1111\norder 1234, version 1.2.3";

describe("piecesMasked", () => {
  it("masks line by line, keeping each line's length, as linesMasked does", () => {
    expect(piecesMasked(OUTPUT)).toBe(MASKED);
    expect(piecesMasked(OUTPUT).split("\n").map((l) => l.length)).toEqual(OUTPUT.split("\n").map((l) => l.length));
    expect(piecesMasked(undefined)).toBe("");
  });

  it("hides the digits of a number a cut leaves in two, at the end and at the start", () => {
    expect(piecesMasked("ok\ncard 4242 4242 42", { end: true })).toBe("ok\ncard •••• •••• ••");
    expect(piecesMasked("42 4242 4242 done\nok", { start: true })).toBe("•• •••• •••• done\nok");
    expect(piecesMasked("１２３４ ５６", { end: true })).toBe("•••• ••");
    // Only the run touching the cut: words before it, and a whole number further in, are as linesMasked shows them.
    expect(piecesMasked("card 4242 4242 4242 4242 then 12", { end: true })).toBe("card •••• •••• •••• 4242 then ••");
    expect(piecesMasked("version 1.2.3 ends here", { start: true, end: true })).toBe("version 1.2.3 ends here");
    // Without a cut nothing more is hidden.
    expect(piecesMasked("card 4242 4242 42")).toBe("card 4242 4242 42");
  });
});

describe("the full output viewer", () => {
  const store = (text: string) => ({ get: async <T,>() => text as T, set: vi.fn(async () => {}) });

  it("masked, shows the output and copies it masked; the stored output is unchanged", async () => {
    const kv = store(OUTPUT);
    await act(() => render(<OutputViewer store={kv} outputRef="out:r1:s1" title="Pay card •••• 4242" masked onClose={() => {}} />, root));
    await vi.waitFor(() => expect(document.querySelector(".out-text")?.textContent).toBe(MASKED));
    // The output scrolls in its own box, so the keyboard can reach it.
    expect(must(document.querySelector<HTMLElement>('.out-body[role="region"][aria-label="The output"]'), "output").tabIndex).toBe(0);
    noneShown(document.body, "viewer");
    await act(() => copyButton().click());
    expect(copied).toEqual([MASKED]);
    expect(kv.set).not.toHaveBeenCalled();
  });

  it("not masked, shows and copies the output as stored, as before", async () => {
    await act(() => render(<OutputViewer store={store(OUTPUT)} outputRef="out:r1:s2" title="Pay" onClose={() => {}} />, root));
    await vi.waitFor(() => expect(document.querySelector(".out-text")?.textContent).toBe(OUTPUT));
    await act(() => copyButton().click());
    expect(copied).toEqual([OUTPUT]);
  });

  it("masks a card number a page cuts in two, and the whole number once the next page is read", async () => {
    const pad = "x".repeat(OUTPUT_PAGE_CHARS - "card 4242 4242 42".length);
    const text = `${pad}card 4242 4242 4242 4242 end\nnext line`;
    await act(() => render(<OutputViewer store={store(text)} outputRef="out:r1:s3" title="Long" masked onClose={() => {}} />, root));
    await vi.waitFor(() => expect(document.querySelector(".out-text")?.textContent?.length).toBe(OUTPUT_PAGE_CHARS));
    const first = must(document.querySelector(".out-text")?.textContent, "first page");
    expect(first.endsWith("card •••• •••• ••")).toBe(true);
    noneShown(document.body, "first page");
    await act(() => copyButton().click());
    expect(copied[0]?.endsWith("card •••• •••• ••")).toBe(true);
    const more = must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Load more")), "load more");
    await act(() => more.click());
    await vi.waitFor(() => expect(document.querySelector(".out-text")?.textContent).toBe(`${pad}card •••• •••• •••• 4242 end\nnext line`));
  });

  it("announces an unfinished output search and its retry until the saved read resolves", async () => {
    const output = "first line\nneedle in the saved output";
    let fail!: (why: Error) => void;
    let finish!: (text: string) => void;
    const first = new Promise<string>((_, reject) => { fail = reject; });
    const retryRead = new Promise<string>(resolve => { finish = resolve; });
    const read = vi.fn().mockResolvedValueOnce(output).mockReturnValueOnce(first).mockReturnValueOnce(retryRead);
    const kv = { get: async <T,>() => await read() as T, set: vi.fn(async () => {}) };
    await act(() => render(<OutputViewer store={kv} outputRef="out:r1:status" title="Status" onClose={() => {}} />, root));
    await vi.waitFor(() => expect(sheetOf().querySelector(".out-text")?.textContent).toBe(output));
    const search = must(sheetOf().querySelector<HTMLInputElement>('input[type="search"]'));
    const status = () => sheetOf().querySelector('.out-search [role="status"]')?.textContent;
    try {
      await type(search, "needle");
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
      expect(status()).toBe("Searching saved output…");
      await act(() => { fail(new Error("fixture read unavailable")); });
      await vi.waitFor(() => expect(sheetOf().textContent).toContain("Search failed."));
      expect(status()).toBe("");

      const retry = must(sheetOf().querySelector<HTMLButtonElement>('button[aria-label="Retry search"]'));
      await act(() => { retry.focus(); retry.click(); });
      expect(document.activeElement).toBe(search);
      expect(search.value).toBe("needle");
      expect(status()).toBe("Searching saved output…");
      expect(sheetOf().textContent).not.toContain("Search failed.");
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
      expect(status()).toBe("Searching saved output…");
      await act(() => { finish(output); });
      await vi.waitFor(() => expect(status()).toBe("1 of 1"));
      expect(kv.set).not.toHaveBeenCalled();
    } finally {
      if (read.mock.calls.length > 1) { fail(new Error("fixture finished")); await first.catch(() => undefined); }
      finish(output);
    }
  });

  it("masks the matching lines of a search, also a long line's window cut at both ends; the search reads the stored output", async () => {
    const long = `${"a".repeat(300)} 4242 4242 4242 4242 needle ${"4111 1111 1111 1111 ".repeat(20)}`;
    const text = `first\npaid card 4242 4242 4242 4242 needle\n${long}\nrouting 021000021 needle here`;
    const kv = store(text);
    await act(() => render(<OutputViewer store={kv} outputRef="out:r1:s4" title="Search" masked onClose={() => {}} />, root));
    await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull());
    await type(must(document.querySelector<HTMLInputElement>('input[type="search"]'), "search"), "needle");
    await settle(250);
    await vi.waitFor(() => expect(document.querySelectorAll(".out-match").length).toBe(3));
    const hits = [...document.querySelectorAll<HTMLElement>(".out-match .t")].map((h) => h.textContent ?? "");
    expect(hits[0]).toBe("paid card •••• •••• •••• 4242 needle");
    expect(hits[2]).toBe("routing ••••••021 needle here");
    expect(hits[1]).toContain("needle");
    expect(must(document.querySelector(".out-match mark.out-hit"), "highlight").textContent).toBe("needle");
    noneShown(document.body, "matches");
    expect(kv.set).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- opened from a step row

function stub() {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", name: "Fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const controllers: Controller[] = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); });

describe("View full output from a step row", () => {
  async function opened(masked: boolean) {
    const c = new Controller(stub() as never, init);
    controllers.push(c);
    await c.load();
    const stored = { v: 1, action: "terminal.run.v1", text: OUTPUT, chars: OUTPUT.length };
    await c.store.kv.set("out:r1:c1", stored);
    const step: Step = { id: "c1", kind: "tool", action: "terminal.run.v1", title: "Charge card 4242 4242 4242 4242", status: "ok", startedAt: 1, endedAt: 2,
      input: { command: "pay" }, output: { stdout: "paid" }, outputRef: "out:r1:c1", outputChars: OUTPUT.length };
    const before = structuredClone(step);
    const row = <StepRow step={step} c={c} />;
    await act(() => render(masked ? <NumbersMasked.Provider value={true}>{row}</NumbersMasked.Provider> : row, root));
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    const view = must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "View full output"), "View full output");
    await act(() => view.click());
    await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull(), { timeout: 5_000 });
    return { c, step, before, stored };
  }

  it("in the Inspector and the run inspector, the viewer, its title and its copy are masked", async () => {
    const { c, step, before, stored } = await opened(true);
    expect(document.querySelector(".out-text")?.textContent).toBe(MASKED);
    noneShown(document.body, "inspector viewer");
    await act(() => copyButton().click());
    expect(copied).toEqual([MASKED]);
    expect(step).toEqual(before);
    expect(await c.store.kv.get("out:r1:c1")).toEqual(stored);
  });

  it("from a row drawn on its own, the viewer shows and copies the output as stored, as the row does", async () => {
    await opened(false);
    expect(document.querySelector(".out-text")?.textContent).toBe(OUTPUT);
    expect(everything(document.body)).toContain("Charge card 4242 4242 4242 4242");
    await act(() => copyButton().click());
    expect(copied).toEqual([OUTPUT]);
  });
});
