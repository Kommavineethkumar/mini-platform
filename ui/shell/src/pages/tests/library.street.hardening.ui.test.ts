// @vitest-environment happy-dom
// A street, not a store (labs.street): names come from a catalogue or portal the shell does not control, so they are shown as text and
// kept short, and in a right-to-left page the arrow keys follow the row the other way.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { StreetView } from "../library/Street";
import { buildStreet, clip, step } from "../library/streetModel";
import type { RichEntry } from "../library/logic";

let n = 0;
const entry = (o: Partial<RichEntry> & { name: string }): RichEntry => ({
  packageId: `dev.test.app${n++}`, version: "1.0.0", publisher: "Acme", description: "d", category: "productivity",
  scopeKind: "public", scopeId: undefined, availability: "available", installed: false, updateAvailable: false, source: "portal:p", ...o,
} as RichEntry);

let root: HTMLElement;
beforeEach(() => { vi.stubGlobal("fetch", async () => new Response("", { status: 404 })); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

const mount = (entries: RichEntry[]) => act(() => render(h(StreetView, { entries, tree: undefined, onGet: () => {}, onUpdate: () => {}, onDetails: () => {}, onSettings: () => {} }), root));

describe("untrusted names on the street", () => {
  it("clip keeps short text and ends long text with an ellipsis, by whole characters", () => {
    expect(clip("Focus")).toBe("Focus");
    expect(clip("x".repeat(200))).toHaveLength(60);
    expect(clip("😀".repeat(100)).endsWith("…")).toBe(true);
    expect([...clip("😀".repeat(100))]).toHaveLength(60);
  });

  it("shows markup in a name, maker or version as text, capped, and no element is made from it", () => {
    const evil = `<img src=x onerror=alert(1)>${"A".repeat(300)}`;
    mount([entry({ name: evil, publisher: evil, installed: true, blocked: { version: evil, blockedAt: 1 } })]);
    expect(root.querySelector("img")).toBeNull();
    const name = root.querySelector(".st-name")?.textContent ?? "";
    expect(name.startsWith("<img src=x")).toBe(true);
    expect([...name].length).toBeLessThanOrEqual(60);
    act(() => (root.querySelector(".st-shop") as HTMLButtonElement).click());
    expect(root.querySelector(".st-door img")).toBeNull();
    expect((root.querySelector(".st-door-name")?.textContent ?? "").length).toBeLessThan(200);
    expect((root.querySelector("[role=status]")?.textContent ?? "").length).toBeLessThan(400);
  });

  it("caps an organisation name in a plaque, and gives no plaque to an app that is not from a portal", () => {
    const tree = { local: [], active: { kind: "workspace", id: "local" }, accounts: [{ id: "p", portalUrl: "https://p", user: { id: "u", email: "e", name: "n" }, orgs: [{ id: "o", name: "O".repeat(300), role: "member", workspaces: [] }] }] } as never;
    const s = buildStreet([entry({ name: "A", scopeKind: "org", scopeId: "o" }), entry({ name: "B", source: "local", scopeKind: "org", scopeId: "o" })], tree);
    expect(s.high.map((x) => x.name)).toEqual(["A"]);
    expect([...(s.high[0].plaque ?? "")].length).toBeLessThan(90);
    expect(s.lanes.flatMap((l) => l.shops).find((x) => x.name === "B")?.plaque).toBeUndefined();
  });
});

describe("walking the street right to left", () => {
  it("step flips Left and Right only when asked, and never Up and Down", () => {
    expect(step(1, 4, "ArrowLeft", true)).toBe(2);
    expect(step(1, 4, "ArrowRight", true)).toBe(0);
    expect(step(1, 4, "ArrowRight")).toBe(2);
    expect(step(1, 4, "ArrowDown", true)).toBe(2);
  });

  it("ArrowLeft walks to the next shop in a dir=rtl page", () => {
    root.setAttribute("dir", "rtl");
    mount([entry({ name: "One" }), entry({ name: "Two" })]);
    const shops = [...root.querySelectorAll<HTMLButtonElement>(".st-shop")];
    shops[0].focus();
    act(() => { shops[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(shops[1]);
  });
});
