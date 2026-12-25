// @vitest-environment happy-dom
// "Open 3 links together" in a note's More menu (Labs, Open links together): there only while the shell says the lab is on and the note
// holds two links or more, and what it hands over is the note's title, its links as written and the way back to it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const TEXT = "# Trip plan\n\nStay at [the lake house](https://lake.example/rooms?from=4#two), then https://rail.example/8-40.\nMap: ![map](https://lake.example/map.png)\n- https://www.rail.example/8-40/\n- https://boat.example";
const NOTE = { id: "n_1", text: TEXT, title: "Trip plan", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ send: vi.fn(async (_: unknown) => ({ ok: true, handler: "b" })), toastError: vi.fn() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (orig) => ({
  ...(await orig<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, intents: { send: sdk.send },
    ui: { setTitle: vi.fn(), toast: vi.fn(async () => {}), toastError: sdk.toastError, openView: vi.fn() },
  },
}));
import { openLinksLab } from "@mini/kit";
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); openLinksLab.set(false); vi.clearAllMocks(); });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async (text = TEXT) => { apiMocks.list.mockResolvedValue([{ ...NOTE, text }]); await act(async () => { render(<App />, host); }); await tick(); };
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
const words = () => rows().map((b) => b.querySelector(".t")?.firstChild?.textContent ?? "");
const more = async () => { await act(async () => { host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]')?.click(); }); await tick(); };
const row = () => rows().find((_, i) => /links together/.test(words()[i] ?? ""));

it("is not there with the lab off, and appears with it", async () => {
  await mount();
  await more();
  expect(words().length).toBeGreaterThan(5);
  expect(row()).toBeUndefined();
  await more();
  await act(async () => { openLinksLab.set(true); });
  await more();
  expect(words()).toContain("Open 3 links together");
  expect(rows().length).toBeLessThanOrEqual(11); // ten rows and "More…" (docs/dev/SIMPLE_FIRST.md)
});

it("is not there with one link", async () => {
  openLinksLab.set(true);
  await mount("# One\n\nhttps://a.example and again https://a.example/");
  await more();
  expect(row()).toBeUndefined();
});

it("hands the links to the Browser with the way back to the note, and says so when nothing answers", async () => {
  openLinksLab.set(true);
  await mount();
  await more();
  await act(async () => { row()?.click(); });
  expect(rows()).toEqual([]);
  expect(sdk.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.links", data: {
    title: "Trip plan",
    links: [{ url: "https://lake.example/rooms?from=4#two", title: "the lake house" }, { url: "https://rail.example/8-40" }, { url: "https://boat.example" }],
    back: { view: "main", params: { noteId: "n_1" } },
  } });
  sdk.send.mockRejectedValueOnce(new Error("timeout"));
  await more();
  await act(async () => { row()?.click(); });
  await tick();
  expect(sdk.toastError).toHaveBeenCalledWith("The Browser didn't answer. Try again.");
});
