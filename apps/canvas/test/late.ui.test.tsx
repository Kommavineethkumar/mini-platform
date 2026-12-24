// @vitest-environment happy-dom
// Code fetched when it is first used (late.tsx): once, then there at once; and a plain line with Try again when it cannot be loaded.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { late, lateView, lateWords } from "../src/late";

const el = document.createElement("div");
document.body.append(el);
afterEach(() => { render(null, el); });
const press = async (name: string) => { await act(async () => { [...el.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)?.click(); }); };

describe("late", () => {
  it("fetches once for everyone who asks, and again after a failure", async () => {
    const from = vi.fn().mockRejectedValueOnce(new Error("gone")).mockResolvedValue("part");
    const part = late<string>(from);
    await expect(part.load()).rejects.toThrow("gone");
    expect(part.now).toBeUndefined();
    expect(await Promise.all([part.load(), part.load()])).toEqual(["part", "part"]);
    expect(await part.load()).toBe("part");
    expect([from.mock.calls.length, part.now]).toEqual([2, "part"]);
  });
});

describe("lateView", () => {
  const Part = ({ name }: { name: string; close(): void }) => <p>{name} is open</p>;

  it("shows nothing for the moment it takes, then the part, and the next one at once", async () => {
    const View = lateView("Presenting", async () => Part, (p: { name: string; close(): void }) => p.close());
    act(() => { render(<View name="One" close={() => {}} />, el); });
    expect(el.textContent).toBe("");
    await vi.waitFor(() => expect(el.textContent).toBe("One is open"));
    render(null, el);
    act(() => { render(<View name="Two" close={() => {}} />, el); });
    expect(el.textContent).toBe("Two is open");
  });

  it("says so when it cannot be loaded, and Try again brings it", async () => {
    const from = vi.fn().mockRejectedValueOnce(new Error("no")).mockRejectedValueOnce(new Error("no")).mockResolvedValue(Part), close = vi.fn();
    const View = lateView("Presenting", from, (p: { name: string; close(): void }) => p.close());
    act(() => { render(<View name="One" close={close} />, el); });
    await vi.waitFor(() => expect(el.querySelector('[role="alert"]')?.textContent).toContain(lateWords("Presenting", 1)));
    expect(el.textContent).not.toContain("no ");
    await press("Try again");
    await vi.waitFor(() => expect(el.textContent).toContain(lateWords("Presenting", 2)));
    await press("Close");
    expect(close).toHaveBeenCalledTimes(1);
    await press("Try again");
    await vi.waitFor(() => expect(el.textContent).toBe("One is open"));
  });
});
