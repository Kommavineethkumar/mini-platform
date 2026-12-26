// @vitest-environment happy-dom
// Occasions (Labs, OccasionLights.tsx): a bulb per person on the lights, a flare when someone comes in, a ripple when the
// shared moment line shows a moment, the tag once a day, and the moment line taking Occasions' moments with Play off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pushMoment } from "../src/momentLine";
import { OccasionLights } from "../src/OccasionLights";
import { occasionOn, SOCKETS } from "../src/occasions";
import { PlayMoments } from "../src/PlayMore";

const fx = vi.hoisted(() => ({ level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 24, 12));
  fx.level = "full";
  localStorage.clear();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

const found = occasionOn({ year: 2026, month: 12, day: 24 });
if (!found) throw new Error("24 December should be the year's end");
const yearsEnd = found;
const lit = () => [...root.querySelectorAll<HTMLElement>(".occasion-bulb[data-lit]")];

describe("the lights", () => {
  it("light one bulb per person in their colour, mine in the accent", () => {
    act(() => render(<OccasionLights occasion={yearsEnd} here={["me", "ben"]} hues={[null, 3]} />, root));
    expect(root.querySelectorAll(".occasion-bulb")).toHaveLength(SOCKETS);
    expect(lit()).toHaveLength(2);
    expect(lit().filter((b) => b.dataset.me === "")).toHaveLength(1);
    expect(lit().filter((b) => b.dataset.peerHue === "3")).toHaveLength(1);
    expect(root.querySelector<HTMLElement>(".occasion-lights")?.dataset.tone).toBe("warm");
  });

  it("flare the bulb of someone who comes in, and ripple when a moment shows", () => {
    const view = (here: string[], hues: (number | null)[]) => act(() => render(<>
      <PlayMoments entries={[]} cards={0} here={here} hues={hues} veiled={false} ready base={false} />
      <OccasionLights occasion={yearsEnd} here={here} hues={hues} />
    </>, root));
    view(["me"], [null]);
    expect(root.querySelector(".occasion-bulb[data-flare]")).toBeNull();
    view(["me", "asha"], [null, 1]);
    expect(root.querySelectorAll(".occasion-bulb[data-flare]")).toHaveLength(1);
    expect(root.querySelector<HTMLElement>(".occasion-lights")?.dataset.swing).toBeDefined();
    act(() => { pushMoment({ id: "happy-2027", mark: "✺", text: "Happy new year, you two" }); });
    expect(root.querySelector(".play-moment-line")?.textContent).toBe("✺Happy new year, you two");
    expect(root.querySelectorAll(".occasion-bulb[data-chase]")).toHaveLength(SOCKETS);
    // The same timed moment shows once per visit.
    act(() => { vi.advanceTimersByTime(5000); });
    act(() => { pushMoment({ id: "happy-2027", text: "again" }); });
    expect(root.querySelector(".play-moment")).toBeNull();
  });

  it("hang the tag with the day's line once a day, then fold it to the name", () => {
    act(() => render(<OccasionLights occasion={yearsEnd} here={["me"]} hues={[null]} />, root));
    const tag = () => {
      const el = root.querySelector<HTMLElement>(".occasion-tag");
      if (!el) throw new Error("no tag");
      return el;
    };
    expect(tag().dataset.up).toBeUndefined();
    expect(tag().textContent).toBe("✺The last sessions of 2026");
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toBe("The last sessions of 2026");
    act(() => { vi.advanceTimersByTime(6000); });
    expect(tag().dataset.up).toBe("");
    expect(tag().textContent).toBe("✺The year's last sessions");
    act(() => render(null, root));
    act(() => render(<OccasionLights occasion={yearsEnd} here={["me"]} hues={[null]} />, root));
    expect(tag().dataset.up).toBe("");
  });

  it("keep still under reduced motion", () => {
    fx.level = "reduced";
    act(() => render(<OccasionLights occasion={yearsEnd} here={["me"]} hues={[null]} />, root));
    act(() => render(<OccasionLights occasion={yearsEnd} here={["me", "ben"]} hues={[null, 2]} />, root));
    expect(root.querySelector<HTMLElement>(".occasion-lights")?.dataset.still).toBe("");
    expect(root.querySelector<HTMLElement>(".occasion-lights")?.dataset.swing).toBeUndefined();
  });
});

describe("the shared moment line", () => {
  const card = (id: string, by: string) => ({ id, value: { t: "card", by: { id: by, name: by } } });
  it("with Playful sessions off, shows Occasions' moments but not Play's own", () => {
    const here = ["me", "ben"];
    const view = (entries: { value: unknown }[], extra: { id: string; text: string; mark?: string }[]) =>
      act(() => render(<PlayMoments entries={entries} cards={entries.length} here={here} hues={[null, 2]} veiled={false} ready base={false} extra={extra} />, root));
    view([card("a", "me")], []);
    view([card("a", "me"), card("b", "ben")], []);
    expect(root.querySelector(".play-moment")).toBeNull();
    view([card("a", "me"), card("b", "ben")], [{ id: "every-lane", mark: "✶", text: "Every lane has a card" }]);
    expect(root.querySelector(".play-moment-line")?.textContent).toBe("✶Every lane has a card");
  });

  it("counts what the board already had as seen when Playful sessions is turned on", () => {
    const here = ["me", "ben"];
    const entries = [card("a", "me"), card("b", "ben")];
    const view = (base: boolean) => act(() => render(<PlayMoments entries={entries} cards={2} here={here} hues={[null, 2]} veiled={false} ready base={base} />, root));
    view(false);
    view(true);
    expect(root.querySelector(".play-moment")).toBeNull();
  });
});
