// @vitest-environment happy-dom
// Faces (Labs) in Creative, the face card: what it says about a person, that it is drawn only with Faces on, and that the
// pebble's own name says the same in words.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CollabPeerLike } from "@mini/kit";
import { AWAY_KEY } from "../src/away";
import { faceLine, type FaceInfo } from "../src/faces";
import { PeopleHere } from "../src/PeopleHere";

type Peer = CollabPeerLike & { live?: Record<string, unknown> };
const person = (name: string, hue = 0, away: number | null = null): Peer => ({
  id: name.toLowerCase(), name, role: "member", hue, ...(away === null ? {} : { live: { [AWAY_KEY]: { since: away } } }),
});

describe("the face card's line", () => {
  it("says away first, then the card they are on, then that they are looking around", () => {
    expect(faceLine({ looking: "Dark mode" }, "away for 3 min")).toBe("Away for 3 min");
    expect(faceLine({ looking: "Dark mode" }, null)).toBe("Looking at \u201cDark mode\u201d");
    expect(faceLine({ looking: "  " }, null)).toBe("Looking around");
    expect(faceLine(null, null)).toBe("Looking around");
  });
});

describe("the card in the people row", () => {
  let host: HTMLElement;
  beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
  afterEach(() => { render(null, host); host.remove(); });
  const info = (p: CollabPeerLike): FaceInfo | null => (p.id === "ben" ? { host: true, looking: "Dark mode" } : null);

  it("names the person, marks the host and says what they are doing", () => {
    act(() => { render(<PeopleHere peers={[person("Ben", 1), person("Cleo", 2, Date.now() - 5 * 60_000)]} faces info={info} />, host); });
    const cards = [...host.querySelectorAll<HTMLElement>(".face-card")];
    expect(cards).toHaveLength(2);
    const ben = cards.find((c) => c.querySelector(".face-card-name")?.textContent?.startsWith("Ben"));
    expect(ben?.getAttribute("aria-hidden")).toBe("true");
    expect(ben?.getAttribute("data-peer-hue")).toBe("1");
    expect(ben?.querySelector(".face-card-host")?.textContent).toBe("Host");
    expect(ben?.querySelector(".face-card-line")?.textContent).toBe("Looking at \u201cDark mode\u201d");
    const cleo = cards.find((c) => c.querySelector(".face-card-name")?.textContent?.startsWith("Cleo"));
    expect(cleo?.hasAttribute("data-away")).toBe(true);
    expect(cleo?.querySelector(".face-card-host")).toBeNull();
    expect(cleo?.querySelector(".face-card-line")?.textContent).toBe("Away for 5 min");
    // The pebble's name says the same in words.
    const chips = [...host.querySelectorAll(".peer-chip")].map((c) => c.getAttribute("aria-label"));
    expect(chips).toContain("Ben (member), looking at \u201cDark mode\u201d");
  });

  it("draws no card with Faces off", () => {
    act(() => { render(<PeopleHere peers={[person("Ben", 1)]} info={info} />, host); });
    expect(host.querySelector(".face-card")).toBeNull();
    expect(host.querySelector(".peer-chip")?.getAttribute("aria-label")).toBe("Ben (member)");
  });
});

describe("the look", () => {
  const css = readFileSync(resolve(__dirname, "../src/faces.css"), "utf8");
  it("opens on a resting pointer after a short beat, never for a face that is leaving", () => {
    expect(css).toMatch(/li:not\(\[data-here="leaving"\]\):hover \.face-card \{ visibility: visible; opacity: 1; transform: none; transition: [^}]*calc\(var\(--dur-slow\) \* 1\.5\)/);
  });
  it("does not move under reduced motion", () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\][^{]*\.face-card[^{]*\{ transform: none; transition: none; \}/);
  });
});
