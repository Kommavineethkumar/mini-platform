// @vitest-environment happy-dom
// "What it can touch" (lab touch): tiles lit for what the app asks, dim for what it does not, amber when sensitive,
// each tile also a sentence for screen readers, one Tab stop with the arrows moving between tiles.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CapabilityMap, type CapabilityMapProps } from "../common/CapabilityMap";
import { TOUCH_AREAS, grantsToRevoke, heldLines, tileStatus, touchAreas, type TouchLine } from "../common/touchMap";
import { hereWords } from "../common/hereWords";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const mount = (p: CapabilityMapProps) => act(() => render(h(CapabilityMap, p), root));
const tile = (id: string) => root.querySelector<HTMLElement>(`.cmap-tile[data-cap="${id}"]`)!;

const LINES: TouchLine[] = [
  { id: "storage.kv", on: true, autoGranted: true },
  { id: "host.pty", on: true, reason: "Run your build" },
  { id: "net.fetch", on: true, constraints: { hosts: ["api.example.com"] } },
  { id: "vault", on: true, perUse: true, isNew: true },
];

describe("touchAreas", () => {
  it("covers every capability capabilityInfo knows, each on exactly one tile", () => {
    const ids = TOUCH_AREAS.flatMap((a) => a.tiles.map((t) => t.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["host.fs", "host.git", "host.pty", "host.process", "net.fetch", "vault", "collab.messages", "device.microphone", "system.read", "browser.data", "host.desktop"]));
  });
  it("lights what is asked, dims the rest, and goes amber only for sensitive lit tiles", () => {
    const all = touchAreas(LINES).flatMap((a) => a.tiles);
    const by = (id: string) => all.find((t) => t.id === id)!;
    expect(by("storage.kv")).toMatchObject({ state: "lit", amber: false });
    expect(by("host.pty")).toMatchObject({ state: "lit", amber: true });
    expect(by("net.fetch")).toMatchObject({ state: "lit", amber: false }); // one named host is not sensitive
    expect(by("host.process")).toMatchObject({ state: "dim", amber: false }); // sensitive but not asked: never amber
  });
  it("reads constraints: files that can be changed are sensitive, read-only ones are not", () => {
    const fs = (mode: string) => touchAreas([{ id: "host.fs", on: true, constraints: { mode, roots: ["~/Notes"] } }]).flatMap((a) => a.tiles).find((t) => t.id === "host.fs")!;
    expect(fs("rw")).toMatchObject({ amber: true });
    expect(fs("ro")).toMatchObject({ amber: false });
    expect(fs("ro").info.sentence).toBe("Read files in ~/Notes");
  });
  it("puts a capability without a tile under Other, lit", () => {
    const areas = touchAreas([{ id: "future.thing", on: true, reason: "Do a new thing" }]);
    const other = areas.find((a) => a.id === "other")!;
    expect(other.tiles).toHaveLength(1);
    expect(other.tiles[0]).toMatchObject({ id: "future.thing", state: "lit" });
    expect(touchAreas([]).some((a) => a.id === "other")).toBe(false);
  });
  it("says each state in words", () => {
    const all = touchAreas([...LINES, { id: "host.git", on: false }]).flatMap((a) => a.tiles);
    const by = (id: string) => all.find((t) => t.id === id)!;
    expect(tileStatus(by("host.process"), "review")).toBe("Out of reach.");
    expect(tileStatus(by("host.pty"), "review")).toBe("Sensitive. Why: Run your build.");
    expect(tileStatus(by("vault"), "review")).toContain("New in this update.");
    expect(tileStatus(by("host.git"), "review")).toContain("Off");
    expect(tileStatus(by("host.pty"), "installed")).toContain("Press to revoke.");
  });
});

