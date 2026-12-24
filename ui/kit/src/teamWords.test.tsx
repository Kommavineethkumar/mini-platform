// @vitest-environment happy-dom
// A team's word where it is used: what is marked, the card it opens, and what a press does.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { HOVER_OPEN_MS, type KnownWord, type WordSource, dismissHoverCard, markWords, useTeamWords } from "./index";

const words: KnownWord[] = [{ id: "a", word: "NPI", means: "New product introduction", by: { name: "Ben" }, via: "Claude" }, { id: "b", word: "QBR" }];
let root: HTMLElement;
const opened = vi.fn();
beforeEach(() => { vi.useFakeTimers(); root = document.createElement("div"); document.body.appendChild(root); act(() => { render(<p>{markWords("The NPI and the QBR, NPI", words, opened)}</p>, root); }); });
afterEach(() => { act(() => { dismissHoverCard(); render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove(); opened.mockReset(); vi.useRealTimers(); });
const marks = () => [...root.querySelectorAll<HTMLElement>(".mini-word")];
const card = () => document.querySelector<HTMLElement>(".mini-hovercard");

it("marks a word once, and only one that is explained, and the text stays as it was", () => {
  expect(marks().map((m) => m.textContent)).toEqual(["NPI"]);
  expect(root.textContent).toBe("The NPI and the QBR, NPI");
});
it("says what it means and who wrote that, when the pointer rests on it", () => {
  act(() => { marks()[0].dispatchEvent(new Event("pointerenter")); });
  act(() => { vi.advanceTimersByTime(HOVER_OPEN_MS); });
  expect([...(card()?.children ?? [])].map((c) => c.textContent)).toEqual(["NPI", "New product introduction", "Ben via Claude"]);
  expect(marks()[0].getAttribute("aria-describedby")).toBe(card()?.id);
});
it("opens with a press, Enter or Space, and not while text is being selected", () => {
  const key = (k: string) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); act(() => { marks()[0].dispatchEvent(e); }); return e.defaultPrevented; };
  expect([marks()[0].getAttribute("role"), marks()[0].tabIndex]).toEqual(["button", 0]);
  act(() => { marks()[0].click(); });
  expect([key("Enter"), key(" "), key("a"), opened.mock.calls.length]).toEqual([true, true, false, 3]);
  expect(opened.mock.calls[0][0]).toBe(words[0]);
  vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "NPI and" } as Selection);
  act(() => { marks()[0].click(); });
  expect(opened).toHaveBeenCalledTimes(3);
  vi.restoreAllMocks();
});
it("keeps an app's marks up to date: marks what the app's source says now, and draws plain text without one", async () => {
  let heard: ((w: readonly KnownWord[]) => unknown) | undefined;
  const open = vi.fn(), stop = vi.fn();
  const source: WordSource = { list: () => [], onChange: (fn) => { heard = fn; return stop; }, open };
  const Said = ({ from }: { from?: WordSource }) => { const mark = useTeamWords(from); return <p>{mark("The NPI is late")}</p>; };
  const box = document.createElement("div"); document.body.append(box);
  await act(() => render(<Said from={source} />, box));
  expect(box.querySelector(".mini-word")).toBeNull();
  await act(() => { heard?.([{ id: "w:1", word: "NPI", means: "New product introduction" }]); });
  const word = box.querySelector<HTMLElement>(".mini-word");
  expect(word?.textContent).toBe("NPI");
  await act(() => word?.click());
  expect(open).toHaveBeenCalledWith("NPI");
  await act(() => render(<Said />, box));
  expect(stop).toHaveBeenCalled();
  expect(box.innerHTML).toBe("<p>The NPI is late</p>");
  render(null, box); box.remove();
});
