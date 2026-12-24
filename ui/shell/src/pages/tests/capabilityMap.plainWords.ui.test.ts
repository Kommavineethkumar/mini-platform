// @vitest-environment happy-dom
// "What it can touch", next step: "In plain words" beside the map (one sentence per lit tile, from the capability
// catalogue and the manifest's reason, lit together with the tile in focus or under the pointer) and the compact form.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CapabilityMap, type CapabilityMapProps } from "../common/CapabilityMap";
import { plainWords, switchedOff, touchAreas, type TouchLine } from "../common/touchMap";
import { api, type InstallReview } from "../../api/client";
import { InstallFlow } from "../library/InstallFlow";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { hereWords } from "../common/hereWords";
import { must } from "../../testSupport";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

const mount = (p: CapabilityMapProps) => act(() => render(h(CapabilityMap, p), root));
const tile = (id: string) => root.querySelector<HTMLElement>(`.cmap-tile[data-cap="${id}"]`)!;
const line = (id: string) => root.querySelector<HTMLElement>(`[data-says="${id}"]`)!;
const says = () => root.querySelector<HTMLElement>('[data-testid="cmap-says"]');

const LINES: TouchLine[] = [
  { id: "storage.kv", on: true, autoGranted: true },
  { id: "host.pty", on: true, reason: "Run your build" },
  { id: "net.fetch", on: true, constraints: { hosts: ["api.example.com"] } },
  { id: "model", on: true, reason: "Ask your connected AI models, using your keys." },
  { id: "vault", on: true, perUse: true, isNew: true },
  { id: "host.git", on: false },
];

describe("plainWords", () => {
  const areas = touchAreas(LINES);
  it("says what the app could do with each lit tile, in map order, and nothing for off or dim tiles", () => {
    const l = plainWords(areas, "review", "Terminal Buddy");
    expect(l.map((x) => x.id)).toEqual(["storage.kv", "host.pty", "net.fetch", "model", "vault"]);
    expect(l.find((x) => x.id === "host.pty")).toMatchObject({ text: "Terminal Buddy could open terminal sessions on this computer.", reason: "Run your build.", notes: ["Sensitive"], amber: true });
    expect(l.find((x) => x.id === "net.fetch")?.text).toBe("Terminal Buddy could send and receive data with api.example.com.");
    expect(l.find((x) => x.id === "storage.kv")?.notes).toEqual(["Automatic"]);
    expect(l.find((x) => x.id === "vault")).toMatchObject({ isNew: true, notes: ["Sensitive", "New in this update", "Asks you each time"] });
  });
  it("leaves out a reason that only repeats the sentence, and keeps the case of names like AI", () => {
    const m = plainWords(areas, "review").find((x) => x.id === "model")!;
    expect(m.text).toBe("It could ask your connected AI models, using your keys.");
    expect(m.reason).toBeUndefined();
  });
  it("says can for an installed app, and marks access an update widens", () => {
    expect(plainWords(areas, "installed", "Notes")[1]?.text).toBe("Notes can open terminal sessions on this computer.");
    const wider = plainWords(touchAreas([{ id: "net.fetch", on: true, isNew: true, change: "wider" }]), "review");
    expect(wider[0]?.notes).toEqual(["Sensitive", "Reaches further in this update"]);
  });
  it("names what was switched off", () => {
    expect(switchedOff(areas)).toEqual(["Git"]);
    expect(plainWords(touchAreas([]), "review")).toEqual([]);
  });
});

