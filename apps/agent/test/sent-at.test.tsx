// @vitest-environment happy-dom
// Your message says when you sent it: a relative time, with the exact time on hover.
import { render } from "preact";
import { describe, expect, it } from "vitest";
import { SentAt, exactTime } from "../src/ui/SentAt";

describe("sent at", () => {
  it("shows a relative time with the exact time as its title", () => {
    const root = document.createElement("div");
    const now = Date.UTC(2026, 11, 17, 14, 30);
    render(<SentAt at={now - 5 * 60_000} now={now} />, root);
    const t = root.querySelector("time")!;
    expect(t.textContent).toBe("5 min ago");
    expect(t.getAttribute("title")).toBe(exactTime(now - 5 * 60_000));
    expect(t.getAttribute("datetime")).toBe(new Date(now - 5 * 60_000).toISOString());
  });

  it("shows nothing for a message with no time", () => {
    const root = document.createElement("div");
    render(<SentAt at={0} />, root);
    expect(root.innerHTML).toBe("");
  });
});
