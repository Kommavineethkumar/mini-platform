// @vitest-environment happy-dom
// The pen and the sheet in a real DOM. There is no layout here, so lines have no width: what is looked at is what is
// held back, what takes input, and that the field a person types in stays the same field.
import { applyMotion } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ComponentDef, createLiveSurface, DrawnSheet, type LiveSurface, Surface, useDrawnSheet, type WholeSurface } from "./index";

const FORM: WholeSurface = {
  title: "Trip", dataModel: { to: "" },
  components: [
    { id: "root", component: "Column", children: ["lead", "to", "go"] },
    { id: "lead", component: "Text", text: "Two stops" },
    { id: "to", component: "TextField", value: { "@path": "/to" }, label: "Where to" },
    { id: "go", component: "Button", label: "Book it", action: { event: { name: "book", context: { to: { "@path": "/to" } } } } },
  ] as ComponentDef[],
};
const json = JSON.stringify(FORM);
const upTo = (words: string) => json.slice(0, json.indexOf(words) + words.length);

let host: HTMLElement;
let frames: FrameRequestCallback[] = [];
let time = 0;
/** Run animation frames, 16 ms each. */
const run = (n = 40) => act(() => {
  for (let i = 0; i < n; i++) {
    const now = frames;
    frames = [];
    time += 16;
    for (const f of now) f(time);
  }
});
beforeEach(() => {
  frames = [];
  time = performance.now();
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames[id - 1] = () => undefined; });
  applyMotion("full");
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => render(null, host));
  host.remove();
  applyMotion("system");
  vi.unstubAllGlobals();
});

const pressed = vi.fn();
function Sheet({ live }: { live: LiveSurface }) {
  const sheet = useDrawnSheet();
  return <DrawnSheet sheet={sheet} ended={live.phase === "checked" || live.phase === "stopped"} turn><Surface store={live} surfaceId="s" onDrawn={sheet.onDrawn} onAction={pressed} /></DrawnSheet>;
}
function draw(text: string) {
  const live = createLiveSurface();
  live.write(text);
  const again = () => act(() => render(<Sheet live={live} />, host));
  live.subscribe(() => again());
  again();
  pressed.mockClear();
  return live;
}
const input = () => host.querySelector("input") as HTMLInputElement;
const pens = () => [...host.querySelectorAll("[data-pen]")].map((e) => e.getAttribute("data-pen"));

describe("the pen", () => {
  it("holds back what it has not come to, and lets go of what it has drawn", () => {
    draw(upTo("Two stops"));
    expect(pens()).toEqual(["wait"]);
    run();
    expect(host.querySelector("p")?.getAttribute("data-pen")).toBe("on");
    expect(host.querySelector(".genui-pen")?.hasAttribute("data-on")).toBe(true);
  });

  it("lets a field take input once its part is whole, and no button before the surface is checked", () => {
    const live = draw(upTo('"Where to"'));
    const part = (id: string) => host.querySelector(`[data-part="${id}"]`) as HTMLElement & { inert: boolean };
    expect(part("to").inert).toBe(true);
    act(() => live.write(json.slice(upTo('"Where to"').length)));
    expect(part("to").inert).toBe(false);
    const button = host.querySelector("button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    button.disabled = false;
    act(() => button.click());
    expect(pressed).not.toHaveBeenCalled();
    act(() => live.finish(FORM));
    act(() => (host.querySelector("button") as HTMLButtonElement).click());
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("keeps the field, its words and the keyboard through to the end", () => {
    const live = draw(upTo('"Where to"}'));
    run();
    const field = input();
    field.focus();
    act(() => { field.value = "Lyon"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => live.write(json.slice(upTo('"Where to"}').length)));
    act(() => live.finish(FORM));
    run(120);
    expect(input()).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("Lyon");
    act(() => (host.querySelector("button") as HTMLButtonElement).click());
    expect(pressed.mock.calls[0][0].action.context).toEqual({ to: "Lyon" });
  });

  it("leaves nothing behind: no element held back, no fixed height, and it points at the first empty field", () => {
    const live = draw(json);
    act(() => live.finish(FORM));
    run(120);
    expect(pens()).toEqual([]);
    expect((host.querySelector(".genui-sheet") as HTMLElement).style.height).toBe("");
    expect(input().hasAttribute("data-pen-turn")).toBe(true);
    expect(document.activeElement).not.toBe(input());
    act(() => input().focus());
    expect(input().hasAttribute("data-pen-turn")).toBe(false);
    expect(frames).toEqual([]);
  });

  it("gives the keyboard back when a late outermost part moves the field", () => {
    const [root, ...rest] = FORM.components;
    const live = createLiveSurface();
    live.write(`{"components":${JSON.stringify([rest[1]]).slice(0, -1)}`);
    const again = () => act(() => render(<Sheet live={live} />, host));
    live.subscribe(again);
    again();
    run();
    input().focus();
    const card = { id: "root", component: "Card", child: "col" }, col = { ...root, id: "col" };
    act(() => live.write(`,${JSON.stringify([rest[0], rest[2], card, col]).slice(1)}}`));
    expect(input().isConnected).toBe(true);
    expect(document.activeElement).toBe(input());
  });

  it("draws nothing without movement: a part comes when it is whole", () => {
    applyMotion("reduced");
    const live = draw(upTo("Two st"));
    expect(host.querySelector("p")?.getAttribute("data-pen")).toBe("out");
    expect(host.querySelector(".genui-pen")?.hasAttribute("data-on")).toBe(false);
    act(() => live.write(json.slice(upTo("Two st").length)));
    expect(pens().every((p) => p === "in")).toBe(true);
    expect(frames).toEqual([]);
    act(() => live.finish(FORM));
    expect(input().hasAttribute("data-pen-turn")).toBe(false);
  });

  it("puts everything back when it is taken away in the middle", () => {
    draw(upTo('"Where to"'));
    run(3);
    const p = host.querySelector("p") as HTMLElement;
    act(() => render(null, host));
    expect(p.hasAttribute("data-pen")).toBe(false);
    expect(frames.length).toBeLessThanOrEqual(1);
  });
});
