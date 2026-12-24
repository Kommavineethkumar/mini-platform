// @vitest-environment happy-dom
// The map on the page of an app you already have: what it can reach first, the rest one line that opens the whole map. What was
// just revoked, taken back or declined is never folded away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CapabilityMap, type CapabilityMapProps } from "../common/CapabilityMap";
import type { TouchLine } from "../common/touchMap";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const LINES: TouchLine[] = [{ id: "storage.kv", on: true, autoGranted: true }, { id: "host.pty", on: true }, { id: "net.fetch", on: false }];
const mount = (p: Partial<CapabilityMapProps> = {}) => act(() => render(h(CapabilityMap, { lines: LINES, brief: true, onRevoke: vi.fn(), appName: "Notes", ...p }), root));
const shown = () => [...root.querySelectorAll<HTMLElement>(".cmap-tile")].map((t) => t.dataset.cap);
const tile = (id: string) => root.querySelector<HTMLElement>(`.cmap-tile[data-cap="${id}"]`);
const more = () => root.querySelector<HTMLButtonElement>(".cmap-more");

describe("an installed app's map, folded", () => {
  it("shows everything the app can reach and what it was refused, and names the rest in one line", () => {
    mount({ onAllow: vi.fn() });
    expect(shown().sort()).toEqual(["host.pty", "net.fetch", "storage.kv"]);
    expect(tile("host.pty")?.dataset.amber).toBe("");
    expect(tile("net.fetch")?.textContent).toContain("Not allowed");
    const foot = root.querySelector(".cmap-foot")?.textContent ?? "";
    expect(foot).toMatch(/^ ?It can't reach anything else, such as .+ and \d+ more\./);
    expect(foot).toContain("Press an area marked Not allowed to allow it.");
    expect(foot).toContain("Press a lit area that isn’t marked Automatic to revoke it.");
    // Tiles keep their own form here, with their use under the name: not the review's row of short labels.
    expect(root.querySelector("[data-row]")).toBeNull();
  });

  it("opens the whole map and folds it again", () => {
    mount();
    expect(more()?.textContent).toBe("Show everything it can't reach");
    act(() => more()?.click());
    expect(shown()).toContain("vault");
    expect(root.querySelector(".cmap-legend")?.textContent).toContain("Out of reach");
    act(() => more()?.click());
    expect(shown()).not.toContain("vault");
    expect(root.querySelector(".cmap-legend")?.textContent).not.toContain("Out of reach");
  });

  it("a press still revokes, and the revoked tile stays with its Undo", () => {
    const onRevoke = vi.fn(), onUndo = vi.fn();
    mount({ onRevoke });
    act(() => tile("host.pty")?.click());
    expect(onRevoke).toHaveBeenCalledExactlyOnceWith("host.pty");
    mount({ lines: LINES.filter((l) => l.id !== "host.pty"), recent: [{ id: "host.pty", onUndo }] });
    expect(tile("host.pty")?.textContent).toContain("Revoked");
    act(() => tile("host.pty")?.click());
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("an area taken back stays in sight with its note, and so does one the person was sent here for", () => {
    mount({ taken: { "browser.data": "You took this back today at 15:32." }, keep: ["activity.read"] });
    expect(tile("browser.data")?.querySelector('[data-testid="cmap-taken"]')?.textContent).toBe("You took this back today at 15:32.");
    expect(tile("activity.read")?.dataset.state).toBe("dim");
    expect(root.querySelector(".cmap-legend")?.textContent).toContain("Out of reach");
    expect(shown()).not.toContain("vault");
  });

  it("the use counts stay on the tiles", () => {
    mount({ use: { since: 0, capped: false, byCap: { "host.pty": { count: 3, last: Date.now(), ops: ["open"] } } }, heldSince: {} });
    expect(tile("host.pty")?.querySelector('[data-testid="cmap-use-line"]')?.textContent).toMatch(/3/);
    expect(root.querySelector('[data-testid="cmap-use"]')?.textContent).toContain("Notes");
  });

  const LONG = `Read your board's tasks when you open Add to Board from a note. ${"It writes there only when you press Add. ".repeat(4)}The last words.`;
  const row = (id: string) => root.querySelector<HTMLElement>(`[data-says="${id}"]`);

  it("folds a long reason to two lines with More, and what the app can reach and Sensitive stay outside the fold", () => {
    mount({ lines: [{ id: "host.pty", on: true, reason: LONG }, { id: "notify", on: true, reason: "Tell you when it is due" }] });
    const why = row("host.pty")?.querySelector<HTMLElement>(".cmap-says-reason");
    const btn = row("host.pty")?.querySelector<HTMLButtonElement>(".cmap-says-more");
    expect(why?.dataset.folded).toBe("");
    expect(why?.textContent).toContain("The last words."); // read whole by a screen reader
    expect(why?.textContent).not.toContain("terminal sessions");
    expect(row("host.pty")?.textContent).toContain("Notes can open terminal sessions on this computer.");
    expect(row("host.pty")?.querySelector(".cmap-says-notes")?.textContent).toBe("Sensitive");
    btn?.focus();
    act(() => btn?.click());
    expect(why?.dataset.folded).toBeUndefined();
    expect([btn?.textContent, btn?.getAttribute("aria-expanded"), document.activeElement === btn]).toEqual(["Less", "true", true]);
    act(() => btn?.click());
    expect(why?.dataset.folded).toBe("");
    expect(row("notify")?.querySelector("button")).toBeNull();
  });

  it("a review shows every reason whole", () => {
    mount({ onRevoke: undefined, onToggle: vi.fn(), lines: [{ id: "host.pty", on: true, reason: LONG }] });
    expect(row("host.pty")?.textContent).toContain("The last words.");
    expect(row("host.pty")?.querySelector("button, [data-folded]")).toBeNull();
  });
});
