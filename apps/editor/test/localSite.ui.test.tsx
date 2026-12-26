// @vitest-environment happy-dom
// "See your site beside" in the Editor's More menu: there while a command in Terminal serves a page, and gone when it stops.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const f = vi.hoisted(() => ({ on: new Map<string, (v: unknown) => void>(), sent: vi.fn(async (_: unknown) => ({ ok: true })) }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, cap: async () => { throw new Error("no"); }, context: { workspace: "ws-a" }, view: { params: {} }, handle: () => () => {},
  fs: { list: async () => [{ name: "index.html", kind: "file" }], stat: async () => ({ kind: "file", size: 3, mtime: 1 }), read: async () => "<p>", write: async () => {} },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} }, sidebar: { set: async () => 0, on: () => () => {} }, on: () => () => {},
  intents: { send: f.sent, initial: () => null },
  link: {
    provide: () => ({ publish: () => {}, signal: () => {}, close: () => {} }),
    consume: (id: string) => ({ status: { link: id, state: "down" }, on: (e: string, fn: (v: unknown) => void) => { f.on.set(`${id}:${e}`, fn); return () => {}; }, call: async () => ({}), close: () => {} }),
  },
} }));
const { App } = await import("../src/App");
const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const tell = (site: unknown) => act(async () => { f.on.get("coding.site:state")?.({ v: 1, site }); });
const row = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("See your site beside"));
/** Opens the More menu. A header that is still being drawn can take the button away under the press, so it is pressed until the menu is there. */
const more = () => vi.waitFor(async () => {
  if (!document.querySelector('[role="menuitem"]')) {
    const button = root.querySelector<HTMLElement>('.phead button[aria-label="More"]');
    if (!button) throw new Error("no More yet");
    await act(async () => { button.click(); }); await flush();
  }
  expect(document.querySelector('[role="menuitem"]')).not.toBeNull();
}, { timeout: 20_000 });
beforeEach(async () => { document.body.append(root); await act(async () => { render(<App />, root); }); await flush(); });
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); f.on.clear(); f.sent.mockClear(); });

vi.setConfig({ testTimeout: 40_000 });
it("offers the page a command serves beside the code, only while it is served", async () => {
  await vi.waitFor(() => expect(root.querySelector('.trow[title="index.html"]')).not.toBeNull(), { timeout: 8000 });
  await act(async () => { root.querySelector<HTMLElement>('.trow[title="index.html"]')?.click(); }); await flush();
  await more();
  expect(row()).toBeUndefined();
  await tell({ url: "http://localhost:8000/" });
  expect(row()?.textContent).toContain("localhost:8000");
  expect(document.querySelectorAll('[role="menuitem"]').length).toBeLessThanOrEqual(10);
  await act(async () => { row()?.click(); });
  expect(f.sent).toHaveBeenCalledExactlyOnceWith({ intent: "open.url", data: { url: "http://localhost:8000/" }, beside: true });
  await more();
  await tell({ url: "https://example.com/" }); // not a page of this computer
  expect(row()).toBeUndefined();
  await tell({ url: "http://localhost:8000/" });
  await act(async () => { f.on.get("coding.site:status")?.({ state: "down", reason: "stopped" }); });
  expect(row()).toBeUndefined();
});
