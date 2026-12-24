// @vitest-environment happy-dom
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { laterPart, partsReady, SOON_MS } from "./laterPart";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); });
const settle = () => act(async () => { await Promise.resolve(); });

function Field({ title }: { title: string }) {
  const [words, setWords] = useState("");
  return <label>{title}<input value={words} onInput={(e) => setWords(e.currentTarget.value)} /></label>;
}

it("reads the part when it is first drawn, once, and keeps what is typed in it", async () => {
  const load = vi.fn(async () => Field), Later = laterPart(load, { waiting: <i>…</i> });
  expect(load).not.toHaveBeenCalled();
  act(() => render(<Later title="One" />, root));
  expect(root.innerHTML).toBe("<i>…</i>");
  await settle();
  const input = root.querySelector("input") as HTMLInputElement;
  act(() => { input.value = "typed"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => render(<Later title="Two" />, root));
  expect([root.textContent, root.querySelector("input") === input, input.value, load.mock.calls.length]).toEqual(["Two", true, "typed", 1]);
});

it("is drawn in the same turn once it was read", async () => {
  const Later = laterPart(async () => Field), Other = laterPart(async () => Field);
  await partsReady(Later, Other);
  act(() => render(<><Later title="One" /><Other title="Two" /></>, root));
  expect(root.textContent).toBe("OneTwo");
});

it("says that it could not be opened, and tries again on a press", async () => {
  let broken = true;
  const Later = laterPart(async () => { if (broken) throw new Error("gone"); return Field; });
  act(() => render(<Later title="One" />, root));
  await settle();
  expect(root.querySelector("[role=alert]")?.textContent).toContain("could not be opened");
  broken = false;
  act(() => root.querySelector("button")?.click());
  await settle();
  expect(root.textContent).toBe("One");
});

it("reads a soon part after the first screen, without being drawn", async () => {
  vi.useFakeTimers();
  const load = vi.fn(async () => Field);
  laterPart(load, { soon: true });
  vi.advanceTimersByTime(SOON_MS - 1);
  expect(load).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(SOON_MS + 1);
  expect(load).toHaveBeenCalledTimes(1);
});
