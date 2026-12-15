// @vitest-environment happy-dom
// The tag chips above the list: the six most-used show, the rest wait behind "+N more", and the tag being filtered on
// stays in view.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = (i: number, text: string) => ({ id: `n_${i}`, text, title: `Note ${i}`, pinned: false, createdAt: 1, updatedAt: 1_000 + i });
// Twelve tags, each on a different number of notes, so the order is fixed: #ta is on the most notes.
const TAGS = Array.from({ length: 12 }, (_, i) => `t${String.fromCharCode(97 + i)}`);
const NOTES = Array.from({ length: 12 }, (_, i) => note(i, `Note ${i}\n${TAGS.slice(0, 12 - i).map((t) => `#${t}`).join(" ")}`));

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    actions: { did: vi.fn(() => true) },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => { vi.clearAllMocks(); sdk.params = {}; apiMocks.list.mockResolvedValue(NOTES); apiMocks.trash.mockResolvedValue([]); });
afterEach(() => render(null, host));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const group = () => host.querySelector('[role="group"][aria-label="Filter by tag"]');
/** The tag chips' names, without their counts. */
const tagNames = () => [...(group()?.querySelectorAll("button[aria-pressed]") ?? [])].map((b) => (b.textContent ?? "").replace(/\d+$/, ""));
const chip = (text: string) => [...(group()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.textContent ?? "").trim() === text);

describe("the tag chips", () => {
  it("show the six most-used tags and fold the rest into \"+N more\"", async () => {
    await mount();
    expect(tagNames()).toEqual(["#ta", "#tb", "#tc", "#td", "#te", "#tf"]);
    const more = chip("+6 more");
    expect(more?.getAttribute("aria-expanded")).toBe("false");
    expect(more?.title).toBe("Show all 12 tags");
    expect(chip("Show fewer")).toBeUndefined();
  });

  it("open all of them in place, and fold them again", async () => {
    await mount();
    await click(chip("+6 more"));
    expect(tagNames()).toEqual(TAGS.map((t) => `#${t}`));
    expect(chip("+6 more")).toBeUndefined();
    // The pressed chip went away, so the keyboard is on the first tag that came into view.
    expect(document.activeElement?.textContent).toMatch(/^#tg/);
    const fewer = chip("Show fewer");
    expect(fewer?.getAttribute("aria-expanded")).toBe("true");
    await click(fewer);
    expect(tagNames()).toHaveLength(6);
    expect(document.activeElement).toBe(chip("+6 more"));
  });

  it("keep the tag being filtered on in view after folding", async () => {
    await mount();
    await click(chip("+6 more"));
    await click([...(group()?.querySelectorAll("button[aria-pressed]") ?? [])].find((b) => (b.textContent ?? "").startsWith("#tk")));
    await click(chip("Show fewer"));
    expect(tagNames()).toEqual(["#ta", "#tb", "#tc", "#td", "#te", "#tf", "#tk"]);
    expect(group()?.querySelector('button[aria-pressed="true"]')?.textContent).toMatch(/^#tk/);
    expect(chip("+5 more")).toBeTruthy();
    expect(chip("Clear filter")).toBeTruthy();
  });
});
