// @vitest-environment happy-dom
// Kin in Notes, in the view (sidebar.html#kin, "Kin crosses apps"; ROOMS-SPEC 3.8 `opened`): with the lab on, a web link
// pressed in a pinned note's preview opens in Mini's Browser through `open.url` naming the note's row, so the tab reads
// "Opened from Queue notes". With the lab off, in an unpinned note, or for a mail link, the press is left to the plain link.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const QUEUE = { id: "n_1", text: "Queue notes\nSee [ring buffers](https://docs.example/ring) and https://docs.example/fsync.\nMail [Sam](mailto:sam@example.com).", title: "Queue notes", pinned: true, createdAt: 1, updatedAt: 3_000 };
const LOOSE = { id: "n_2", text: "Loose\n[ring buffers](https://docs.example/ring)", title: "Loose", pinned: false, createdAt: 1, updatedAt: 2_000 };

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(),
  remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown>, send: vi.fn(), toastError: vi.fn(), sidebar: new Map<string, (a: unknown) => unknown>() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: (c: string, fn: (a: unknown) => unknown) => { sdk.sidebar.set(c, fn); return () => {}; }, list: async () => [], upsert: async () => 1 },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    intents: { send: sdk.send },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: sdk.toastError, openView: vi.fn() },
  },
}));
import { App } from "../src/App";
import { kinLab } from "../src/kinLinks";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (noteId: string) => { sdk.params = { noteId, mode: "preview" }; await act(async () => { render(<App />, host); }); await tick(); };
const link = (href: string) => {
  const a = [...host.querySelectorAll(".preview a")].find((x) => x.getAttribute("href") === href) as HTMLAnchorElement | undefined;
  if (!a) throw new Error(`no link to ${href}`);
  return a;
};
/** Press the link; answers whether it was left to open as a plain link. */
const press = async (a: HTMLAnchorElement) => {
  // Read whether the view kept the plain link from opening, then keep the test window from navigating either way.
  let plain = false;
  const after = (e: Event) => { plain = !e.defaultPrevented; e.preventDefault(); };
  document.addEventListener("click", after);
  await act(async () => { a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
  document.removeEventListener("click", after);
  await tick(2);
  return plain;
};

beforeEach(() => {
  vi.clearAllMocks(); sdk.sidebar.clear();
  apiMocks.list.mockResolvedValue([QUEUE, LOOSE]);
  sdk.send.mockResolvedValue({ ok: true, handler: "dev.mini.browser", status: "ok" });
});
afterEach(() => { render(null, host); kinLab.set(false); });

describe("a link followed in a note, with Kin on", () => {
  it("opens in the Browser naming the pinned note's row, for a labelled link and a bare one", async () => {
    kinLab.set(true);
    await mount("n_1");
    expect(await press(link("https://docs.example/ring"))).toBe(false);
    expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "https://docs.example/ring", kinFrom: "n_1" } });
    expect(await press(link("https://docs.example/fsync"))).toBe(false);
    expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "https://docs.example/fsync", kinFrom: "n_1" } });
    expect(sdk.send).toHaveBeenCalledTimes(2);
  });

  it("opens a bare link with balanced parentheses without sending the surrounding prose punctuation", async () => {
    const url = "https://docs.example/wiki/Foo_(bar)";
    apiMocks.list.mockResolvedValue([{ ...QUEUE, text: `${QUEUE.title}\nSee (${url}).` }]);
    kinLab.set(true);
    await mount("n_1");
    const rendered = link(url);
    expect(rendered.parentElement?.textContent).toContain(`See (${url}).`);
    expect(await press(rendered)).toBe(false);
    expect(sdk.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.url", data: { url, kinFrom: "n_1" } });
  });

  it.each([
    ["current", "none"], ["off-on", "none"], ["return", "none"], ["return", "rejected"], ["return", "denied"],
  ] as const)("keeps a delayed link handoff fallback in its original note visit (%s / %s)", async (scenario, answer) => {
    kinLab.set(true);
    await mount("n_1");
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    let finish!: (reply: unknown) => void, didReject!: (reason: unknown) => void;
    sdk.send.mockImplementationOnce(() => new Promise((resolve, reject) => { finish = resolve; didReject = reject; }));
    try {
      expect(await press(link("https://docs.example/ring"))).toBe(false);
      expect(sdk.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.url", data: { url: "https://docs.example/ring", kinFrom: "n_1" } });
      expect(open).not.toHaveBeenCalled();
      if (scenario === "off-on") {
        await act(() => { kinLab.set(false); kinLab.set(true); });
      } else if (scenario === "return") {
        const activate = sdk.sidebar.get("activate")!;
        const a = activate({ id: "n_2" }); await tick(); expect(await a).toEqual({ opened: true }); await tick();
        expect(link("https://docs.example/ring")).toBeTruthy();
        expect(host.querySelector('.preview a[href="https://docs.example/fsync"]')).toBeNull();
        const b = activate({ id: "n_1" }); await tick(); expect(await b).toEqual({ opened: true }); await tick();
        expect(link("https://docs.example/fsync")).toBeTruthy();
      }
      await act(async () => {
        if (answer === "rejected") didReject(new Error("No connection"));
        else if (answer === "denied") finish({ ok: false, status: "denied", error: { code: "denied", message: "Link refused" } });
        else finish({ ok: false, status: "none", error: { code: "not_found" } });
      });
      await tick();
      if (scenario === "current") expect(open).toHaveBeenCalledExactlyOnceWith("https://docs.example/ring", "_blank", "noopener,noreferrer");
      else expect(open).not.toHaveBeenCalled();
      expect(sdk.toastError).not.toHaveBeenCalled();
      expect(sdk.send).toHaveBeenCalledTimes(1);
    } finally {
      finish?.({ ok: true });
      await tick(2);
      open.mockRestore();
    }
  });

  it("leaves a mail link to open as before", async () => {
    kinLab.set(true);
    await mount("n_1");
    expect(await press(link("mailto:sam@example.com"))).toBe(true);
    expect(sdk.send).not.toHaveBeenCalled();
  });

  it("leaves a link in a note that has no sidebar row (not pinned) to open as before", async () => {
    kinLab.set(true);
    await mount("n_2");
    expect(await press(link("https://docs.example/ring"))).toBe(true);
    expect(sdk.send).not.toHaveBeenCalled();
  });

  it("follows the switch while the note is open: off again, the link is plain again", async () => {
    await mount("n_1");
    expect(await press(link("https://docs.example/ring"))).toBe(true);
    expect(sdk.send).not.toHaveBeenCalled();
    kinLab.set(true);
    expect(await press(link("https://docs.example/ring"))).toBe(false);
    expect(sdk.send).toHaveBeenCalledTimes(1);
    kinLab.set(false);
    expect(await press(link("https://docs.example/ring"))).toBe(true);
    expect(sdk.send).toHaveBeenCalledTimes(1);
  });
});

