// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { hostPath } from "../src/policy";
import type { PdfOutlineEntry } from "../src/pdf";
import { SLICE_BYTES } from "../src/ranged";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const fx = vi.hoisted(() => ({
  context: { account: "fixture-account", workspace: "local:one" },
  commands: new Set<(event: { name: string; args: unknown }) => void>(),
  listeners: new Set<() => void>(),
  params: { path: "retry.pdf", page: 2 },
  stat: vi.fn(),
  read: vi.fn(),
  cap: vi.fn(),
  pages: vi.fn(() => 3),
  outline: vi.fn(async (): Promise<PdfOutlineEntry[] | null> => null),
  pageText: vi.fn(async () => ({ items: [] })),
  download: vi.fn((_bytes: Uint8Array, _name: string) => true),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: fx.context, theme: "light", view: { params: fx.params, slot: "full-page" },
    on: (name: string, callback: () => void) => {
      if (name === "context") fx.listeners.add(callback);
      if (name === "command") fx.commands.add(callback);
      return () => { fx.listeners.delete(callback); fx.commands.delete(callback); };
    },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {} }, intents: { initial: () => null },
    cap: fx.cap,
    fs: { stat: fx.stat, read: fx.read },
    typed: () => ({ call: async () => ({ documents: [] }) }),
  },
}));
vi.mock("../src/pdf", async importOriginal => ({
  ...await importOriginal<typeof import("../src/pdf")>(),
  openPdf: async () => ({
    numPages: fx.pages(), getPageLabels: async () => null, getOutline: fx.outline,
    getMetadata: async () => ({ info: {} }), destroy: async () => {},
    getPage: async () => ({ getTextContent: fx.pageText, getViewport: () => ({ width: 100, height: 150 }), cleanup: () => {} }),
  }),
}));
vi.mock("../src/view/PageScroller", () => ({ PageScroller: ({ view }: { view: { page: number } }) => <p>Showing page {view.page}</p> }));

vi.mock("../src/view/save", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/view/save")>(),
  saveCopy: fx.download,
}));

