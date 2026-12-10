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
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown>, send: vi.fn(), toastError: vi.fn() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {}, list: async () => [], upsert: async () => 1 },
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
  vi.clearAllMocks();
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
