// @vitest-environment happy-dom
// Faces (Labs) in Creative: its own switch, pebbles drawn only with the lab on, a greeting for newcomers that folds
// people arriving together, and a writer's colour on their cards.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPeerLike } from "@mini/kit";
import { addHello, FACE_LEAVE_MS, facesLab, HELLO_MS, type Hello, helloLine, writerHue } from "../src/faces";
import { hashOf } from "../src/lightUp";
import { LEAVE_MS, PeopleHere, peopleRow, toGreet } from "../src/PeopleHere";

const fx = vi.hoisted(() => ({ level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/kit", async original => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));

const manifest = JSON.parse(readFileSync(resolve(__dirname, "../manifest.json"), "utf8")) as { settings?: { key: string; type: string; title: string; default: unknown }[] };
const person = (name: string, hue = 0): CollabPeerLike => ({ id: name.toLowerCase(), name, role: "member", hue });
const [asha, ben, cleo, dev, eli] = ["Asha", "Ben", "Cleo", "Dev", "Eli"].map((n, i) => person(n, i)) as [CollabPeerLike, CollabPeerLike, CollabPeerLike, CollabPeerLike, CollabPeerLike];

describe("the switch", () => {
  it("is a boolean app setting, off by default, named in plain words", () => {
    const s = manifest.settings?.find((x) => x.key === "labsFaces");
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Labs: Faces" });
  });
  it("turns on only for an explicit true", () => {
    expect(facesLab(undefined)).toBe(false);
    expect(facesLab({ labsFaces: "yes" })).toBe(false);
    expect(facesLab({ labsFaces: true })).toBe(true);
  });
});

describe("words and colours", () => {
  it("greets plainly, however many arrive", () => {
    expect(helloLine([])).toBe("");
    expect(helloLine(["Ben"])).toBe("Ben is here");
    expect(helloLine(["Ben", "Cleo"])).toBe("Ben and Cleo are here");
    expect(helloLine(["Ben", "Cleo", "Dev"])).toBe("Ben, Cleo and Dev are here");
    expect(helloLine(["Ben", "Cleo", "Dev", "Eli"])).toBe("Ben and 3 others are here");
  });

  it("folds people arriving while a greeting is up, in the colour of the first", () => {
    const one = addHello(null, [{ name: "Ben", hue: 1 }], 1000) as Hello;
    expect(one).toEqual({ names: ["Ben"], hue: 1, since: 1000 });
    const two = addHello(one, [{ name: "Cleo", hue: 2 }, { name: "Ben", hue: 1 }], 1500) as Hello;
    expect(two).toEqual({ names: ["Ben", "Cleo"], hue: 1, since: 1500 });
    // Once the greeting has gone, the next arrival starts a new one.
    expect(addHello(two, [{ name: "Dev", hue: 3 }], 1500 + HELLO_MS)).toEqual({ names: ["Dev"], hue: 3, since: 1500 + HELLO_MS });
    expect(addHello(two, [], 1500 + HELLO_MS)).toBeNull();
  });

  it("gives a writer their colour here, or a steady one of their own when they are away", () => {
    const hues = new Map([["Ben", 5]]);
    expect(writerHue("Ben", hues)).toBe(5);
    expect(writerHue("  Ben ", hues)).toBe(5);
    expect(writerHue("Zoe", hues)).toBe(hashOf("Zoe") % 8);
    expect(writerHue("", hues)).toBeUndefined();
    expect(writerHue(undefined, hues)).toBeUndefined();
  });

  it("greets each newcomer once, and again only after they have gone", () => {
    const greeted = new Set<string>();
    let rows = peopleRow(null, [asha]);
    expect(toGreet(rows, greeted)).toEqual([]);
    rows = peopleRow(rows, [asha, ben]);
    expect(toGreet(rows, greeted).map((p) => p.name)).toEqual(["Ben"]);
    expect(toGreet(rows, greeted)).toEqual([]);
    rows = peopleRow(rows, [asha]).filter((r) => r.state !== "leaving");
    expect(toGreet(rows, greeted)).toEqual([]);
    rows = peopleRow(rows, [asha, ben]);
    expect(toGreet(rows, greeted).map((p) => p.name)).toEqual(["Ben"]);
  });
});

describe("the people row with Faces on", () => {
  let host: HTMLElement;
  beforeEach(() => { vi.useFakeTimers(); fx.level = "full"; host = document.createElement("div"); document.body.append(host); });
  afterEach(() => { act(() => render(null, host)); host.remove(); vi.useRealTimers(); });
  const draw = (peers: CollabPeerLike[], faces = true) => act(() => render(<PeopleHere peers={peers} faces={faces} />, host));
  const hello = () => host.querySelector<HTMLElement>(".face-hello");

  it("draws exactly as before with the lab off", () => {
    draw([asha], false);
    draw([asha, ben], false);
    expect(host.querySelector(".faces-row")).toBeNull();
    expect(hello()).toBeNull();
    expect(host.querySelector(".face-ripple")).toBeNull();
  });

  it("greets a newcomer under the row in their colour, with a ripple, then lets the greeting go", () => {
    draw([asha]);
    expect(hello()).toBeNull();
    draw([asha, ben]);
    expect(hello()?.textContent).toBe("Ben is here");
    expect(hello()?.getAttribute("data-peer-hue")).toBe("1");
    expect(hello()?.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelectorAll(".face-ripple")).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(HELLO_MS / 2); });
    draw([asha, ben, cleo]);
    expect(hello()?.textContent).toBe("Ben and Cleo are here");
    act(() => { vi.advanceTimersByTime(HELLO_MS); });
    expect(hello()).toBeNull();
  });

  it("lets a pebble roll away for longer than a chip fades", () => {
    expect(FACE_LEAVE_MS).toBeGreaterThan(LEAVE_MS);
    draw([asha, ben, cleo, dev, eli]);
    draw([asha, cleo, dev, eli]);
    expect(host.querySelector("[data-here='leaving']")).not.toBeNull();
    act(() => { vi.advanceTimersByTime(LEAVE_MS); });
    expect(host.querySelector("[data-here='leaving']")).not.toBeNull();
    act(() => { vi.advanceTimersByTime(FACE_LEAVE_MS - LEAVE_MS); });
    expect(host.querySelector("[data-here='leaving']")).toBeNull();
  });
});

describe("styles", () => {
  const css = readFileSync(resolve(__dirname, "../src/faces.css"), "utf8");
  it("only reaches a session with the lab on", () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((r) => r.split("{")[0]?.trim() ?? "").filter((sel) => sel && !sel.startsWith("@") && !/^(from|to|\d+%)/.test(sel));
    const flat = (sel: string): string => { let s = sel, was = ""; while (s !== was) { was = s; s = s.replace(/\([^()]*\)/g, ""); } return s; };
    for (const sel of rules) for (const part of flat(sel).split(",")) expect(part).toMatch(/\.creative-app\[data-faces\]/);
  });
  it("gives each of the eight colours its own silhouette", () => {
    const shapes = [...css.matchAll(/\[data-peer-hue="(\d)"\] \{ --face-shape: ([^;]+);/g)].map((m) => m[2]);
    expect(shapes).toHaveLength(8);
    expect(new Set(shapes).size).toBe(8);
  });
  it("stays still under reduced motion, both ways it can be asked for", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*face-ripple \{ display: none; \}/);
    expect(css).toContain(':root[data-motion="reduced"] .creative-app[data-faces] .face-ripple { display: none; }');
  });
  it("leaves the pebble's roll as long as the code waits for it", () => {
    expect(css).toContain("transform calc(var(--dur-slow) * 2)");
    expect(FACE_LEAVE_MS).toBe(240 * 2);
  });
});
