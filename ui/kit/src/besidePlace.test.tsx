// @vitest-environment happy-dom
// Opening a row beside a long list, and closing it, leaves the list where it was on screen though another element scrolls it.
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBesidePlace } from "./besidePlace";

const ROW = 40, HEAD = 100, HEIGHT = 400;
const root = document.body.appendChild(document.createElement("div"));
function Page({ open }: { open: string | null }) {
  const page = useRef<HTMLElement>(null);
  useBesidePlace(page, ".list", open);
  return <main ref={page} data-open={open ? "" : undefined}><div class="list">{Array.from({ length: 100 }, (_, i) => <li key={i} data-id={`r${i}`} />)}</div>{open && <aside />}</main>;
}
const page = () => root.querySelector("main") as HTMLElement, list = () => root.querySelector(".list") as HTMLElement;
const scroller = () => ("open" in page().dataset ? list() : page());
const show = (open: string | null) => act(() => render(<Page open={open} />, root));
const y = (id: string) => (root.querySelector(`[data-id=${id}]`) as HTMLElement).getBoundingClientRect().top;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(HEIGHT);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const i = Number(this.dataset.id?.slice(1) ?? Number.NaN);
    return { top: Number.isNaN(i) ? 0 : HEAD + i * ROW - scroller().scrollTop } as DOMRect;
  });
});
afterEach(() => { act(() => render(null, root)); vi.restoreAllMocks(); });

it("keeps the opened row where it was, and the list where it was left when it is closed", async () => {
  await show(null);
  page().scrollTop = 2000;
  expect(y("r50")).toBe(100);
  await show("r50");
  expect(list().scrollTop).toBe(2000);
  expect(y("r50")).toBe(100);
  list().scrollTop = 2800; page().scrollTop = 0; // on to other rows, with the first still open
  await show("r60"); // another row beside the list moves nothing
  expect(list().scrollTop).toBe(2800);
  await show(null);
  expect(page().scrollTop).toBe(2800);
});

it("leaves a list at its top alone", async () => {
  await show(null); await show("r2");
  expect(list().scrollTop).toBe(0);
  await show(null);
  expect(page().scrollTop).toBe(0);
});
