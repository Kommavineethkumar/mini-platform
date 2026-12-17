// @vitest-environment happy-dom
// Quote in reply: the ⋯ menu on a message or an answer puts its text, as a quote, into the message box.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { MessageMenu, QUOTE_MAX, quoteText } from "../src/ui/MessageMenu";

describe("quote in reply", () => {
  it("quotes each line and leaves a line to write under", () => {
    expect(quoteText("one\n\ntwo")).toBe("> one\n>\n> two\n\n");
  });

  it("cuts a long message at a word", () => {
    const q = quoteText("word ".repeat(400));
    expect(q.length).toBeLessThan(QUOTE_MAX + 10);
    expect(q.trimEnd().endsWith("…")).toBe(true);
  });

  it("puts the quote into the message box from the menu", async () => {
    const set = vi.fn();
    const c = { state: { conv: { id: "x" } }, set } as never;
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => render(<MessageMenu c={c} itemId="i1" text="Hello there" what="answer" />, root));
    await act(() => { root.querySelector<HTMLButtonElement>("button")!.click(); });
    const item = Array.from(document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")).find((b) => b.textContent?.includes("Quote in reply"))!;
    expect(item).toBeTruthy();
    await act(() => { item.click(); });
    expect(set).toHaveBeenCalledWith({ prefill: { text: "> Hello there\n\n", n: 1 } });
  });
});
