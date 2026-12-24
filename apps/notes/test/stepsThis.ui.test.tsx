// @vitest-environment happy-dom
// "Work through it in Terminal" in a note's More menu: only for a note with a command in it, only while Terminal says that it can take one
// (its Labs switch), and only the note's id goes along.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = (id: string, text: string, kind = "note") => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^#\s*/, ""), kind, pinned: false, createdAt: 1, updatedAt: 3_000 });
const NOTES = [
  note("n_1", "# Release\n\n```sh\nnpm version patch\ngit push --token secret-words\n```"), note("n_2", "# Plan\nCall `Sam` first"),
  note("n_3", "# Data\n\n```json\n{}\n```"), note("n_4", "# Weekly\n\n1. `npm test`", "recipe"),
];
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown>, invoke: vi.fn(), openView: vi.fn() }));
vi.mock("../src/api", () => ({ api: { list: async () => NOTES, search: async () => [], create: vi.fn(), update: vi.fn(), remove: vi.fn(), revisions: async () => [], restoreRevision: vi.fn(), trash: async () => [], get: vi.fn() }, explain: String }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: sdk.openView },
    cap: async () => ({ actions: [] }), invoke: sdk.invoke, invokeOrWait: vi.fn(),
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const READY = "terminal.steps.ready.v1", ROW = "Work through it in Terminal";
const host = document.createElement("div");
document.body.append(host);
const answers = (on: unknown) => sdk.invoke.mockImplementation(async (action: string) => { if (action !== READY) return { status: "ok", output: { runs: [] } }; if (on instanceof Error) throw on; return { status: "ok", output: { on } }; });
beforeEach(() => { vi.clearAllMocks(); answers(true); });
afterEach(() => render(null, host));
const tick = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); };
const row = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')].find((b) => b.textContent?.includes(ROW));
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const show = async (noteId: string) => {
  sdk.params = { noteId };
  await act(async () => { render(<App />, host); });
  await tick(); await tick();
  await press(host.querySelector('.editor [aria-label="More"]'));
  const more = [...document.querySelectorAll('[role="menu"][aria-label="More"] [role="menuitem"]')].find((b) => /^More/.test(b.textContent ?? ""));
  if (more) await press(more);
};
const asked = () => sdk.invoke.mock.calls.filter(([a]) => a === READY).length;

describe(ROW, () => {
  it("opens Terminal at the note's steps with its id, and none of its text", async () => {
    await show("n_1");
    expect(asked()).toBe(1);
    await press(row());
    expect(sdk.openView).toHaveBeenCalledTimes(1);
    expect(sdk.openView).toHaveBeenCalledWith({ app: "dev.mini.terminal", view: "main", params: { steps: { noteId: "n_1" } } });
  });
  it("is not there while Terminal's switch is off, or when Terminal is not there or too old to say", async () => {
    for (const on of [false, undefined, Object.assign(new Error("no such action"), { code: "not_found" })]) {
      answers(on);
      await show("n_1");
      expect(row()).toBeUndefined();
      render(null, host);
    }
  });
  it("is not there for a note without a command or one that runs in its own app, and Terminal is not even asked", async () => {
    for (const id of ["n_2", "n_3", "n_4"]) {
      await show(id);
      expect(row()).toBeUndefined();
      render(null, host);
    }
    expect(asked()).toBe(0);
  });
});
