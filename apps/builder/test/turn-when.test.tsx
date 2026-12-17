// @vitest-environment happy-dom
// Each change in the thread says when it was made.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Turn } from "../src/core/types";
import { Thread } from "../src/ui/Thread";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("When a change was made", () => {
  it("shows a short time under each change, with the full time on hover", async () => {
    const at = Date.now() - 5 * 60_000;
    const turns = [{ id: "t", at, ask: "Make it blue", sha: "s", status: "ok" } as unknown as Turn];
    await act(async () => { render(h(Thread, { turns, head: 0, onSend: vi.fn(), onStop: vi.fn() }), root); });
    const when = root.querySelector<HTMLTimeElement>(".bd-turn-when")!;
    expect(when.textContent).toMatch(/5/);
    expect(when.getAttribute("datetime")).toBe(new Date(at).toISOString());
    expect(when.title).not.toBe("");
  });
});
