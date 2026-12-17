// @vitest-environment happy-dom
// Spotlight (Labs): asking everyone to follow me, and answering someone else's ask.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { invite, liveSpot, riders, spotKey, spotlightLab } from "../src/spotlight";
import { SpotlightNote } from "../src/SpotlightNote";
import { liveOf } from "../src/collab";

describe("the Spotlight switch", () => {
  it("is on only for an explicit true", () => {
    expect(spotlightLab({ labsSpotlight: true })).toBe(true);
    for (const s of [undefined, null, {}, { labsSpotlight: "yes" }]) expect(spotlightLab(s)).toBe(false);
  });
});

describe("a spotlight in presence", () => {
  it("travels in live and is read back only when sound", () => {
    expect(liveOf({ spot: { s: 5 } })).toEqual({ spot: { s: 5 } });
    expect(liveSpot({ live: { spot: { s: 5 } } })).toEqual({ s: 5 });
    for (const spot of [null, {}, { s: 0 }, { s: "5" }, { s: Number.NaN }]) expect(liveSpot({ live: { spot } })).toBeNull();
    expect(liveSpot({})).toBeNull();
  });
});

describe("whose spotlight to ask me about", () => {
  const peers = [
    { id: "a", session: "sa", name: "Asha", hue: 1, live: { spot: { s: 20 } } },
    { id: "b", session: "sb", name: "Ben", hue: 2, live: { spot: { s: 10 } } },
    { id: "c", session: "sc", name: "Cy", hue: 3 },
  ];
  it("is the earliest one not answered and not already followed", () => {
    expect(invite(peers, new Set(), null)?.name).toBe("Ben");
    expect(invite(peers, new Set([spotKey("sb", { s: 10 })]), null)?.name).toBe("Asha");
    expect(invite(peers, new Set(), "sb")?.name).toBe("Asha");
    expect(invite(peers.slice(2), new Set(), null)).toBeNull();
  });
  it("asks again about a new spotlight from someone I said Not now to", () => {
    const again = [{ id: "b", session: "sb", name: "Ben", hue: 2, live: { spot: { s: 99 } } }];
    expect(invite(again, new Set([spotKey("sb", { s: 10 })]), null)?.spot).toEqual({ s: 99 });
  });
});

describe("how many ride along", () => {
  it("counts the people whose view sits on mine", () => {
    const mine = { cx: 100, cy: 100, zoom: 1 };
    const peers = [
      { id: "a", live: { view: { cx: 105, cy: 98, zoom: 1 } } },
      { id: "b", live: { view: { cx: 900, cy: 100, zoom: 1 } } },
      { id: "c", live: { view: { cx: 100, cy: 100, zoom: 2 } } },
      { id: "d" },
    ];
    expect(riders(peers, mine)).toBe(1);
    expect(riders(peers, null)).toBe(0);
  });
});

describe("the Spotlight note", () => {
  let host: HTMLDivElement;
  beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
  afterEach(() => { act(() => { render(null, host); }); host.remove(); });
  const none = { follow: () => {}, dismiss: () => {}, stop: () => {} };

  it("says my spotlight is on, counts riders, and stops", () => {
    const stop = vi.fn();
    act(() => { render(<SpotlightNote mine={{ riding: 0 }} invite={null} {...none} stop={stop} />, host); });
    expect(host.textContent).toContain("Everyone can follow you.");
    act(() => { render(<SpotlightNote mine={{ riding: 2 }} invite={null} {...none} stop={stop} />, host); });
    expect(host.textContent).toContain("2 people are following you.");
    act(() => { render(<SpotlightNote mine={{ riding: 1 }} invite={null} {...none} stop={stop} />, host); });
    expect(host.textContent).toContain("1 person is following you.");
    act(() => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Stop")?.click(); });
    expect(stop).toHaveBeenCalled();
  });

  it("asks before anyone's view moves: Follow or Not now", () => {
    const follow = vi.fn(), dismiss = vi.fn();
    act(() => { render(<SpotlightNote mine={null} invite={{ id: "ben@100", name: "Ben", hue: 10 }} {...none} follow={follow} dismiss={dismiss} />, host); });
    const note = host.querySelector(".spotlight-pill");
    expect(note?.getAttribute("role")).toBe("status");
    expect(note?.getAttribute("data-peer-hue")).toBe("2");
    expect(note?.textContent).toContain("Ben asks everyone to follow along.");
    const buttons = [...host.querySelectorAll("button")];
    act(() => { buttons.find((b) => b.textContent === "Follow")?.click(); });
    act(() => { buttons.find((b) => b.textContent === "Not now")?.click(); });
    expect(follow).toHaveBeenCalledTimes(1);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });


  it.each(["focused Follow", "outside focus"] as const)("retires a replaced invitation without following it: %s", (owner) => {
    const oldFollow = vi.fn(), nextFollow = vi.fn();
    const outside = document.createElement("input");
    host.before(outside);
    try {
      const original = { id: "first@100", name: "Presenter", hue: 1 };
      const next = { ...original, id: "second@200", hue: 2 };
      const note = () => host.querySelector<HTMLElement>(".spotlight-pill");
      const button = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Follow");
      act(() => render(<SpotlightNote mine={null} invite={original} {...none} follow={oldFollow} />, host));
      const first = button();
      if (!first) throw new Error("Missing original Spotlight invitation");
      (owner === "focused Follow" ? first : outside).focus();
      act(() => render(<SpotlightNote mine={null} invite={{ ...original }} {...none} follow={oldFollow} />, host));
      expect(button()).toBe(first);
      expect(document.activeElement).toBe(owner === "focused Follow" ? first : outside);

      act(() => render(<SpotlightNote mine={null} invite={next} {...none} follow={nextFollow} />, host));
      expect(first.isConnected).toBe(false);
      expect(document.activeElement).toBe(owner === "focused Follow" ? note() : outside);
      expect(oldFollow).not.toHaveBeenCalled();
      expect(nextFollow).not.toHaveBeenCalled();
      act(() => button()?.click());
      expect(nextFollow).toHaveBeenCalledOnce();
      expect(oldFollow).not.toHaveBeenCalled();
    } finally {
      outside.remove();
    }
  });

  it("shows nothing with no spotlight", () => {
    act(() => { render(<SpotlightNote mine={null} invite={null} {...none} />, host); });
    expect(host.innerHTML).toBe("");
  });
});
