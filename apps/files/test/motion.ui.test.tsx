// @vitest-environment happy-dom
// What a press replaces in a sheet or a panel (src/motion.ts), and what the lists of Shared files and Space follow.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef, useState } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSwapped } from "../src/motion";
import { LeftOut, useLeftOut } from "../src/papers/PageCard";
import { PicturesGrid } from "../src/previews/PicturesGrid";
import type { Row } from "../src/zip/rows";
import { ZipList } from "../src/zip/ZipList";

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

describe("folders in a zip", () => {
  const rect = HTMLElement.prototype.getBoundingClientRect;
  afterEach(() => { HTMLElement.prototype.getBoundingClientRect = rect; });
  const file = (path: string, item: number): Row => ({ path, name: path.split("/").at(-1) ?? "", depth: path.split("/").length - 1, folder: false, item, under: [], size: 1, at: 1, of: 1 }) as unknown as Row;
  const folder = (path: string, open: boolean): Row => ({ path, name: path, depth: 0, folder: true, open, under: [0], size: 1, at: 1, of: 1 }) as unknown as Row;
  const items = Array.from({ length: 80 }, (_, i) => ({ path: String(i), entry: { mtime: 0 } }) as never);
  function Zip({ rows, inside }: { rows: (open: boolean) => Row[]; inside?: boolean }) {
    const box = useRef<HTMLDivElement>(null), [open, setOpen] = useState(!!inside);
    return <ZipList rows={rows(open)} items={items} ticked={new Set()} cursor={undefined} label="Zip" boxRef={box} top={{ current: 0 }} onCursor={() => {}} onTick={() => {}} onOpen={() => {}} onClear={() => {}} onToggle={() => setOpen(!open)} />;
  }
  const names = () => [...el.querySelectorAll<HTMLElement>("[role=treeitem]")].map((row) => row.title);
  const moved: string[] = [];
  beforeEach(() => {
    moved.length = 0;
    HTMLElement.prototype.animate = function (this: HTMLElement) { moved.push(this.title); return { cancel() {}, onfinish: null, oncancel: null } as unknown as Animation; };
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const y = names().indexOf(this.title) * 30;
      return { x: 0, y, left: 0, top: y, right: 100, bottom: y + 30, width: 100, height: 30 } as DOMRect;
    };
  });
  const rows = (open: boolean) => [folder("Trip", open), ...(open ? [file("Trip/a.txt", 0), file("Trip/b.txt", 1)] : []), file("Tripod.txt", 2)];
  const toggle = () => act(() => { el.querySelector<HTMLElement>("[role=treeitem]")?.click(); });
  it("open with their files dropping in and the rest sliding, and close with the rest coming back", () => {
    draw(<Zip rows={rows} />);
    toggle();
    expect(moved).toEqual(["Tripod.txt", "a.txt", "b.txt"]);
    moved.length = 0;
    toggle();
    expect(moved).toEqual(["Tripod.txt"]);
  });
  it("are simply open in a long zip, where not every row is on the page", () => {
    draw(<Zip rows={(open) => [...rows(open), ...Array.from({ length: 70 }, (_, i) => file(`z${i}`, i + 3))]} />);
    toggle();
    expect(moved).toEqual([]);
  });
});

it("the pages that are left out settle in with the first one, and not when they came by themselves", () => {
  const Out = ({ ids, still }: { ids: string[]; still?: boolean }) => <LeftOut motion={useLeftOut(ids, still)} label="Left out" title="Left out" says="" some={ids.length > 0}>{ids.map((id) => <li key={id} data-flip-key={id} />)}</LeftOut>;
  draw(<Out ids={[]} />);
  press();
  draw(<Out ids={["a"]} />);
  expect(played).toEqual(["papers-out"]);
  draw(<Out ids={[]} />);
  draw(<Out ids={["a"]} still />);
  expect(played).toEqual(["papers-out"]);
});
