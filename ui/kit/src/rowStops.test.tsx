// @vitest-environment happy-dom
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { moveRows, useRowStops } from "./rowStops";

let host: HTMLElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
afterEach(() => { act(() => render(null, host)); host.remove(); });

function Rows({ names }: { names: string[] }) {
  const box = useRef<HTMLDivElement>(null);
  useRowStops(box);
  return <div ref={box} role="toolbar" onKeyDown={moveRows}><ul>{names.map((n) => <li key={n}>
    <button type="button" data-col="name" id={n}>{n}</button>
    <button type="button" data-off="" id={`${n}-old`}>Earlier</button>
    <button type="button" data-col="more" id={`${n}-more`}>More</button>
  </li>)}</ul></div>;
}
const show = (names: string[]) => act(() => render(<Rows names={names} />, host));
const at = (id: string) => document.getElementById(id) as HTMLButtonElement;
const stops = () => [...host.querySelectorAll("button")].filter((b) => b.tabIndex === 0).map((b) => b.id);
const press = (key: string) => {
  // happy-dom lays nothing out, so every row has to say that it shows.
  for (const li of host.querySelectorAll("li")) li.getClientRects = () => [{}] as unknown as DOMRectList;
  document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
};

describe("rows as one stop for Tab", () => {
  it("goes through the buttons of the first row only, and leaves out one marked data-off", () => {
    show(["a", "b"]);
    expect(stops()).toEqual(["a", "a-more"]);
  });

  it("comes back to the row the keyboard was on last", () => {
    show(["a", "b"]);
    at("b").focus();
    expect(stops()).toEqual(["b", "b-more"]);
  });

  it("goes to the same control of another row with the arrow keys, Home and End", () => {
    show(["a", "b", "c"]);
    at("a-more").focus();
    press("ArrowDown");
    expect(document.activeElement?.id).toBe("b-more");
    press("End");
    expect(document.activeElement?.id).toBe("c-more");
    press("Home");
    expect(document.activeElement?.id).toBe("a-more");
  });
});
