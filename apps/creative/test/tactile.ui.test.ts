// @vitest-environment happy-dom
// Cards you can pick up (Labs, tactile.ts): picking a card up draws a picture of it over the page in place of the
// browser's own, letting go hides the real card until the picture reaches it, and putting it down shows it again.
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: { settings: {}, on: () => () => {} } }));
import { drop, holding, landOn, letGo, pickUp } from "../src/tactile";

function board() {
  document.body.innerHTML = `<main class="creative-app tactile"><section class="lane" data-lane="a"><ul><li class="card dragging" id="c1" data-card="c1" tabindex="0" draggable="true" style="--rest: .5deg"><span id="inner">An idea</span></li></ul></section></main>`;
  const card = document.getElementById("c1") as HTMLElement;
  card.getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 80, right: 210, bottom: 100, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;
  return card;
}

function dragStart(): { e: DragEvent; images: unknown[] } {
  const images: unknown[] = [];
  const e = { clientX: 60, clientY: 30, dataTransfer: { setDragImage: (img: unknown) => images.push(img) } } as unknown as DragEvent;
  return { e, images };
}

afterEach(() => { drop(); document.body.innerHTML = ""; });

describe("the card in the hand", () => {
  it("is a picture of the card over the page, with nothing in it that can take focus or clash by id", () => {
    const card = board();
    const { e, images } = dragStart();
    expect(pickUp(card, "c1", e)).toBe(true);
    expect(holding()).toBe(true);
    expect(images).toHaveLength(1);
    const layer = document.querySelector(".creative-app > .tactile-layer");
    expect(layer?.getAttribute("aria-hidden")).toBe("true");
    const ghost = layer?.querySelector<HTMLElement>(".tactile-ghost");
    expect(ghost).toBeTruthy();
    expect(ghost?.hasAttribute("inert")).toBe(true);
    expect(ghost?.querySelector("[id]")).toBeNull();
    expect(ghost?.id).toBe("");
    expect(ghost?.classList.contains("dragging")).toBe(false);
    expect(layer?.querySelector(".tactile-shade")).toBeTruthy();
    expect(ghost?.style.transformOrigin).toBe("50px 10px");
  });
  it("hides the real card once let go, and shows it again when put down", () => {
    const card = board();
    pickUp(card, "c1", dragStart().e);
    landOn({ lane: "a" });
    letGo();
    expect(card.hasAttribute("data-tactile-away")).toBe(true);
    drop();
    expect(card.hasAttribute("data-tactile-away")).toBe(false);
    expect(document.querySelector(".tactile-layer")).toBeNull();
    expect(holding()).toBe(false);
  });
  it("does nothing outside a session's board", () => {
    document.body.innerHTML = `<li class="card" data-card="c2"></li>`;
    const card = document.querySelector<HTMLElement>("li") as HTMLElement;
    expect(pickUp(card, "c2", dragStart().e)).toBe(false);
    expect(holding()).toBe(false);
  });
});
