// @vitest-environment happy-dom
// What moves in Flashcards beside its lists (src/motion.tsx): it answers a press, and what comes by itself does not pop.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { typed: () => ({ call: async () => ({}) }), on: () => () => {} } }));
import { TryCard } from "../src/FirstDeck";
import { AgainCount } from "../src/motion";
import { Choices } from "../src/roundParts";

const el = document.body.appendChild(document.createElement("div"));
let played: string[] = [];
const animate = HTMLElement.prototype.animate, rect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown) { played.push(`${this.className}${JSON.stringify(frames).includes("translate(0px, ") ? " slides" : ""}`); return { cancel() {}, finish() {}, effect: null, onfinish: null, oncancel: null } as unknown as Animation; };
  // Everything stands 20 px under what comes before it in the document.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const y = [...document.querySelectorAll("*")].indexOf(this) * 20;
    return { x: 0, y, left: 0, top: y, right: 100, bottom: y + 20, width: 100, height: 20 } as DOMRect;
  };
  document.documentElement.removeAttribute("data-motion"); document.documentElement.removeAttribute("data-motion-off");
});
afterEach(() => { act(() => render(null, el)); HTMLElement.prototype.animate = animate; HTMLElement.prototype.getBoundingClientRect = rect; });
const press = () => document.body.click();
const typeKey = () => { const box = el.appendChild(document.createElement("textarea")); box.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })); box.remove(); };
const text = () => el.textContent;

describe("the first card, before there is a deck", () => {
  it("drops the answer in under the question, which moves up for it, and takes the keyboard there at once", async () => {
    await act(async () => render(<TryCard onGoOn={async () => {}} />, el));
    expect(played).toEqual([]);
    await act(async () => (el.querySelector("button") as HTMLElement).click());
    expect(played.filter((p) => p.startsWith("side answer"))).toHaveLength(1);
    expect(document.activeElement?.className).toBe("side answer");
  });
});

describe("cards put back to be seen again", () => {
  const draw = (n: number) => act(() => render(<>{n > 0 && <AgainCount n={n} />}</>, el));
  it("fades in with the first one, rolls with the next, and always says the number whole", () => {
    draw(0); press(); draw(1);
    expect(played).toEqual(["muted num"]);
    expect(text()).toBe("1 to see again");
    played = [];
    draw(2);
    expect(played).toHaveLength(1);
    expect(text()).toBe("2 to see again");
  });
  it("is simply there with motion off", () => {
    document.documentElement.setAttribute("data-motion", "reduced"); document.documentElement.setAttribute("data-motion-off", "");
    draw(0); press(); draw(1); draw(2);
    expect(played).toEqual([]);
    expect(text()).toBe("2 to see again");
  });
});

describe("the right answer in a round", () => {
  const card = { front: "dos", choices: ["one", "two"], right: 1 } as unknown as Parameters<typeof Choices>[0]["card"];
  const draw = (shown: boolean) => act(() => render(<Choices at="a" card={card} pick={0} shown={shown} still={false} onChoose={() => {}} />, el));
  const asked = () => el.querySelector("fieldset")?.hasAttribute("data-asked");
  it("pops its tick for whoever pressed, and only fades for the others", () => {
    typeKey(); draw(false); draw(true);
    expect(asked()).toBe(false);
    draw(false); press(); draw(true);
    expect(asked()).toBe(true);
    // Drawn again later, it is still the answer that was asked for.
    typeKey(); draw(true);
    expect(asked()).toBe(true);
    expect(el.querySelector("[data-right]")?.textContent).toContain("Right answer");
  });
});