describe("CapabilityMap", () => {
  it("draws lit, dim and amber tiles", () => {
    mount({ lines: LINES });
    expect(tile("storage.kv").dataset.state).toBe("lit");
    expect(tile("host.pty").dataset.state).toBe("lit");
    expect(tile("host.pty").hasAttribute("data-amber")).toBe(true);
    expect(tile("net.fetch").hasAttribute("data-amber")).toBe(false);
    expect(tile("host.process").dataset.state).toBe("dim");
    expect(tile("vault").hasAttribute("data-new")).toBe(true);
  });

  it("is a list of areas, and every tile reads as a sentence", () => {
    mount({ lines: LINES });
    const groups = [...root.querySelectorAll('.cmap-area[role="group"]')];
    expect(groups.map((g) => document.getElementById(g.getAttribute("aria-labelledby")!)?.textContent)).toEqual(TOUCH_AREAS.map((a) => a.name));
    expect(root.querySelectorAll('ul.cmap-tiles[role="list"] > li').length).toBe(TOUCH_AREAS.reduce((n, a) => n + a.tiles.length, 0));
    expect(tile("host.pty").textContent).toBe(hereWords("TerminalOpen terminal sessions on this computer. Sensitive. Why: Run your build."));
    expect(tile("net.fetch").textContent).toContain("Send and receive data with api.example.com");
    expect(tile("host.process").textContent).toBe("Run programs: Out of reach.");
    expect(root.querySelector(".cmap-title")?.textContent).toBe("What it can touch");
    expect(root.querySelector("section")?.getAttribute("aria-labelledby")).toBe(root.querySelector(".cmap-title")?.id);
  });

  it("is one Tab stop and the arrows move between tiles", () => {
    mount({ lines: LINES });
    const stops = [...root.querySelectorAll<HTMLElement>("[data-grid-focus]")].filter((e) => e.tabIndex === 0);
    expect(stops).toHaveLength(1);
    stops[0]!.focus();
    act(() => { stops[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(document.activeElement).toBe(tile("host.git"));
    expect(tile("host.git").tabIndex).toBe(0);
    expect(tile("host.fs").tabIndex).toBe(-1);
  });

  it("switches a permission in the review, but not an automatic one", () => {
    const onToggle = vi.fn();
    mount({ lines: [...LINES, { id: "host.git", on: false }], onToggle });
    const pty = tile("host.pty");
    expect(pty.tagName).toBe("BUTTON");
    expect(pty.getAttribute("aria-pressed")).toBe("true");
    act(() => pty.click());
    expect(onToggle).toHaveBeenCalledWith("host.pty", false);
    const git = tile("host.git");
    expect(git.dataset.state).toBe("off");
    expect(git.getAttribute("aria-pressed")).toBe("false");
    act(() => git.click());
    expect(onToggle).toHaveBeenLastCalledWith("host.git", true);
    expect(tile("storage.kv").tagName).toBe("DIV"); // automatic
    expect(tile("host.process").tagName).toBe("DIV"); // not asked
  });

  it("revokes a lit tile on an installed app", () => {
    const onRevoke = vi.fn();
    mount({ lines: [{ id: "host.pty", on: true }], onRevoke });
    expect(tile("host.pty").textContent).toContain("Press to revoke.");
    act(() => tile("host.pty").click());
    expect(onRevoke).toHaveBeenCalledWith("host.pty");
    expect(tile("host.fs").tagName).toBe("DIV");
  });
});

describe("an installed app's map", () => {
  const grants = [
    { id: "g1", capability: "host.pty", decision: "allow", constraints: {} },
    { id: "g2", capability: "host.pty", decision: "ask", constraints: {} },
    { id: "g3", capability: "net.fetch", decision: "deny", constraints: {} },
  ] as const;
  it("lights what the app holds, never a denial", () => {
    expect(heldLines([{ id: "host.pty", reason: "Builds" }, { id: "net.fetch" }] as never, grants as never)).toEqual([{ id: "host.pty", constraints: {}, reason: "Builds", on: true }]);
  });
  it("lights what the host grants without asking (no grant row), as Automatic and not revocable", () => {
    const lines = heldLines([{ id: "storage.kv", reason: "Keep notes" }, { id: "shell.sidebar" }, { id: "net.fetch" }] as never, grants as never);
    expect(lines).toEqual([
      { id: "host.pty", constraints: {}, reason: undefined, on: true },
      { id: "storage.kv", constraints: {}, reason: "Keep notes", on: true, autoGranted: true },
      { id: "shell.sidebar", constraints: {}, reason: undefined, on: true, autoGranted: true },
    ]);
    const onRevoke = vi.fn();
    mount({ lines, onRevoke });
    expect(tile("storage.kv").getAttribute("data-state")).toBe("lit");
    expect(tile("storage.kv").tagName).toBe("DIV");
    expect(tile("host.pty").tagName).toBe("BUTTON");
    expect(tile("storage.kv").textContent).not.toContain("Press to revoke.");
    expect(tile("host.pty").textContent).toContain("Press to revoke.");
    expect(root.querySelector(".cmap-foot")?.textContent).toContain("Press a lit area that isn’t marked Automatic to revoke it.");
    expect(onRevoke).not.toHaveBeenCalled();
  });
  it("explains why an automatic-only installed map has nothing to revoke here", () => {
    const onRevoke = vi.fn();
    const lines = heldLines([{ id: "storage.kv" }, { id: "shell.sidebar" }], []);
    mount({ lines, onRevoke });
    for (const id of ["storage.kv", "shell.sidebar"]) {
      const area = tile(id);
      expect(area.tagName).toBe("DIV");
      expect(area.querySelector(".sr-only")?.textContent).toContain("It can’t be revoked here.");
      expect(area.textContent).not.toContain("Press to revoke.");
    }
    expect(root.querySelector(".cmap-foot")?.textContent).toContain("The lit areas are automatic and can’t be revoked here.");
    expect(onRevoke).not.toHaveBeenCalled();
  });
  it("keeps automatic areas inspectable on the across-apps map", () => {
    const onPick = vi.fn();
    mount({ lines: [{ id: "storage.kv", on: true, autoGranted: true }], onPick, holders: { "storage.kv": ["Notes"] } });
    const area = tile("storage.kv");
    expect(area.tagName).toBe("BUTTON");
    expect(area.textContent).toContain("Press to see which apps can reach it.");
    expect(area.textContent).not.toContain("It can’t be revoked here.");
    expect(onPick).not.toHaveBeenCalled();
  });
  it("revokes every held grant for the capability and leaves denials", () => {
    expect(grantsToRevoke(grants as never, "host.pty").map((g: { id: string }) => g.id)).toEqual(["g1", "g2"]);
    expect(grantsToRevoke(grants as never, "net.fetch")).toEqual([]);
  });
});