describe("a link in the write view, on Cmd- or Ctrl-click", () => {
  const write = async (noteId: string) => { sdk.params = { noteId, mode: "write" }; await act(async () => { render(<App />, host); }); await tick(); };
  const body = () => {
    const ta = host.querySelector("textarea.body") as HTMLTextAreaElement | null;
    if (!ta) throw new Error("no write view");
    return ta;
  };
  /** Put the caret at `needle` (+ `d`) and click there; answers whether the view kept the click's default. */
  const clickAt = async (needle: string, mods: MouseEventInit = {}, d = 2) => {
    const ta = body();
    const at = ta.value.indexOf(needle) + d;
    ta.setSelectionRange(at, at);
    const e = new MouseEvent("click", { bubbles: true, cancelable: true, ...mods });
    await act(async () => { ta.dispatchEvent(e); });
    await tick(2);
    expect(ta.selectionStart).toBe(at); // the caret stays where the click put it
    expect(ta.selectionEnd).toBe(at);
    return e.defaultPrevented;
  };

  it("opens a pinned note's link in the Browser naming its row, labelled or bare, with either key", async () => {
    kinLab.set(true);
    await write("n_1");
    const before = body().value;
    expect(await clickAt("ring buffers", { metaKey: true })).toBe(true);
    expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "https://docs.example/ring", kinFrom: "n_1" } });
    expect(await clickAt("docs.example/fsync", { ctrlKey: true })).toBe(true);
    expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "https://docs.example/fsync", kinFrom: "n_1" } });
    expect(sdk.send).toHaveBeenCalledTimes(2);
    expect(body().value).toBe(before);
  });

  it("uses the same bare address in Preview and Write when prose puts it in square brackets", async () => {
    const url = "https://notes.invalid/draft";
    const text = `${QUEUE.title}\nSee ([${url}]).`;
    apiMocks.list.mockResolvedValue([{ ...QUEUE, text }]);
    kinLab.set(true);
    await mount("n_1");
    const rendered = link(url);
    expect(rendered.parentElement?.textContent).toContain(`See ([${url}]).`);
    expect(sdk.send).not.toHaveBeenCalled();
    await act(() => { render(null, host); });
    await write("n_1");
    expect(await clickAt("notes.invalid", { ctrlKey: true })).toBe(true);
    expect(sdk.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.url", data: { url, kinFrom: "n_1" } });
    expect(await clickAt("]).", { metaKey: true }, 1)).toBe(false);
    expect(sdk.send).toHaveBeenCalledTimes(1);
    expect(body().value).toBe(text);
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(apiMocks.create).not.toHaveBeenCalled();
  });

  it("a plain click only places the caret", async () => {
    kinLab.set(true);
    await write("n_1");
    expect(await clickAt("ring buffers")).toBe(false);
    expect(await clickAt("docs.example/fsync", { shiftKey: true })).toBe(false);
    expect(sdk.send).not.toHaveBeenCalled();
  });

  it("with Kin off, the click only places the caret", async () => {
    await write("n_1");
    expect(await clickAt("ring buffers", { metaKey: true })).toBe(false);
    expect(sdk.send).not.toHaveBeenCalled();
  });

  it("in a note that has no sidebar row (not pinned), the click only places the caret", async () => {
    kinLab.set(true);
    await write("n_2");
    expect(await clickAt("ring buffers", { metaKey: true })).toBe(false);
    expect(sdk.send).not.toHaveBeenCalled();
  });

  it("off a link, or on a mail link, the click only places the caret", async () => {
    kinLab.set(true);
    await write("n_1");
    expect(await clickAt("Queue notes", { metaKey: true })).toBe(false);
    expect(await clickAt(" and https", { metaKey: true }, 3)).toBe(false);
    expect(await clickAt("Sam", { metaKey: true })).toBe(false);
    expect(await clickAt("mailto", { ctrlKey: true })).toBe(false);
    expect(sdk.send).not.toHaveBeenCalled();
  });
});

