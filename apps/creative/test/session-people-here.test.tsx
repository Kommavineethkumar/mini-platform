// @vitest-environment happy-dom
// Who is here, in the session header: up to four faces and "+N", the count in words, every name on hover, people who
// join easing in and people who leave fading out in place, and no motion at all under reduced motion.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPeerLike } from "@mini/kit";
import { LEAVE_MS, PeopleHere, peopleHereText, peopleNames, peopleRow } from "../src/PeopleHere";

const fx = vi.hoisted(() => ({ level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/kit", async original => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));

const person = (name: string, hue = 0): CollabPeerLike => ({ id: name.toLowerCase(), name, role: "member", hue });
const [asha, ben, cleo, dev, eli] = ["Asha Rao", "Ben", "Cleo", "Dev", "Eli"].map((n, i) => person(n, i)) as [CollabPeerLike, CollabPeerLike, CollabPeerLike, CollabPeerLike, CollabPeerLike];

let host: HTMLElement;
beforeEach(() => { vi.useFakeTimers(); fx.level = "full"; host = document.createElement("div"); document.body.append(host); });
afterEach(() => { act(() => render(null, host)); host.remove(); vi.useRealTimers(); });

const draw = (peers: CollabPeerLike[], onOverflow?: () => void) => act(() => render(<PeopleHere peers={peers} onOverflow={onOverflow} />, host));
const row = () => host.querySelector<HTMLElement>("ul.people-here");
const faces = () => [...host.querySelectorAll<HTMLElement>("ul.people-here > li:not(.people-more)")];

describe("words", () => {
  it("counts people plainly and lists every name", () => {
    expect(peopleHereText(1)).toBe("1 person here");
    expect(peopleHereText(5)).toBe("5 people here");
    expect(peopleNames([asha])).toBe("Asha Rao");
    expect(peopleNames([asha, ben])).toBe("Asha Rao and Ben");
    expect(peopleNames([asha, ben, cleo])).toBe("Asha Rao, Ben and Cleo");
  });
});

describe("the row", () => {
  it("draws nothing when no one else is here", () => {
    draw([]);
    expect(row()).toBeNull();
  });

  it("shows four faces, +N for the rest, the count in words and every name on hover", () => {
    const more = vi.fn();
    draw([asha, ben, cleo, dev, eli], more);
    const ul = row();
    if (!ul) throw new Error("Missing people row");
    expect(ul.getAttribute("aria-label")).toBe("5 people here");
    expect(ul.getAttribute("title")).toBe("Asha Rao, Ben, Cleo, Dev and Eli");
    expect(faces().map((li) => li.textContent)).toEqual(["●AR", "■B", "▲C", "◆D"]);
    // Colour is not the only mark: each face has a shape and a name.
    expect(faces()[0]?.querySelector(".peer-chip")?.getAttribute("aria-label")).toBe("Asha Rao (member)");
    const btn = ul.querySelector("button");
    if (!btn) throw new Error("Missing people overflow button");
    expect(btn.textContent).toBe("+1");
    expect(btn.getAttribute("aria-label")).toBe("1 more person, show everyone here");
    expect(ul.querySelectorAll("button")).toHaveLength(1);
    act(() => btn.click());
    expect(more).toHaveBeenCalledOnce();
  });

  it("eases a newcomer in without touching who was already here", () => {
    draw([asha, ben]);
    expect(faces().every((li) => !li.hasAttribute("data-here"))).toBe(true);
    draw([asha, ben, cleo]);
    expect(faces().map((li) => li.getAttribute("data-here"))).toEqual([null, null, "arriving"]);
    expect(row()?.getAttribute("aria-label")).toBe("3 people here");
  });

  it("fades a person who left in place, then lets them go", () => {
    draw([asha, ben, cleo]);
    draw([asha, cleo]);
    expect(faces().map((li) => li.getAttribute("data-here"))).toEqual([null, "leaving", null]);
    expect(faces()[1]?.getAttribute("aria-hidden")).toBe("true");
    expect(row()?.getAttribute("aria-label")).toBe("2 people here");
    act(() => { vi.advanceTimersByTime(LEAVE_MS); });
    expect(faces()).toHaveLength(2);
  });

  it("under reduced motion people simply appear and go", () => {
    fx.level = "reduced";
    draw([asha, ben]);
    draw([asha]);
    expect(faces()).toHaveLength(1);
    expect(host.querySelector("[data-here='leaving']")).toBeNull();
  });
});

describe("peopleRow", () => {
  it("drops a face that only moved into +N, since that person is still here", () => {
    const first = peopleRow(null, [asha, ben, cleo, dev, eli]);
    const next = peopleRow(first, [eli, asha, ben, cleo, dev]);
    expect(next.map((r) => [r.key, r.state])).toEqual([["eli", "arriving"], ["asha rao", "here"], ["ben", "here"], ["cleo", "here"]]);
  });
});

describe("styles", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  it("moves only opacity and transform, on the kit's tokens", () => {
    expect(css).toMatch(/\.people-here > li \{ transition: opacity var\(--dur-exit\) var\(--ease-exit\), transform var\(--dur-exit\) var\(--ease-exit\); \}/);
    expect(css).toMatch(/li\[data-here="arriving"\] \{ animation: creative-people-in var\(--dur-enter\) var\(--ease\) both; \}/);
  });
  it("stays still under reduced motion, both ways it can be asked for", () => {
    const media = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
    expect(media).toContain(".creative-app .people-here > li, .creative-app .people-here > li[data-here=\"arriving\"] { transition: none; animation: none; }");
    expect(css).toContain(':root[data-motion="reduced"] .creative-app .people-here > li, :root[data-motion="reduced"] .creative-app .people-here > li[data-here="arriving"] { transition: none; animation: none; }');
  });
});
