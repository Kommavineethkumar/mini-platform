// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConvList } from "../src/ui/Chat";
import type { Controller, UiState } from "../src/ui/controller";

let root: HTMLDivElement;
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); });
const field = () => root.querySelector<HTMLInputElement>('[aria-label="Search chats"]')!;
const type = (v: string) => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); };
const compose = (type: "compositionstart" | "compositionend") => { field().dispatchEvent(new CompositionEvent(type, { bubbles: true })); };
const advance = () => act(async () => { await vi.advanceTimersByTimeAsync(400); });
const result = (query: string): UiState["search"] => ({ query, scopeKey: "fixture", hits: [{ id: "fixture", title: "Review notes" }] });

function setup() {
  let s = { convs: [{ id: "fixture", title: "Review notes", updatedAt: 1 }], sessions: {}, runs: {}, search: result("review") } as UiState;
  const runSearch = vi.fn<Controller["runSearch"]>().mockResolvedValue(undefined);
  const open = vi.fn<Controller["open"]>().mockResolvedValue(true);
  const picked = vi.fn();
  const c = { mini: {}, get state() { return s; }, runSearch, open } as unknown as Controller;
  const show = () => render(<ConvList c={c} s={s} onPicked={picked} />, root);
  const publish = (query: string) => { s = { ...s, search: result(query) }; show(); };
  return { runSearch, open, picked, show, publish };
}

it("waits for finalized Navigator search text instead of reading during composition", async () => {
  const { runSearch, show } = setup();
  await act(() => show());
  await advance();
  runSearch.mockClear();
  await act(() => type("queued"));
  await act(() => compose("compositionstart"));
  await advance();
  expect(runSearch).not.toHaveBeenCalled();
  await act(() => type("ka"));
  await advance();
  expect(field().value).toBe("ka");
  expect(runSearch).not.toHaveBeenCalled();
  await act(() => { field().value = "確認メモ"; compose("compositionend"); });
  await advance();
  expect(runSearch).toHaveBeenCalledExactlyOnceWith("確認メモ", ["fixture"]);
});

it.each(["editing", "composing"] as const)("retires a Navigator chat hit before repaint when %s", async (kind) => {
  const { open, picked, show, publish } = setup();
  await act(() => show());
  await act(() => type("review"));
  const previous = root.querySelector<HTMLButtonElement>("button.hit")!;
  expect(previous).not.toBeNull();
  await act(() => {
    if (kind === "editing") type("replaced");
    else compose("compositionstart");
    previous.click();
  });
  expect(open).not.toHaveBeenCalled();
  expect(picked).not.toHaveBeenCalled();
  await act(() => { field().value = "確認メモ"; compose("compositionend"); });
  await act(() => publish("確認メモ"));
  const fresh = root.querySelector<HTMLButtonElement>("button.hit")!;
  expect(fresh).not.toBeNull();
  await act(() => fresh.click());
  expect(open).toHaveBeenCalledExactlyOnceWith("fixture");
  expect(picked).toHaveBeenCalledOnce();
});
