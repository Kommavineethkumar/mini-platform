// @vitest-environment happy-dom
// A chat found by a search shows why it was found, when it was last used, and that it is archived.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ConvList } from "../src/ui/Chat";
import { foundWords } from "../src/ui/foundWords";
import type { Controller, UiState } from "../src/ui/controller";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const marked = () => [...root.querySelectorAll("mark")].map((m) => m.textContent);

it("marks each word searched for, whatever its case, and leaves the text as it was", async () => {
  await act(() => render(<p>{foundWords("Two Phone plans, and one plan (new)", "plan plans phone (new)")}</p>, root));
  expect(root.textContent).toBe("Two Phone plans, and one plan (new)");
  expect(marked()).toEqual(["Phone", "plans", "plan", "(new)"]);
  await act(() => render(<p>{foundWords("Two Phone plans", " ")}</p>, root));
  expect(root.textContent).toBe("Two Phone plans");
  expect(marked()).toEqual([]);
});

it("says when a found chat was last used, and which one is archived", async () => {
  const five = Date.now() - 5 * 60_000;
  const s = { convs: [{ id: "a", title: "Phone plans", updatedAt: five }, { id: "b", title: "Old bill", updatedAt: five, archived: true }], sessions: {}, runs: {}, showArchived: true,
    search: { query: "phone", scopeKey: "a\nb", hits: [{ id: "a", title: "Phone plans" }, { id: "b", title: "Old bill", excerpt: "the phone bill" }] } } as unknown as UiState;
  const c = { mini: {}, get state() { return s; }, runSearch: async () => undefined } as unknown as Controller;
  await act(() => render(<ConvList c={c} s={s} />, root));
  const box = root.querySelector<HTMLInputElement>('[aria-label="Search chats"]');
  await act(() => { if (box) { box.value = "phone"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect([...root.querySelectorAll(".hit .status")].map((n) => n.textContent)).toEqual(["5m5 min ago", "Archived · 5m5 min ago"]);
  // Seen short, heard whole.
  expect([...root.querySelectorAll(".hit .status [aria-hidden]")].map((n) => n.textContent)).toEqual(["5m", "5m"]);
  expect([...root.querySelectorAll(".hit .t")].map((n) => n.textContent)).toEqual(["Phone plans", "Old bill"]);
  expect(marked()).toEqual(["Phone", "phone"]);
});
