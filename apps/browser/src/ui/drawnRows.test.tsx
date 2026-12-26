// History and Bookmarks draw the rows in sight, not every row of a long list for each letter typed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { FIRST_ROWS, useDrawnRows } from "./drawnRows";

const PAGE_PX = 800, ROW_PX = 34;
let root: HTMLElement, renders = 0;
const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) });

function Page({ total, view = "", atLeast }: { total: number; view?: string; atLeast?: number }) {
  const { drawn, rest } = useDrawnRows(total, view, atLeast);
  renders += drawn;
  return <div class="int">{Array.from({ length: drawn }, (_, i) => <p key={i} />)}{rest}</div>;
}
const show = (props: Parameters<typeof Page>[0]) => act(() => { render(<Page {...props} />, root); });
const page = () => { const el = root.querySelector<HTMLElement>(".int"); if (!el) throw new Error("no page"); return el; };
const rows = () => root.querySelectorAll("p").length;
const room = () => Number.parseInt(root.querySelector<HTMLElement>("[aria-hidden]")?.style.height ?? "0", 10);
const scrollTo = (top: number) => act(() => { page().scrollTop = top; page().dispatchEvent(new Event("scroll")); });

beforeEach(() => {
  renders = 0;
  root = document.createElement("div");
  document.body.append(root);
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(PAGE_PX);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("int") ? box(0, PAGE_PX) : box(rows() * ROW_PX - page().scrollTop, room());
  });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("useDrawnRows", () => {
  it("draws a first part of a long list and keeps the room of the rest", () => {
    show({ total: 400 });
    expect(rows()).toBe(FIRST_ROWS);
    expect(room()).toBe((400 - FIRST_ROWS) * ROW_PX);
  });

  it("starts each search with that part again, so a letter typed never draws the whole list", () => {
    show({ total: 400 });
    scrollTo(400 * ROW_PX);
    expect(rows()).toBe(400);
    scrollTo(0);
    renders = 0;
    for (const view of ["w", "wi", "win"]) show({ total: 400, view });
    expect(renders).toBe(3 * FIRST_ROWS);
  });

  it("draws rows before they are reached, and keeps them", () => {
    show({ total: 400 });
    scrollTo(20 * ROW_PX);
    const near = rows();
    expect(near * ROW_PX).toBeGreaterThan(20 * ROW_PX + PAGE_PX + 500);
    expect(near).toBeLessThan(150);
    scrollTo(0);
    expect(rows()).toBe(near);
  });

  it("shows the end at once after a jump to it, with no room left over", () => {
    show({ total: 400 });
    const kept = root.querySelector("[aria-hidden]");
    scrollTo(400 * ROW_PX - PAGE_PX);
    expect(rows()).toBe(400);
    expect(room()).toBe(0);
    // Taking the room away before its rows are there would make the page shorter for a moment, and it would jump back up.
    expect(kept).not.toBeNull();
    expect(root.querySelector("[aria-hidden]")).toBe(kept);
  });

  it("draws as far as a row that has to be there", () => {
    show({ total: 400, atLeast: 201 });
    expect(rows()).toBe(201);
  });

  it("draws a short list whole, and every row where nothing can be measured", () => {
    show({ total: 12 });
    expect(rows()).toBe(12);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(0);
    show({ total: 400, view: "other" });
    expect(rows()).toBe(400);
  });
});
