// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { PromoteDialog, TITLE_SOFT_LIMIT } from "../src/PromoteDialog";

it("counts title characters, warns past the soft limit and focuses the title", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<PromoteDialog title="Ship it" onClose={vi.fn()} onShare={vi.fn()} />, root));
    const input = root.querySelector("input");
    const count = root.querySelector("#share-title-count");
    if (!input || !count) throw new Error("Missing title or count");
    expect(document.activeElement).toBe(input);
    expect(count.textContent).toBe(`7 of ${TITLE_SOFT_LIMIT} characters`);
    await act(() => {
      input.value = "x".repeat(TITLE_SOFT_LIMIT + 1);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(count.getAttribute("data-over")).toBe("true");
    expect(count.textContent).toContain("Shorter titles read better");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