const root = document.createElement("div");
const openError = new Error("Workspace storage temporarily unavailable");
const retry = () => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry opening PDF");
beforeEach(() => {
  document.body.append(root);
  fx.context.workspace = "local:one";
  fx.params.path = "retry.pdf";
  fx.params.page = 2;
  fx.pages.mockReset().mockReturnValue(3);
  fx.stat.mockReset().mockResolvedValue({ size: 1, mtime: 1 }).mockRejectedValueOnce(openError);
  fx.read.mockReset().mockResolvedValue("AQ==");
  fx.cap.mockReset();
  fx.outline.mockReset().mockResolvedValue(null);
  fx.pageText.mockReset().mockResolvedValue({ items: [] });
  fx.download.mockReset().mockReturnValue(true);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

const pathInput = () => root.querySelector<HTMLInputElement>('[aria-label="Workspace PDF path"]');
const backFromError = () => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Back");
const changeWorkspace = (workspace: string) => {
  fx.context.workspace = workspace;
  for (const notify of fx.listeners) notify();
};
const typedPath = "notes/2026/launch-review/final typo.pdf";
const missing = "That PDF is not in the workspace any more.";

it.each(["same visit", "leave and return", "unavailable permission", "time out", "time out then leave"] as const)(
  "recovers only the current typed Reader path after a recoverable read: %s",
  async outcome => {
    fx.params.path = "";
    const timeout = outcome === "time out" || outcome === "time out then leave";
    const keep = outcome === "same visit" || outcome === "time out";
    const code = outcome === "unavailable permission" ? "capability_not_declared" : timeout ? "timeout" : "not_found";
    fx.stat.mockReset().mockRejectedValueOnce(Object.assign(new Error("Fixture open failed"), { code }));
    await act(() => render(<App />, root));
    const field = pathInput(), form = field?.form;
    if (!field || !form) throw new Error("Missing Reader path form");
    await act(() => {
      field.value = typedPath;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(root.textContent).toContain(outcome === "unavailable permission" ? "Reader needs permission" : timeout ? "Fixture open failed" : missing));
    const back = backFromError();
    if (!back) throw new Error("Missing Back from failed open");
    if (outcome === "leave and return" || outcome === "time out then leave") {
      await act(() => changeWorkspace("local:two"));
      await act(() => changeWorkspace("local:one"));
    }
    await act(() => { back.focus(); back.click(); });
    const recovered = pathInput();
    expect(recovered?.value).toBe(keep ? typedPath : "");
    expect(document.activeElement === recovered).toBe(keep);
    expect(fx.stat).toHaveBeenCalledExactlyOnceWith(hostPath(typedPath));
    expect(fx.read).not.toHaveBeenCalled();
    if (!keep || !recovered) return;

    await act(() => {
      recovered.value = "notes/2026/launch-review/final.pdf";
      recovered.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(pathInput()?.value).toBe("notes/2026/launch-review/final.pdf");
    await act(() => changeWorkspace("local:two"));
    expect(pathInput()?.value).toBe("");
    expect(fx.stat).toHaveBeenCalledTimes(1);
    expect(fx.read).not.toHaveBeenCalled();
  },
);

it.each(["one retry", "two retries", "workspace round trip"] as const)(
  "keeps the editable typed path after a missing file retry only for the same visit: %s", async route => {
    fx.params.path = "";
    fx.stat.mockReset().mockRejectedValue(Object.assign(new Error("Fixture file is missing"), { code: "not_found" }));
    await act(() => render(<App />, root));
    const field = pathInput(), form = field?.form;
    if (!field || !form) throw new Error("Missing Reader path form");
    await act(() => {
      field.value = typedPath;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const retries = route === "two retries" ? 2 : 1;
    for (let attempt = 0; attempt < retries; attempt++) {
      await vi.waitFor(() => expect(root.textContent).toContain(missing));
      const button = retry();
      if (!button) throw new Error("Missing Retry opening PDF");
      await act(() => { button.click(); button.click(); });
    }
    await vi.waitFor(() => expect(root.textContent).toContain(missing));
    if (route === "workspace round trip") {
      await act(() => changeWorkspace("local:two"));
      await act(() => changeWorkspace("local:one"));
    }
    const back = backFromError();
    if (!back) throw new Error("Missing Back from failed retry");
    await act(() => back.click());
    expect(pathInput()?.value).toBe(route === "workspace round trip" ? "" : typedPath);
    expect(fx.stat.mock.calls).toEqual(Array.from({ length: retries + 1 }, () => [hostPath(typedPath)]));
    expect(fx.read).not.toHaveBeenCalled();
  },
);

it("does not copy an incoming Reader PDF path into the form when its open fails", async () => {
  fx.params.path = "notes/handoff/received.pdf";
  fx.stat.mockReset().mockRejectedValueOnce(Object.assign(new Error("Fixture open failed"), { code: "not_found" }));
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.textContent).toContain(missing));
  const back = backFromError();
  if (!back) throw new Error("Missing Back from failed incoming open");
  await act(() => back.click());
  expect(pathInput()?.value).toBe("");
  expect(fx.stat).toHaveBeenCalledExactlyOnceWith(hostPath(fx.params.path));
  expect(fx.read).not.toHaveBeenCalled();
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

const total = SLICE_BYTES * 2 + 8;
const changedCopy = "This PDF was changed by another program. Show it as it is now, then save the copy.";
const unverifiedCopy = "Could not verify this PDF on disk. Try again or reopen it.";
const rangedStat = (mtime: number) => ({ exists: true, kind: "file", size: total, mtime });
const held = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(ok => { resolve = ok; });
  return { promise, resolve };
};

const pageAnnouncement = () => root.querySelector('.sr[role="status"][aria-live="polite"]')?.textContent;
const readerStatus = () => root.querySelector(".reader")?.getAttribute("data-status");
const turn = async (key: "n" | "p") => {
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
};

it("announces page 1 when the first workspace PDF becomes ready without a page turn", async () => {
  fx.params.path = "announcement-first.pdf";
  fx.params.page = 1;
  fx.stat.mockReset().mockResolvedValue({ size: 1, mtime: 1 });
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.textContent).toContain("Showing page 1"));
  await vi.waitFor(() => expect(pageAnnouncement()).toBe("Page 1 of 3"));
  expect(root.querySelectorAll('.sr[role="status"][aria-live="polite"]')).toHaveLength(1);
  expect(fx.read).toHaveBeenCalledExactlyOnceWith(hostPath("announcement-first.pdf"), { encoding: "base64" });
});

it.each(["shown", "queued"] as const)("retires the %s page cue while a replacement PDF starts on page 1", async earlier => {
  fx.params.path = "announcement-before.pdf";
  fx.params.page = 1;
  fx.stat.mockReset().mockResolvedValue({ size: 1, mtime: 1 });
  await act(() => render(<App />, root));
  await vi.waitFor(() => {
    expect(root.querySelector("main")?.getAttribute("aria-label")).toContain("announcement-before");
    expect(root.textContent).toContain("Showing page 1");
  });
  await turn("n");
  await vi.waitFor(() => expect(pageAnnouncement()).toBe("Page 2 of 3"));
  await turn("p");
  if (earlier === "shown") await vi.waitFor(() => expect(pageAnnouncement()).toBe("Page 1 of 3"));

  const replacement = held<{ size: number; mtime: number }>();
  fx.stat.mockReturnValueOnce(replacement.promise);
  fx.pages.mockReturnValueOnce(5);
  try {
    const callback = [...fx.commands][0];
    if (!callback) throw new Error("Reader is not listening for view parameters");
    await act(() => callback({ name: "view.params", args: { path: "announcement-after.pdf", page: 1 } }));
    expect(readerStatus()).toBe("loading");
    expect(pageAnnouncement()).toBe("");
    if (earlier === "queued") {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
      expect(pageAnnouncement()).toBe("");
    }
    await act(() => replacement.resolve({ size: 1, mtime: 2 }));
    await vi.waitFor(() => expect(root.textContent).toContain("Showing page 1"));
    await vi.waitFor(() => expect(pageAnnouncement()).toBe("Page 1 of 5"));
    await turn("n");
    await vi.waitFor(() => expect(pageAnnouncement()).toBe("Page 2 of 5"));
    expect(fx.stat.mock.calls).toEqual([[hostPath("announcement-before.pdf")], [hostPath("announcement-after.pdf")]]);
    expect(fx.read.mock.calls).toEqual([
      [hostPath("announcement-before.pdf"), { encoding: "base64" }],
      [hostPath("announcement-after.pdf"), { encoding: "base64" }],
    ]);
  } finally { replacement.resolve({ size: 1, mtime: 2 }); }
});

const contents = () => root.querySelector('[aria-label="Document navigation"] [role="tabpanel"]');
const emptyContents = "This PDF has no contents list.";
let contentsDoc = 0;
async function openContents(textReads = 3) {
  const name = `contents-fixture-${++contentsDoc}`;
  fx.params.path = `${name}.pdf`;
  fx.stat.mockReset().mockResolvedValue({ size: 1, mtime: 1 });
  await act(() => render(<App />, root));
  await vi.waitFor(() => {
    expect(root.querySelector("main")?.getAttribute("aria-label")).toContain(name);
    expect(root.textContent).toContain("Showing page 2");
  });
  const sidebar = root.querySelector<HTMLButtonElement>('button[aria-label="Contents and search results"]');
  if (!sidebar) throw new Error("missing Reader Contents button");
  await act(() => sidebar.click());
  await vi.waitFor(() => expect(fx.pageText).toHaveBeenCalledTimes(textReads));
  await act(async () => {});
}

it("keeps Contents pending until PDF bookmarks can be shown", async () => {
  const lookup = held<PdfOutlineEntry[] | null>();
  fx.outline.mockReturnValueOnce(lookup.promise);
  try {
    await openContents();
    expect(contents()?.textContent).toContain("Checking PDF bookmarks…");
    expect(contents()?.textContent).not.toContain(emptyContents);
    await act(async () => { lookup.resolve([{ title: "Fixture introduction", dest: [0, { name: "Fit" }], items: [] }]); });
    await vi.waitFor(() => expect(contents()?.querySelector("button")?.textContent).toContain("Fixture introduction"));
    expect(contents()?.textContent).not.toContain("Checking PDF bookmarks…");
    expect(fx.outline).toHaveBeenCalledOnce();
  } finally { lookup.resolve(null); }
});

it.each([false, true])("distinguishes empty Contents from an unavailable PDF bookmark read (failure: %s)", async failure => {
  if (failure) fx.outline.mockRejectedValueOnce(new Error("Synthetic private bookmark error"));
  await openContents();
  const unavailable = "Couldn’t read this PDF’s bookmarks.";
  await vi.waitFor(() => expect(contents()?.textContent).toContain(failure ? unavailable : emptyContents));
  expect(contents()?.textContent).not.toContain(failure ? emptyContents : unavailable);
  expect(contents()?.textContent).not.toContain("Synthetic private bookmark error");
  expect(fx.outline).toHaveBeenCalledOnce();
});

it("does not claim there are no headings when Contents could not read the text", async () => {
  fx.pageText.mockRejectedValueOnce(new Error("Synthetic private text error"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await openContents(1);
    await vi.waitFor(() => expect(contents()?.textContent).toContain("No usable PDF bookmarks. Reader couldn’t check the text for headings."));
    expect(contents()?.textContent).not.toContain(emptyContents);
    expect(contents()?.textContent).not.toContain("Synthetic private text error");
  } finally { warn.mockRestore(); }
});

const exactFile = () => hostPath(fx.params.path);
let copyDoc = 0;
const copyAlert = () => root.querySelector('.notice[role="alert"]')?.firstChild?.textContent;
async function openRangedCopy() {
  fx.params.path = `copy-fixture-${++copyDoc}.pdf`;
  await act(() => render(<App />, root));
  await vi.waitFor(() => {
    expect(root.textContent).toContain("Showing page 2");
    expect(root.querySelector("main")?.getAttribute("aria-label")).toContain(fx.params.path.replace(".pdf", ""));
    expect(fx.cap.mock.calls.map((call) => call[2].offset)).toEqual([0]);
  });
  expect(fx.stat).toHaveBeenCalledExactlyOnceWith(exactFile());
}
async function startCopy() {
  const more = root.querySelector<HTMLButtonElement>('button[aria-label="More"]');
  if (!more) throw new Error("missing Reader More");
  await act(() => more.click());
  const copy = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Save a copy");
  if (!copy) throw new Error("missing Save a copy");
  await act(() => copy.click());
}

it.each(["changed on entry", "changed during assembly", "stat unavailable", "timestamp unavailable", "unchanged"] as const)(
  "handles Save a copy of a ranged workspace PDF: %s",
  async scenario => {
    let mtime = 50, byte = 7;
    const middle = held<void>();
    fx.stat.mockReset().mockImplementation(async () => rangedStat(mtime));
    fx.cap.mockImplementation(async (_cap: string, _op: string, input: { path: string; offset: number; length: number }) => {
      if (scenario === "changed during assembly" && input.offset === SLICE_BYTES) await middle.promise;
      return { content: Buffer.alloc(input.length, byte).toString("base64") };
    });
    try {
      await openRangedCopy();
      if (scenario === "changed on entry") { mtime++; byte = 12; }
      if (scenario === "stat unavailable") fx.stat.mockRejectedValueOnce(new Error("Fixture temporary storage refusal"));
      if (scenario === "timestamp unavailable") mtime = 0;
      await startCopy();
      if (scenario === "changed during assembly") {
        await vi.waitFor(() => expect(fx.cap.mock.calls.map((call) => call[2].offset)).toEqual([0, SLICE_BYTES]));
        mtime++; byte = 12;
        await act(async () => { middle.resolve(); await middle.promise; });
      }
      if (scenario === "unchanged") {
        await vi.waitFor(() => expect(fx.download).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array), fx.params.path));
        const copied = must(fx.download.mock.calls[0])[0];
        expect(Buffer.from(copied).equals(Buffer.alloc(total, 7))).toBe(true);
        expect(copyAlert()).toBeUndefined();
      } else {
        const copyFailure = scenario.startsWith("changed") ? changedCopy : unverifiedCopy;
        await vi.waitFor(() => expect(copyAlert() ?? (fx.download.mock.calls.length ? "downloaded" : undefined)).toBe(copyFailure), { timeout: 500 });
        expect(fx.download).not.toHaveBeenCalled();
      }
      const assembled = scenario === "unchanged" || scenario === "changed during assembly";
      expect(fx.cap.mock.calls.map((call) => call[2].offset)).toEqual(assembled ? [0, SLICE_BYTES, 2 * SLICE_BYTES] : [0]);
      if (scenario !== "unchanged") expect(fx.stat.mock.calls).toEqual(Array.from({ length: assembled ? 3 : 2 }, () => [exactFile()]));
      expect(fx.read).not.toHaveBeenCalled();
      expect(root.textContent).toContain("Showing page 2");
      // The button the line speaks of is there with it.
      expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Show it as it is now")).toBe(scenario.startsWith("changed"));
    } finally { middle.resolve(); }
  },
);

it("keeps an already shown copy warning on its PDF but not on a replacement document", async () => {
  fx.stat.mockReset().mockResolvedValue(rangedStat(50));
  fx.cap.mockImplementation(async (_cap: string, _op: string, input: { length: number }) => (
    { content: Buffer.alloc(input.length, 7).toString("base64") }
  ));
  await openRangedCopy();
  fx.stat.mockResolvedValueOnce(rangedStat(51));
  await startCopy();
  await vi.waitFor(() => expect(copyAlert()).toBe(changedCopy));
  await turn("p");
  expect(root.textContent).toContain("Showing page 1");
  expect(copyAlert()).toBe(changedCopy);
  expect(fx.download).not.toHaveBeenCalled();

  const readReplacement = held<{ size: number; mtime: number }>();
  fx.stat.mockReturnValueOnce(readReplacement.promise);
  const callback = [...fx.commands][0];
  if (!callback) throw new Error("Reader is not listening for view parameters");
  try {
    await act(() => callback({ name: "view.params", args: { path: "replacement-after-copy-warning.pdf", page: 3 } }));
    expect(readerStatus()).toBe("loading");
    expect(copyAlert()).toBeUndefined();
    await act(() => readReplacement.resolve({ size: 1, mtime: 1 }));
    await vi.waitFor(() => expect(root.textContent).toContain("Showing page 3"));
    expect(copyAlert()).toBeUndefined();
    expect(fx.download).not.toHaveBeenCalled();
  } finally { readReplacement.resolve({ size: 1, mtime: 1 }); }
});

it.each(["Cancel", "leave the workspace and return"] as const)(
  "retires a ranged copy while its opening source check is held: %s",
  async action => {
    fx.stat.mockReset().mockResolvedValue(rangedStat(50));
    fx.cap.mockImplementation(async (_cap: string, _op: string, input: { length: number }) => (
      { content: Buffer.alloc(input.length, 7).toString("base64") }
    ));
    const check = held<ReturnType<typeof rangedStat>>();
    try {
      await openRangedCopy();
      fx.stat.mockReturnValueOnce(check.promise);
      await startCopy();
      expect(fx.stat.mock.calls).toEqual([[exactFile()], [exactFile()]]);
      if (action === "Cancel") {
        const cancel = root.querySelector<HTMLButtonElement>(".copying button");
        if (!cancel) throw new Error("missing Cancel");
        await act(() => cancel.click());
      } else {
        for (const workspace of ["local:other", "local:one"]) {
          await act(() => {
            fx.context.workspace = workspace;
            for (const listener of fx.listeners) listener();
          });
        }
      }
      await act(async () => { check.resolve(rangedStat(50)); await check.promise; });
      await vi.waitFor(() => expect(root.querySelector(".copying")).toBeNull());
      expect(fx.cap.mock.calls.map(call => call[2].offset)).toEqual([0]);
      expect(fx.stat.mock.calls).toEqual([[exactFile()], [exactFile()]]);
      expect(fx.download).not.toHaveBeenCalled();
      expect(copyAlert()).toBeUndefined();
      expect(root.querySelector(".copying")).toBeNull();
    } finally { check.resolve(rangedStat(50)); }
  },
);
