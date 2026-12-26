// @vitest-environment happy-dom
// The file list put away in a wide window (src/fileList.ts): it stays away the next time, a narrow window keeps its own ways, and a
// press made before the kept choice was read is the one that counts.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LIST_AWAY_KEY, type ListKv, useFileList, useListSlides } from "../src/fileList";

let root: HTMLDivElement, kept: Map<string, unknown>, moved: string[] = [];
const animate = HTMLElement.prototype.animate, wide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
const kv: ListKv = { get: async (k) => kept.get(k), set: async (k, v) => { kept.set(k, v); } };
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  kept = new Map();
  moved = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown) { moved.push(`${this.tagName} ${(frames as { transform?: string }[])[0]?.transform}`); return { cancel() {} } as unknown as Animation; };
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 232 });
});
afterEach(() => { act(() => render(null, root)); root.remove(); HTMLElement.prototype.animate = animate; if (wide) Object.defineProperty(HTMLElement.prototype, "offsetWidth", wide); vi.restoreAllMocks(); });

function Win({ compact = false, store = kv }: { compact?: boolean; store?: ListKv | null }) {
  const list = useRef<HTMLElement>(null), file = useRef<HTMLElement>(null), { shown, toggle } = useFileList(compact, store);
  useListSlides(list, file, shown, compact);
  return <>{shown && <aside ref={list} />}<main ref={file}><button type="button" onClick={toggle} /></main></>;
}
const draw = (p: Parameters<typeof Win>[0] = {}) => act(async () => { render(<Win {...p} />, root); });
const press = () => act(async () => { root.querySelector("button")?.click(); });
const list = () => !!root.querySelector("aside");

it("goes and comes with its button, and the file comes a short part of the way over to the room", async () => {
  await draw();
  expect(list()).toBe(true);
  expect(moved).toEqual([]);
  await press();
  expect(list()).toBe(false);
  expect(moved).toEqual(["MAIN translateX(24px)"]);
  await press();
  expect(list()).toBe(true);
  expect(moved.slice(1, 2)).toEqual(["MAIN translateX(-24px)"]);
  expect(kept.get(LIST_AWAY_KEY)).toBe(false);
});

it("stays away in the next Editor, where nothing moves by itself", async () => {
  await draw();
  await press();
  expect(kept.get(LIST_AWAY_KEY)).toBe(true);
  await act(async () => { render(null, root); });
  const now = performance.now();
  vi.spyOn(performance, "now").mockReturnValue(now + 60_000);
  moved = [];
  await draw();
  await act(async () => { await new Promise((r) => { setTimeout(r); }); });
  expect(list()).toBe(false);
  expect(moved).toEqual([]);
});

it("a narrow window starts without the list, keeps nothing, and a wide one again shows what was chosen there", async () => {
  await draw({ compact: true });
  expect(list()).toBe(false);
  await press();
  expect(list()).toBe(true);
  expect(kept.size).toBe(0);
  await draw({ compact: false });
  expect(list()).toBe(true);
  await press();
  await draw({ compact: true });
  await draw({ compact: false });
  expect(list()).toBe(false);
});

it("a press before the kept choice is read counts, and storage that is taken away changes nothing on screen", async () => {
  let read: (v: unknown) => void = () => {};
  await draw({ store: { get: () => new Promise((r) => { read = r; }), set: () => { throw new Error("taken"); } } });
  await press();
  await press();
  await act(async () => { read(true); });
  expect(list()).toBe(true);
});
