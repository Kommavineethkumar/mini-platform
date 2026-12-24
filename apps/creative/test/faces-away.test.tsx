// @vitest-environment happy-dom
// Faces (Labs) in Creative, away and back: when a window counts as away, what it shares, how a peer's away pebble is
// drawn and read out, and the hop and "Ben is back" when they return.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPeerLike } from "@mini/kit";
import type { LiveSession } from "@mini/sdk";
import {
  AWAY_BLUR_MS, AWAY_CHECK_MS, AWAY_IDLE_MS, AWAY_KEY, awayFor, awayOf, awaySince, BACK_MS, backLine, useAwayBeacon,
} from "../src/away";
import { addHello, type Hello } from "../src/faces";
import { cameBack, PeopleHere, peopleRow } from "../src/PeopleHere";

const fx = vi.hoisted(() => ({ level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/kit", async original => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));

type Peer = CollabPeerLike & { live?: Record<string, unknown> };
const person = (name: string, hue = 0, away: number | null = null): Peer => ({
  id: name.toLowerCase(), name, role: "member", hue, ...(away === null ? {} : { live: { [AWAY_KEY]: { since: away } } }),
});

describe("away, in words and signals", () => {
  it("reads only a well-formed away signal", () => {
    expect(awayOf(undefined)).toBeNull();
    expect(awayOf({})).toBeNull();
    expect(awayOf({ [AWAY_KEY]: "yes" })).toBeNull();
    expect(awayOf({ [AWAY_KEY]: { since: "soon" } })).toBeNull();
    expect(awayOf({ [AWAY_KEY]: { since: Number.NaN } })).toBeNull();
    expect(awayOf({ [AWAY_KEY]: { since: 0 } })).toBeNull();
    expect(awayOf({ [AWAY_KEY]: { since: 1234 } })).toBe(1234);
  });

  it("counts a window away after a while without input, or with another window in front", () => {
    const t = 1_000_000;
    expect(awaySince(t, t - AWAY_IDLE_MS + 1, null)).toBeNull();
    expect(awaySince(t, t - AWAY_IDLE_MS, null)).toBe(t - AWAY_IDLE_MS);
    expect(awaySince(t, t, t - AWAY_BLUR_MS + 1)).toBeNull();
    expect(awaySince(t, t, t - AWAY_BLUR_MS)).toBe(t - AWAY_BLUR_MS);
    // Both: from whichever began first.
    expect(awaySince(t, t - AWAY_IDLE_MS - 5, t - AWAY_BLUR_MS)).toBe(t - AWAY_IDLE_MS - 5);
  });

  it("says how long, and who is back, in plain words", () => {
    expect(awayFor(0, 30_000)).toBe("away for a moment");
    expect(awayFor(0, 3 * 60_000 + 5)).toBe("away for 3 min");
    expect(awayFor(0, 61 * 60_000)).toBe("away for an hour");
    expect(awayFor(0, 125 * 60_000)).toBe("away for 2 hours");
    expect(backLine(["Ben"])).toBe("Ben is back");
    expect(backLine(["Ben", "Cleo"])).toBe("Ben and Cleo are back");
    expect(backLine(["Ben", "Cleo", "Dev", "Eli"])).toBe("Ben and 3 others are back");
  });

  it("keeps a back tag apart from an arrival tag", () => {
    const here = addHello(null, [{ name: "Ben", hue: 1 }], 1000) as Hello;
    const back = addHello(here, [{ name: "Cleo", hue: 2 }], 1200, undefined, true) as Hello;
    expect(back).toEqual({ names: ["Cleo"], hue: 2, since: 1200, back: true });
    expect(addHello(back, [{ name: "Dev", hue: 3 }], 1300, undefined, true)).toEqual({ names: ["Cleo", "Dev"], hue: 2, since: 1300, back: true });
  });

  it("finds who just came back, and forgets people who left", () => {
    const was = new Set<string>();
    expect(cameBack(peopleRow(null, [person("Ben", 1, 5)]), was)).toEqual([]);
    expect([...was]).toEqual(["ben"]);
    const back = cameBack(peopleRow(null, [person("Ben", 1)]), was);
    expect(back.map((p) => p.name)).toEqual(["Ben"]);
    expect(was.size).toBe(0);
    cameBack(peopleRow(null, [person("Ben", 1, 5)]), was);
    cameBack(peopleRow(null, []), was);
    expect(was.size).toBe(0);
  });
});

describe("the people row", () => {
  let host: HTMLElement;
  beforeEach(() => { fx.level = "full"; host = document.createElement("div"); document.body.append(host); vi.useFakeTimers(); });
  afterEach(() => { render(null, host); host.remove(); vi.useRealTimers(); });
  const li = (name: string) => [...host.querySelectorAll(".people-here > li")].find((l) => l.querySelector(`[aria-label^="${name}"]`)) as HTMLElement | undefined;

  it("draws an away pebble with a moon and says so to a screen reader, only with Faces on", () => {
    const now = Date.now();
    act(() => { render(<PeopleHere peers={[person("Ben", 1, now - 4 * 60_000), person("Cleo", 2)]} faces />, host); });
    expect(li("Ben")?.hasAttribute("data-away")).toBe(true);
    expect(li("Ben")?.querySelector(".face-moon")).not.toBeNull();
    expect(li("Ben")?.querySelector(".peer-chip")?.getAttribute("aria-label")).toBe("Ben (member), away for 4 min");
    expect(li("Cleo")?.hasAttribute("data-away")).toBe(false);
    expect(host.querySelector(".people-here")?.getAttribute("aria-label")).toBe("2 people here, 1 away");
    act(() => { render(<PeopleHere peers={[person("Ben", 1, now - 4 * 60_000)]} />, host); });
    expect(host.querySelector("[data-away]")).toBeNull();
    expect(host.querySelector(".face-moon")).toBeNull();
  });

  it("hops someone back up and says they are back, then settles", () => {
    act(() => { render(<PeopleHere peers={[person("Ben", 1, Date.now() - 60_000)]} faces />, host); });
    act(() => { render(<PeopleHere peers={[person("Ben", 1)]} faces />, host); });
    expect(li("Ben")?.hasAttribute("data-back")).toBe(true);
    expect(li("Ben")?.hasAttribute("data-away")).toBe(false);
    const tag = host.querySelector(".face-hello");
    expect(tag?.textContent).toBe("Ben is back");
    expect(tag?.hasAttribute("data-back")).toBe(true);
    expect(tag?.getAttribute("data-peer-hue")).toBe("1");
    act(() => { vi.advanceTimersByTime(BACK_MS + 10); });
    expect(li("Ben")?.hasAttribute("data-back")).toBe(false);
  });
});

describe("the beacon", () => {
  let host: HTMLElement;
  beforeEach(() => { host = document.createElement("div"); document.body.append(host); vi.useFakeTimers(); });
  afterEach(() => { render(null, host); host.remove(); vi.useRealTimers(); });

  const fake = () => {
    const shared: (Record<string, unknown> | null)[] = [];
    const live = { setLive: (x: Record<string, unknown> | null) => { shared.push(x); } } as unknown as LiveSession;
    return { live, shared, last: () => shared[shared.length - 1] ?? null };
  };
  function Beacon({ live, on }: { live: LiveSession | null; on: boolean }) { useAwayBeacon(live, on); return null; }

  it("shares the moment the window stepped away, and takes it down on the first input", () => {
    const { live, shared, last } = fake();
    act(() => { render(<Beacon live={live} on />, host); });
    act(() => { vi.advanceTimersByTime(AWAY_IDLE_MS - AWAY_CHECK_MS); });
    expect(shared).toEqual([]);
    act(() => { vi.advanceTimersByTime(AWAY_CHECK_MS * 2); });
    expect(awayOf(last())).not.toBeNull();
    act(() => { window.dispatchEvent(new Event("pointermove")); });
    expect(last()).toBeNull();
  });

  it("counts another window in front sooner than sitting idle", () => {
    const { live, last } = fake();
    act(() => { render(<Beacon live={live} on />, host); });
    act(() => { window.dispatchEvent(new Event("blur")); vi.advanceTimersByTime(AWAY_BLUR_MS + AWAY_CHECK_MS); });
    expect(awayOf(last())).not.toBeNull();
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(last()).toBeNull();
  });

  it("shares nothing with the lab off, and takes its signal down when turned off", () => {
    const { live, shared, last } = fake();
    act(() => { render(<Beacon live={live} on={false} />, host); });
    act(() => { vi.advanceTimersByTime(AWAY_IDLE_MS * 2); });
    expect(shared).toEqual([]);
    act(() => { render(<Beacon live={live} on />, host); });
    act(() => { vi.advanceTimersByTime(AWAY_IDLE_MS + AWAY_CHECK_MS); });
    expect(awayOf(last())).not.toBeNull();
    act(() => { render(<Beacon live={live} on={false} />, host); });
    expect(last()).toBeNull();
  });
});

describe("the look", () => {
  const css = readFileSync(resolve(__dirname, "../src/faces.css"), "utf8");
  it("stills the breathing, the moon and the hop under reduced motion", () => {
    expect(css).toMatch(/prefers-reduced-motion[\s\S]*li:is\(\[data-away\], \[data-back\]\) \.peer-chip[\s\S]*animation: none/);
    expect(css).toMatch(/:root\[data-motion="reduced"\][^{]*li:is\(\[data-away\], \[data-back\]\) \.peer-chip[^{]*\{ animation: none/);
  });
  it("tells an away face apart without colour", () => {
    expect(css).toMatch(/forced-colors[\s\S]*li\[data-away\] \.peer-chip \{ border-style: dashed/);
  });
});
