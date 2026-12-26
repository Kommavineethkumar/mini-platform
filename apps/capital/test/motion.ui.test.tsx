// @vitest-environment happy-dom
// What moves in Capital beside its lists (src/motion.ts): folds in the history, a field a press filled in, an hour that was closed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {} } }));
import type { Row } from "../src/core";
import { HistoryList } from "../src/HistoryList";
import { ItemRow } from "../src/ItemRow";
import { useFilledIn } from "../src/motion";

const el = document.body.appendChild(document.createElement("div"));
let played: string[] = [];
const animate = HTMLElement.prototype.animate, rect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown) { played.push(`${this.className}${JSON.stringify(frames).includes("translate(0px, ") ? " slides" : ""}`); return { cancel() {}, finish() {}, effect: null, onfinish: null, oncancel: null } as unknown as Animation; };
  // Everything stands 4 px under what comes before it in the document.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const y = [...document.querySelectorAll("*")].indexOf(this) * 4;
    return { x: 0, y, left: 0, top: y, right: 100, bottom: y + 4, width: 100, height: 4 } as DOMRect;
  };
  document.documentElement.removeAttribute("data-motion"); document.documentElement.removeAttribute("data-motion-off");
});
afterEach(() => { act(() => render(null, el)); HTMLElement.prototype.animate = animate; HTMLElement.prototype.getBoundingClientRect = rect; });
const press = (name: string) => act(() => { ([...el.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) as HTMLElement).click(); });
const typeKey = () => { const box = el.appendChild(document.createElement("textarea")); box.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })); box.remove(); };

const hours: Row[] = ["2026-12-17", "2026-12-16", "2026-12-15", "2026-12-14"].map((date, i) => ({ id: `h${i}`, date, startTime: "09:00", intention: `Hour ${i}`, category: "Learning", status: "completed" }));
const history = () => act(() => render(<HistoryList hours={hours} today="2026-12-17" change={(h, close) => <section class="form"><button type="button" onClick={close}>Cancel {String(h.id)}</button></section>} />, el));

describe("a day in the history", () => {
  it("drops its hours in, and the days under it make room; closed, they come back up", () => {
    history();
    expect(played).toEqual([]);
    press("Expand Yesterday");
    expect(played.filter((p) => p === "ch-hist-group slides")).toHaveLength(2);
    expect(el.textContent).toContain("Hour 1");
    played = [];
    press("Collapse Yesterday");
    expect(played.filter((p) => p === "ch-hist-group slides")).toHaveLength(2);
    expect(el.textContent).not.toContain("Hour 1");
  });
  it("puts the form of an hour in its place the same way", () => {
    history();
    press("Change Hour 0");
    expect(played).toContain("form");
    expect(el.querySelectorAll(".form")).toHaveLength(1);
  });
  it("does not move while someone types in the search", () => {
    history();
    const box = el.querySelector("input") as HTMLInputElement;
    act(() => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true })); box.value = "hour"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(el.textContent).toContain("Hour 3");
    expect(played).toEqual([]);
  });
});

describe("a field that a press filled in", () => {
  function Form() { const filled = useFilledIn(); return <><input id="time" class="time" /><button type="button" onClick={() => filled("#time")}>Plan here</button></>; }
  it("lights up once for each press, and never as the page opens", () => {
    act(() => render(<Form />, el));
    expect(played).toEqual([]);
    press("Plan here"); press("Plan here");
    expect(played).toEqual(["time", "time"]);
  });
});

describe("an hour that is closed", () => {
  const draw = (state: string) => act(() => render(<ItemRow editing={false} state={state} class="cap-row"><div class="row-main">{state}</div></ItemRow>, el));
  it("settles its words after a press, and is simply closed when it was done elsewhere", () => {
    typeKey(); draw("planned"); draw("completed");
    expect(played).toEqual([]);
    draw("planned"); document.body.click(); draw("completed");
    expect(played).toEqual(["row-main"]);
  });
});
