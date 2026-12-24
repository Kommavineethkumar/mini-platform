// @vitest-environment happy-dom
// The Reader's sidebar by keyboard, in the whole App on a document that is already open (the mocks are app-keys.test.tsx's,
// cut down): closing it with the keyboard inside gives the keyboard to its bar button.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", view: { params: {}, slot: "full-page" }, context: undefined, on: () => () => {}, handle: () => () => {},
    ui: { setTitle: () => {}, toast: () => {} }, intents: { initial: () => null }, typed: () => ({ call: () => new Promise(() => {}) }),
  },
}));
vi.mock("../src/session", async (importOriginal) => {
  const m = await importOriginal<typeof import("../src/session")>();
  class ReadingSession extends m.ReaderSession {
    constructor() {
      super();
      this.state = { ...this.state, status: "ready", name: "long.pdf", title: "Long", pages: 30, page: 5, generation: 1 };
      this.doc = {} as never;
    }
  }
  return { ...m, ReaderSession: ReadingSession };
});
vi.mock("../src/view/PageScroller", () => ({ PageScroller: () => <div class="pages" /> }));
const { App } = await import("../src/App");

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); });

it.each(["Escape", "Close sidebar"])("closing the contents with %s gives the keyboard to the Contents button", async (how) => {
  await act(async () => { render(<App />, root); });
  await act(async () => { root.querySelector<HTMLElement>('[role="toolbar"] [aria-label="Contents and search results"]')?.click(); });
  const close = root.querySelector<HTMLElement>('.side [aria-label="Close sidebar"]');
  expect(close).toBeTruthy();
  await act(async () => {
    close?.focus();
    if (how === "Escape") close?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    else close?.click();
  });
  expect(root.querySelector(".side")).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Contents and search results");
});
