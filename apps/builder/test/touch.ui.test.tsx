// @vitest-environment happy-dom
// What it can touch in Builder (Labs `labs.touch`, portal.html#touch "Builder (what you will ask)"): with the shell's word
// that the lab is on, the composer's install review is the same map a person reads when they install, with what the code
// uses beside what the draft asks. Off, or before the shell says anything, the review is today's list. Nothing can be pressed.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TOUCH_AREAS } from "@mini/types/touchAreas";
import { draftOf } from "../src/core/blueprints";
import { codeLines, draftAreas, plainLines, setTouch, summaryLine, tileWords, touchOn, watchTouch } from "../src/core/touch";
import { usedCapabilities } from "../src/core/capabilities";
import type { CapDraft, Draft } from "../src/core/types";
import { ReviewCard } from "../src/ui/Compose";

const tile = (areas: ReturnType<typeof draftAreas>, id: string) => {
  const t = areas.flatMap((a) => a.tiles).find((x) => x.id === id);
  if (!t) throw new Error(`no tile ${id}`);
  return t;
};

function draft(caps: CapDraft[], worker = "", name = "Snippets"): Draft {
  const d = draftOf("focus");
  return { ...d, name, capabilities: caps, files: { ...d.files, worker, view: "" } };
}

describe("the map's model", () => {
  const caps: CapDraft[] = [
    { id: "storage.kv", reason: "Keep your snippets." },
    { id: "net.fetch", reason: "", hosts: [] },
    { id: "schedule", reason: "Check every hour." },
  ];
  const worker = `await ctx.cap("storage.kv"); await ctx.cap("net.fetch"); await ctx.cap("host.pty");`;

  it("lights what the draft asks, dims the rest, and uses the shared tile table", () => {
    const areas = draftAreas(caps, ["storage.kv", "net.fetch", "host.pty"]);
    expect(areas.slice(0, TOUCH_AREAS.length).map((a) => a.id)).toEqual(TOUCH_AREAS.map((a) => a.id));
    expect(tile(areas, "net.fetch")).toMatchObject({ state: "lit", amber: true, unused: false });
    expect(tile(areas, "storage.kv")).toMatchObject({ state: "lit", automatic: true, amber: false });
    expect(tile(areas, "vault")).toMatchObject({ state: "dim", missing: false });
  });

  it("marks what the code uses but the draft does not ask, and what it asks but does not use", () => {
    const areas = draftAreas(caps, usedCapabilities(worker));
    expect(tile(areas, "host.pty")).toMatchObject({ state: "dim", missing: true });
    expect(tile(areas, "schedule")).toMatchObject({ state: "lit", unused: true });
    expect(codeLines(areas)).toEqual([
      "The code uses Terminal but the app does not ask for it, so those calls will fail.",
      "It asks for Schedule, which the code does not use yet. People are asked about it anyway.",
    ]);
    expect(tileWords(tile(areas, "host.pty"))).toBe("Not asked. The code uses it, so those calls will fail.");
    expect(codeLines(draftAreas(caps, ["storage.kv", "net.fetch", "schedule"]))).toEqual([]);
  });

  it("says it in plain words, with the reason or that there is none", () => {
    const areas = draftAreas(caps, ["storage.kv", "net.fetch"]);
    expect(summaryLine(areas)).toBe("It could reach its own storage, Network and Schedule. Nothing else. Sensitive: Network.");
    const lines = plainLines("Snippets", areas);
    expect(lines.map((l) => l.text)).toEqual([
      "Snippets could keep its own data on this computer.",
      "Snippets could use the network, but it names no websites, so it reaches nothing.",
      "Snippets could run its own actions on a schedule while Mini is open.",
    ]);
    expect(lines[0]?.notes).toEqual(["Mini allows this without asking", "Why: Keep your snippets"]);
    expect(lines[1]?.notes).toEqual(["Sensitive", "No reason yet. People read one at install"]);
    expect(lines[2]?.notes).toEqual(["The code does not use it yet", "Why: Check every hour"]);
    expect(summaryLine(draftAreas([], []))).toBe("It asks for nothing beyond the basics.");
  });

  it("puts an asked or used id with no tile under Other, and leaves the sidebar off", () => {
    const areas = draftAreas([{ id: "host.service", reason: "x" }, { id: "shell.sidebar", reason: "" }], ["storage.person"]);
    const other = areas.find((a) => a.id === "other");
    expect(other?.tiles.map((t) => [t.id, t.state])).toEqual([["host.service", "lit"], ["storage.person", "dim"]]);
    expect(areas.flatMap((a) => a.tiles).some((t) => t.id === "shell.sidebar")).toBe(false);
  });
});

describe("the shell's word", () => {
  afterEach(() => setTouch(false));

  it("only labs.touch changes it", () => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const off = watchTouch({ on: (_ev, f) => { fn = f; return () => {}; } });
    fn?.({ name: "other", args: { on: true } });
    expect(touchOn()).toBe(false);
    fn?.({ name: "labs.touch", args: { on: true } });
    expect(touchOn()).toBe(true);
    fn?.({ name: "labs.touch", args: { on: "yes" } });
    expect(touchOn()).toBe(false);
    off();
  });
});

describe("the composer's install review", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { render(null, root); root.remove(); setTouch(false); });

  const d = draft([{ id: "net.fetch", reason: "Fetch prices.", hosts: ["api.example.com"] }, { id: "vault", reason: "" }], `mini.cap("net.fetch"); mini.cap("host.fs")`);

  it("is today's list with the lab off", async () => {
    await act(async () => { render(h(ReviewCard, { draft: d }), root); });
    expect(root.querySelector('[data-testid="builder-touch"]')).toBeNull();
    expect(root.querySelector(".rv")).toBeTruthy();
  });

  it("is the map with the lab on, redrawn when the shell changes it, and nothing on it can be pressed", async () => {
    await act(async () => { render(h(ReviewCard, { draft: d }), root); });
    await act(async () => { setTouch(true); });
    const map = root.querySelector('[data-testid="builder-touch"]');
    expect(map).toBeTruthy();
    expect(map?.querySelector('[data-cap="net.fetch"]')?.getAttribute("data-state")).toBe("lit");
    expect(map?.querySelector('[data-cap="vault"]')?.hasAttribute("data-amber")).toBe(true);
    const fs = map?.querySelector('.bd-touch-tile[data-cap="host.fs"]');
    expect(fs?.getAttribute("data-missing")).toBe("true");
    expect(fs?.textContent).toContain("Not asked");
    expect(map?.querySelector('.bd-touch-tile[data-cap="vault"]')?.textContent).toContain("Not used yet");
    expect(map?.textContent).toContain("Snippets could send and receive data with api.example.com.");
    expect(map?.textContent).toContain("The code uses Files but the app does not ask for it");
    expect(map?.textContent).toContain("Nothing is allowed until each person who installs it says yes.");
    expect(map?.querySelectorAll("button, a, input, [tabindex]").length).toBe(0);
    await act(async () => { setTouch(false); });
    expect(root.querySelector('[data-testid="builder-touch"]')).toBeNull();
    expect(root.querySelector(".rv")).toBeTruthy();
  });
});
