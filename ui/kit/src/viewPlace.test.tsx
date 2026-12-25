// @vitest-environment happy-dom
// A long list narrowed by a search and given back: what was found starts at its first row, and the whole list is where it was left.
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { useViewPlace } from "./viewPlace";

const root = document.body.appendChild(document.createElement("div"));
function List({ view, filtered }: { view: string; filtered: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useViewPlace(box, view, filtered);
  return <div ref={box} class="box" />;
}
const box = () => root.querySelector(".box") as HTMLElement;
const show = (view: string, filtered: boolean) => act(() => render(<List view={view} filtered={filtered} />, root));
const scroll = (top: number) => act(() => { box().scrollTop = top; box().dispatchEvent(new Event("scroll")); });
afterEach(() => act(() => render(null, root)));

it("starts what was found at its first row and goes back to where the list was", async () => {
  await show("", false); await scroll(900);
  await show("a", true);
  expect(box().scrollTop).toBe(0);
  await scroll(120);
  await show("ab", true); // another search: its first row again
  expect(box().scrollTop).toBe(0);
  await scroll(40);
  await show("", false);
  expect(box().scrollTop).toBe(900);
});

it("leaves the list alone while nothing is left out", async () => {
  await show("", false); await scroll(300);
  await show("grouped", false);
  expect(box().scrollTop).toBe(300);
  await show("grouped", false);
  expect(box().scrollTop).toBe(300);
});