it("keeps a selected Write link text local and follows the live Kin switch at a caret", async () => {
  sdk.params = { noteId: "n_1", mode: "write" };
  kinLab.set(true);
  await act(async () => { render(<App />, host); });
  await tick();
  const ta = host.querySelector<HTMLTextAreaElement>("textarea.body");
  if (!ta) throw new Error("Expected the Notes Write view");
  const start = ta.value.indexOf("ring buffers");
  expect(start).toBeGreaterThan(0);
  const commandClick = async (from: number, to: number) => {
    ta.setSelectionRange(from, to);
    const e = new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true });
    await act(() => { ta.dispatchEvent(e); });
    await tick(2);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([from, to]);
    return e.defaultPrevented;
  };
  expect(await commandClick(start, start + "ring buffers".length)).toBe(false);
  expect(sdk.send).not.toHaveBeenCalled();
  kinLab.set(false);
  expect(await commandClick(start + 2, start + 2)).toBe(false);
  expect(sdk.send).not.toHaveBeenCalled();
  kinLab.set(true);
  expect(await commandClick(start + 2, start + 2)).toBe(true);
  expect(sdk.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.url", data: { url: "https://docs.example/ring", kinFrom: "n_1" } });
  expect(ta.value).toBe(QUEUE.text);
  expect(apiMocks.update).not.toHaveBeenCalled();
  expect(apiMocks.create).not.toHaveBeenCalled();
});
