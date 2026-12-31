// @vitest-environment happy-dom
// The sheet that sets up breakout groups (Labs), with nobody else here yet, with a few people and with more than the tables need.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BreakoutSetup } from "../src/BreakoutGroups";

const me = { id: "me", name: "Rico" };
const others = ["Ben", "Asha", "Kai", "Lee"].map((name) => ({ id: name.toLowerCase(), name }));
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const open = async (n: number) => {
  await act(() => render(<BreakoutSetup people={[me, ...others.slice(0, n)]} me={me} hueOf={() => undefined} topics={[]} onStart={vi.fn()} onClose={() => {}} />, root));
  return document.querySelector(".bo-hint")?.textContent ?? null;
};

describe("setting up breakout groups", () => {
  it("says that nobody else is here yet when alone, and says nothing of it once people are", async () => {
    expect(await open(0)).toBe("Nobody else is here yet. People who arrive later pick a table themselves.");
    await act(() => render(null, root));
    expect(await open(4)).toBeNull();
  });
});
