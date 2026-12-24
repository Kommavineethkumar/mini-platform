// @vitest-environment happy-dom
// What a press replaces in a sheet or a panel (src/motion.ts), and what the lists of Shared files and Space follow.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSwapped } from "../src/motion";
import { PicturesGrid } from "../src/previews/PicturesGrid";

let el: HTMLDivElement;
let played: string[] = [];
const animate = HTMLElement.prototype.animate;
beforeEach(() => {
  el = document.body.appendChild(document.createElement("div"));
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement) { played.push(this.className); return { cancel() {}, onfinish: null, oncancel: null } as unknown as Animation; };
});
afterEach(() => { act(() => render(null, el)); el.remove(); HTMLElement.prototype.animate = animate; vi.restoreAllMocks(); });
const press = () => act(() => document.body.click());
const draw = (node: Parameters<typeof render>[0]) => act(() => render(node, el));

function Whole({ way }: { way: string }) {
  const box = useRef<HTMLDivElement>(null);
  useSwapped(box, way);
  return <div ref={box} class="whole">{way}</div>;
}
function Beside({ way }: { way: string }) {
  const ways = useRef<HTMLDivElement>(null);
  useSwapped(ways, way, ":not(.ways)");
  return <div><div ref={ways} class="ways" /><p class="a">{way}</p><div class="b"><i class="deep" /></div></div>;
}

describe("what a press replaced", () => {
  it("settles once for each press, and never as it first shows", () => {
    press();
    draw(<Whole way="kind" />);
    expect(played).toEqual([]);
    draw(<Whole way="month" />);
    draw(<Whole way="month" />);
    expect(played).toEqual(["whole"]);
  });
  it("settles what stands beside the choice, and leaves the choice alone", () => {
    draw(<Beside way="kind" />);
    press();
    draw(<Beside way="month" />);
    expect(played).toEqual(["a", "b"]);
  });
  it("stays still for a change that came by itself", () => {
    draw(<Whole way="kind" />);
    press();
    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now + 60_000);
    draw(<Whole way="month" />);
    expect(played).toEqual([]);
  });
});

it("a picture carries its path, so the grid's tiles can be followed as the rows of the list are", () => {
  const entries = ["a.png", "b.png"].map((name) => ({ name, path: `Trip/${name}`, kind: "file", size: 9 }) as never);
  draw(<PicturesGrid entries={entries} selection={null} listRef={{ current: null }} onOpen={() => {}} />);
  expect([...el.querySelectorAll<HTMLElement>("li")].map((li) => li.dataset.flipKey)).toEqual(["Trip/a.png", "Trip/b.png"]);
});