describe("In plain words, beside the map", () => {
  it("lists one sentence per lit tile with its reason and notes, then what was switched off", () => {
    mount({ lines: LINES, appName: "Terminal Buddy", onToggle: () => {} });
    const list = says()!;
    expect(list.querySelector(".cmap-says-h")?.textContent).toBe("In plain words");
    expect(list.getAttribute("aria-labelledby")).toBe(list.querySelector(".cmap-says-h")?.id);
    expect(list.querySelectorAll("[data-says]").length).toBe(5);
    expect(line("host.pty").textContent).toBe(hereWords("Terminal Buddy could open terminal sessions on this computer.Its reason: Run your build.Sensitive"));
    expect(line("vault").querySelector(".cmap-dot")?.hasAttribute("data-new")).toBe(true);
    expect(line("host.pty").querySelector(".cmap-dot")?.hasAttribute("data-amber")).toBe(true);
    expect(list.querySelector("[data-says-off]")?.textContent).toBe("Switched off: Git. It won't get this.");
    // The tiles still carry their own sentence for screen readers and hover.
    expect(tile("host.pty").textContent).toBe(hereWords("TerminalOpen terminal sessions on this computer. Sensitive. Why: Run your build."));
  });

  it("follows the review: a tile switched off leaves the list", () => {
    mount({ lines: LINES, onToggle: () => {} });
    expect(line("net.fetch")).not.toBeNull();
    mount({ lines: LINES.map((l) => (l.id === "net.fetch" ? { ...l, on: false } : l)), onToggle: () => {} });
    expect(line("net.fetch")).toBeNull();
    expect(says()?.querySelector("[data-says-off]")?.textContent).toBe("Switched off: Git and Network. It won't get these.");
  });

  it("adds no Tab stop: the map stays one stop and every action stays on the tiles", () => {
    mount({ lines: LINES, onToggle: () => {} });
    expect(says()!.querySelectorAll("button, a, input, [tabindex]").length).toBe(0);
    expect([...root.querySelectorAll<HTMLElement>("[data-grid-focus]")].filter((e) => e.tabIndex === 0)).toHaveLength(1);
  });

  it("lights the line of the tile in focus, and lets it go when focus leaves the map", () => {
    mount({ lines: LINES, onToggle: () => {} });
    const out = document.createElement("button");
    document.body.appendChild(out);
    act(() => { tile("host.pty").focus(); tile("host.pty").dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect(line("host.pty").hasAttribute("data-current")).toBe(true);
    expect(line("net.fetch").hasAttribute("data-current")).toBe(false);
    act(() => { tile("host.pty").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    act(() => { (document.activeElement as HTMLElement).dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    // Arrowing to a tile that is out of reach lights no line.
    expect(root.querySelector("[data-says][data-current]")).toBeNull();
    act(() => { tile("net.fetch").focus(); tile("net.fetch").dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect(line("net.fetch").hasAttribute("data-current")).toBe(true);
    act(() => { tile("net.fetch").dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: out })); });
    expect(root.querySelector("[data-says][data-current]")).toBeNull();
    out.remove();
  });

  it("lights the tile of the line under the pointer, and the line of the tile under it", () => {
    mount({ lines: LINES, onToggle: () => {} });
    act(() => { line("vault").querySelector("span")!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })); });
    expect(tile("vault").hasAttribute("data-current")).toBe(true);
    expect(line("vault").hasAttribute("data-current")).toBe(true);
    act(() => { tile("host.pty").dispatchEvent(new PointerEvent("pointerover", { bubbles: true })); });
    expect(tile("vault").hasAttribute("data-current")).toBe(false);
    expect(line("host.pty").hasAttribute("data-current")).toBe(true);
    act(() => { root.querySelector(".cmap-body")!.dispatchEvent(new PointerEvent("pointerleave")); });
    expect(root.querySelector("[data-current]")).toBeNull();
  });

  it("shows no list when nothing is lit", () => {
    mount({ lines: [] });
    expect(says()).toBeNull();
    expect(root.querySelector(".cmap-foot")?.textContent).toContain("Nothing is lit");
  });

  it("says can on an installed app's page", () => {
    mount({ lines: [{ id: "host.pty", on: true }], onRevoke: () => {}, appName: "Terminal Buddy" });
    expect(line("host.pty").textContent).toContain(hereWords("Terminal Buddy can open terminal sessions on this computer."));
    expect(says()?.querySelector("[data-says-off]")).toBeNull();
  });
});

describe("the compact form", () => {
  it("is forced with compact and otherwise follows the map's own width", () => {
    mount({ lines: LINES, compact: true });
    expect(root.querySelector<HTMLElement>(".cmap")?.dataset.form).toBe("compact");
    mount({ lines: LINES });
    expect(root.querySelector<HTMLElement>(".cmap")?.dataset.form).toBeUndefined();
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../common/touchMap.css"), "utf8");
    expect(css).toContain("container: cmap / inline-size");
    expect(css).toMatch(/@container cmap \(max-width: 459\.98px\)\s*\{\s*\.cmap-tiles \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    expect(css).toMatch(/\.cmap\[data-form="compact"\] \.cmap-tiles \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    expect(css).toMatch(/@container cmap \(min-width: 680px\)\s*\{\s*\.cmap-body \{ grid-template-columns: minmax\(0, 1\.55fr\) minmax\(0, 1fr\)/);
  });
});

describe("in the install review", () => {
  const review: InstallReview = {
    reviewId: "rev_1", app: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: "Lantern Tools" }, scope: { kind: "user" },
    capabilities: [{ id: "storage.kv", autoGranted: true }, { id: "host.pty", reason: "Run your build", autoGranted: false }],
  };
  it("names the app and switches with the tiles", async () => {
    labTouch.value = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
    vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
    act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.term" }, name: "Terminal Buddy" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));
    const cont = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Install")!;
    await act(async () => { cont.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const at = (id: string) => document.body.querySelector<HTMLElement>(`[data-says="${id}"]`);
    expect(at("host.pty")?.textContent).toContain(hereWords("Terminal Buddy could open terminal sessions on this computer."));
    expect(at("host.pty")?.textContent).toContain("Its reason: Run your build.");
    act(() => document.body.querySelector<HTMLButtonElement>('.cmap-tile[data-cap="host.pty"]')!.click());
    // Switched off on the map, its sentence stays with its Allow off, so it can be switched on again from there.
    expect(at("host.pty")?.querySelector<HTMLInputElement>("input")?.checked).toBe(false);
    act(() => must(must(at("host.pty")).querySelector<HTMLInputElement>("input")).click());
    expect(must(document.body.querySelector<HTMLElement>('.cmap-tile[data-cap="host.pty"]')).dataset.state).toBe("lit");
  });
});
